"use client";
import { LegacyNotesContent } from "./LegacyNotes";
import { useAuth } from "@/context/AuthContext";
import { getChapterNotes, getStudyLabContext, recordStudyRouteHeartbeat, StudyApiError, type ChapterNotes, type NotePage } from "@/features/study/api";
import NoteLessonPage, { SourceLimitations } from "@/components/study/NoteLessonPage";
import DailyNotes, { useDailyNotesActivity } from "@/components/study/DailyNotes";
import noteStyles from "@/components/study/topic-notes.module.css";
import { LoadingState } from "@/components/ui/Polished";
import SelectionAccent from "@/components/ui/SelectionAccent";
import { createConversationId } from "@/features/study/conversationUtils";
import { studyNotesHref, studySessionHref } from "@/features/study/routes";
import type { StudyScope } from "@/features/study/types";
import { NoteLearningText } from "@/components/study/NoteLearningBlocks";
import { notesCompletedPageIds, notesPageIndex, restoreNotesReturnPosition, saveNotesReturnPosition } from "@/features/study/notesReaderState";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import styles from "../../home.module.css";

export default function StudyNotesPage() {
  const {chapterSlug} = useParams<{chapterSlug:string}>();
  const params = useSearchParams();
  const {userId} = useAuth();
  // A different topic/account must never display the previous request's
  // lesson while authentication or its new notes request is pending.
  return <TopicNotesReader key={`${userId}:${chapterSlug}:${params.get("topic") || ""}:${params.get("classLevel") || ""}:${params.get("subject") || ""}`} />;
}

function hasReadableNotes(notes: ChapterNotes | null): notes is ChapterNotes {
  if (!notes) return false;
  if (!notes.pages?.length && notes.source_limitations?.length) return true;
  if (notes.resolution==="review_required") return true;
  if (notes.resolution==="topic_choice") return Boolean(notes.topic_options?.length && notes.topic_options.every(option=>option.id && option.title));
  if (notes.pages?.length) return new Set(notes.pages.map(page=>page.id)).size===notes.pages.length && notes.pages.every(page => page.id && (page.text?.trim() || page.blocks?.some(block=>block.text?.trim()) || page.interrupts?.some(interrupt=>interrupt.question?.trim() || interrupt.activity?.trim()) || page.questions?.some(question=>question.question?.trim())));
  return Boolean(notes.concepts?.some(concept => [concept.definition,concept.explanation,...(concept.key_points || []),...(concept.formulas || []),...(concept.examples || [])].some(text=>text?.trim())));
}

function chapterName(slug: string) {
  return slug.replace(/^ncert_class_\d+_[a-z]+_chapter_\d+_/, "").split(/[_-]+/).map(word=>word.charAt(0).toUpperCase()+word.slice(1)).join(" ");
}

type NotesLoadError = { message: string; retryWhenOnline?: boolean };

function notesLoadError(error: unknown): NotesLoadError {
  if (error instanceof StudyApiError) {
    if (error.status === 401) return { message: "Your sign-in could not be verified. Try again, or sign out and sign back in." };
    if (error.status === 403) return { message: "Your account could not open these notes. Choose a topic from your study plan." };
    if (error.code === "rate_limited") return { message: "The notes service is busy. Wait a moment and retry." };
    if (error.code === "timeout" || error.status === 408) {
      return { message: "The notes took longer than expected to load. Try again.", retryWhenOnline: true };
    }
  }
  return { message: "Your notes could not be loaded. Check your connection and retry.", retryWhenOnline: true };
}

function NotesSessionTimer({deadline, onExpire}: {
  deadline: number;
  onExpire: (deadline: number) => void;
}) {
  const [seconds, setSeconds] = useState(() => Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));

  useEffect(() => {
    let timeout: number;
    const tick = () => {
      window.clearTimeout(timeout);
      if (document.hidden) return;
      const milliseconds = deadline - Date.now();
      if (milliseconds <= 0) {
        onExpire(deadline);
        return;
      }
      setSeconds(Math.ceil(milliseconds / 1000));
      timeout = window.setTimeout(tick, milliseconds % 1000 || 1000);
    };
    timeout = window.setTimeout(tick, 0);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearTimeout(timeout);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [deadline, onExpire]);

  return <p role="timer" className={`${noteStyles.sessionPortion} ${noteStyles.countdown}`}>Study session · {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")} remaining</p>;
}

function TopicNotesReader() {
  const router = useRouter();
  const { chapterSlug } = useParams<{chapterSlug: string}>();
  const params = useSearchParams();
  const topic = params.get("topic") || undefined;
  const requestedPage = params.get("page");
  const requestScope = useRef({
    classLevel: params.get("classLevel") || undefined,
    subject: params.get("subject") || undefined,
    contentVersion: params.get("notesVersion") || undefined,
    planned: params.get("planned") === "1",
    startSession: params.get("startSession") === "1",
    studyTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    timeoutMs: 20_000,
  });
  const navigation = useRef({id:"",sequence:0});
  const { userId, getAuthHeaders, getIdToken } = useAuth();
  const [notes, setNotes] = useState<ChapterNotes | null>(null);
  const [showFull, setShowFull] = useState(Boolean(requestedPage || params.get("pageId") || params.get("notesVersion")));
  const [usedFull, setUsedFull] = useState(showFull);
  const [completedPages, setCompletedPages] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState<NotesLoadError | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [expiredDeadline, setExpiredDeadline] = useState<number | null>(null);
  const [submittingFinish, setSubmittingFinish] = useState(false);
  const [openingNextTopic, startTopicTransition] = useTransition();
  const finishing = submittingFinish || openingNextTopic;
  const [finishOutcome, setFinishOutcome] = useState<"time_up" | "sequence_read">();
  const deadline = Date.parse(notes?.study_session?.ends_at ?? "");
  const timeUp = deadline === expiredDeadline;
  useDailyNotesActivity(notes?.daily?.id, !loading && !timeUp && !finishOutcome);
  const finishInFlight = useRef(false);
  const article = useRef<HTMLElement>(null);
  const retryLoad = useCallback(() => {
    setLoadError(null);
    setLoading(true);
    setAttempt(value => value + 1);
  }, []);

  useEffect(() => {
    if (!loadError?.retryWhenOnline) return;
    window.addEventListener("online", retryLoad, { once: true });
    return () => window.removeEventListener("online", retryLoad);
  }, [loadError, retryLoad]);

  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    const { signal } = controller;
    const requestNotes = (headers: HeadersInit) =>
      getChapterNotes({headers}, chapterSlug, topic, signal, requestScope.current);

    void (async () => {
      try {
        const headers = new Headers(await getAuthHeaders());
        if (signal.aborted) return;
        let data: ChapterNotes | null;
        try {
          data = await requestNotes(headers);
        } catch (error) {
          if (signal.aborted || !(error instanceof StudyApiError) || error.status !== 401) throw error;
          const token = await getIdToken(true);
          if (signal.aborted) return;
          if (!token) throw error;
          headers.set("Authorization", `Bearer ${token}`);
          data = await requestNotes(headers);
        }
        if (signal.aborted) return;
        if (!hasReadableNotes(data)) {
          setLoadError({message: "We could not find readable notes for this selected topic. Retry or reopen the topic from Planning."});
          return;
        }
        setNotes(data);
        setCompletedPages(notesCompletedPageIds(data));
        if (requestScope.current.startSession && data.study_session) {
          requestScope.current.startSession = false;
          // Remove the one-time flag from the address without scheduling a router update.
          try {
            const url = new URL(window.location.href);
            url.searchParams.delete("startSession");
            History.prototype.replaceState.call(window.history, window.history.state, "", url);
          } catch {
            // The reader already holds the confirmed session for this topic.
          }
        }
      } catch (error) {
        if (!signal.aborted) setLoadError(notesLoadError(error));
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [userId, getAuthHeaders, getIdToken, chapterSlug, topic, attempt]);
  const pages: NotePage[] = notes?.pages || notes?.concepts.map((c) => ({id:c.id,title:c.title,source:undefined as string | undefined, source_pages:undefined as number[] | undefined, teaching_format:undefined as string | undefined,text:[c.definition,c.explanation,...c.key_points.map((p)=>`- ${p}`),...c.formulas,...c.examples].filter(Boolean).join("\n\n")})) || [];
  const page = notesPageIndex(notes,{page:requestedPage,pageId:params.get("pageId"),version:params.get("notesVersion")});
  const current = pages[page];
  const savedScrollKey = current && userId ? `agentify-notes-return:${userId}:${current.id}` : "";
  useEffect(() => {
    if (loading) return;
    const main = document.getElementById("main-content");
    if (!main) return;
    main.scrollLeft = 0;
    main.scrollTop = 0;
    if (showFull || !notes?.daily) restoreNotesReturnPosition(savedScrollKey, article.current);
  }, [loading, savedScrollKey, showFull, notes?.daily]);
  const rememberAskPosition = () => saveNotesReturnPosition(savedScrollKey, article.current);
  const daily = notes?.daily;
  const portion = notes?.session_portion;
  const tracksCompletedPages = notes?.completed_page_ids !== undefined;
  const readingQuery = () => {
    const query = new URLSearchParams(params.toString());
    if (!requestScope.current.startSession) query.delete("startSession");
    return query;
  };
  const saveReadingPosition = async (next: number, completed: string[], finishNotes = false) => {
    if (notes?.can_save_position === false) return;
    navigation.current.id ||= createConversationId();
    const sequence = ++navigation.current.sequence;
    const headers = await getAuthHeaders();
    const activeUnit = notes?.active_unit_id || (await getStudyLabContext({headers},userId))?.current_unit_id;
    if (activeUnit) {
      return await recordStudyRouteHeartbeat({headers},userId,{unit_id:activeUnit,notes_page:next,notes_topic:notes?.topic_id || topic,
        ...(finishNotes ? {finish_notes:true} : {}),
        ...(notes?.content_version ? {notes_version:notes.content_version} : {}),
        ...(tracksCompletedPages ? {notes_page_id:pages[next]?.id,notes_total_pages:pages.length,notes_completed_page_ids:completed,notes_navigation_id:navigation.current.id,notes_navigation_seq:sequence} : {}),
      });
    }
  };
  const timedTopic = Boolean(notes?.study_session && notes?.topic_id === notes?.active_unit_id);
  const finishTopic = async (completed: string[]) => {
    if (finishInFlight.current || openingNextTopic) return;
    finishInFlight.current = true;
    setSubmittingFinish(true);
    try {
      const result = await saveReadingPosition(page, completed, true);
      if (result?.next_notes && result.notes_outcome === "continue") {
        const next = studyNotesHref(result.next_notes.chapter_slug, result.next_notes.topic_id, {
          planned:true,classLevel:notes?.chapter.class_level,subject:notes?.chapter.subject,
        });
        startTopicTransition(() => router.replace(next));
        return;
      }
      if (result?.notes_outcome === "time_up" || result?.notes_outcome === "sequence_read") {
        setFinishOutcome(result.notes_outcome);
        setError("");
      } else {
        setError("Your next topic could not open. Retry to continue.");
      }
    } catch {
      setError("Your topic could not be saved. Retry to continue.");
    } finally {
      finishInFlight.current = false;
      setSubmittingFinish(false);
    }
  };
  const navigate = async (next: number) => {
    const completed = tracksCompletedPages && next>page && current ? [...new Set([...completedPages,current.id])] : completedPages;
    setCompletedPages(completed);
    const query = readingQuery(); query.set("page",String(next));
    if (tracksCompletedPages && pages[next]) {
      query.set("pageId",pages[next].id);
      if (notes?.content_version) query.set("notesVersion",notes.content_version);
    }
    // Next synchronizes native history with useSearchParams without a server
    // navigation. Paging an already-loaded lesson needs no RSC round trip.
    window.history.replaceState(null, "", `?${query}`);
    try {
      await saveReadingPosition(next,completed);
      setError("");
    } catch {setError("Reading position could not sync. This page remains in the address bar; retry before leaving.");}
  };
  const lastFullPage = useRef<number>(null);
  const openToday = () => {
    lastFullPage.current = page;
    const query = readingQuery();
    for (const key of ["page", "pageId", "notesVersion"]) query.delete(key);
    window.history.replaceState(null, "", `?${query}`);
    setShowFull(false);
  };
  const openFull = (pageId?: string | null, skillId?: string) => {
    if (pageId || skillId || lastFullPage.current !== null) {
      let target = pageId || skillId ? pages.findIndex(p => p.id === pageId) : lastFullPage.current ?? -1;
      if (target < 0 && skillId) target = pages.findIndex(p => p.source_section_ids?.includes(skillId));
      if (target >= 0) {
        const query = readingQuery();
        query.set("page", String(target));
        query.set("pageId", pages[target].id);
        if (notes?.content_version) query.set("notesVersion",notes.content_version);
        window.history.replaceState(null, "", `?${query}`);
      }
    }
    setUsedFull(true);
    setShowFull(true);
    document.getElementById("main-content")?.scrollTo(0, 0);
  };
  const markPageRead = async () => {
    if (!current) return;
    const completed = [...new Set([...completedPages,current.id])];
    setCompletedPages(completed);
    if (timedTopic && completed.length === pages.length) {
      await finishTopic(completed);
      return;
    }
    try { await saveReadingPosition(page,completed);setError(""); }
    catch {setError("Reading progress could not sync. Please retry before leaving.");}
  };
  const retryProgress = async () => {
    if (timedTopic && completedPages.length === pages.length && !finishOutcome) {
      await finishTopic(completedPages);
      return;
    }
    try {await saveReadingPosition(page,completedPages);setError("");}
    catch {setError("Reading progress still could not sync. Keep this page open and retry.");}
  };
  const studyScope: StudyScope = {source:"syllabus",catalogSource:notes?.catalog_source || "published",classLevel:notes?.chapter.class_level,subject:notes?.chapter.subject || "",chapterId:chapterSlug,chapterLabel:notes?.chapter.name || chapterSlug,topicId:notes?.topic_id || topic || current?.id || "",topicLabel:notes?.topic_title || current?.title || ""};
  const askPageHref = (reference: NotePage, version: string, index: number, skill?: string) => {
    const query = new URLSearchParams({entry:"ask_ai", notesPage:String(index), notesPageId:reference.id,
      notesVersion:version, notesTopic:notes?.topic_id || topic || reference.id,
      notesPlanned:requestScope.current.planned ? "1" : "0"});
    if (skill) {
      query.set("notesDailySkill", skill);
      if (topic) query.set("notesReturnTopic", topic);
    }
    return `${studySessionHref(createConversationId(),studyScope,{fresh:true})}&${query}`;
  };
  const askHref = current ? askPageHref(current, notes?.content_version || "", page) : "#";
  const continueHref = notes?.topic_id===notes?.active_unit_id && notes?.can_save_position!==false
    ? "/dashboard/study?planned=1&fromNotes=1"
    : `${studySessionHref(createConversationId(),studyScope,{fresh:true})}&entry=learn`;
  if (userId && loading) return <LoadingState title="Loading topic notes" detail="Opening your saved reading position." />;
  if (!userId) return <p>Please sign in to read notes.</p>;
  if (loadError) return <div className={`${styles.notesContainer} ${noteStyles.reader}`}>
    <header className={styles.notesHeader}><Link href="/dashboard/planning/active">Return to Planning</Link><div><p>{chapterName(chapterSlug)}</p><h1>Notes could not open</h1></div></header>
    <section className={noteStyles.card} role="alert"><h2>Let’s get your topic notes back</h2><p>{loadError.message}</p>
      <div className={noteStyles.navigation} aria-label="Notes recovery"><button onClick={retryLoad}>Retry loading notes</button><Link href="/dashboard/planning/active">Choose a topic in Planning</Link></div>
    </section>
  </div>;
  if (notes?.resolution==="topic_choice") return <div className={`${styles.notesContainer} ${noteStyles.reader}`}>
    <header className={styles.notesHeader}><Link href="/dashboard/planning/active">Return to Planning</Link><div><p>{notes.chapter.name}</p><h1>Choose a learning topic</h1></div></header>
    <section className={noteStyles.card} aria-label="Available learning topics"><p>This section covers several learning topics. Choose one to open its notes.</p>
      <ul className={noteStyles.topicChoices}>{notes.topic_options?.map(option=>{
        const query = readingQuery(); query.set("topic",option.id); query.delete("page");query.delete("pageId");query.delete("notesVersion");
        return <li key={option.id}><Link prefetch={false} className={noteStyles.topicChoice} href={`?${query}`}><strong>{option.title}</strong><span>{option.estimated_minutes.min}–{option.estimated_minutes.max} min</span><span aria-hidden="true">→</span></Link></li>;
      })}</ul>
    </section>
  </div>;
  if (notes && (notes.resolution==="review_required" || (!notes.pages?.length && notes.source_limitations?.length))) return <div className={`${styles.notesContainer} ${noteStyles.reader}`}>
    <header className={styles.notesHeader}><Link href="/dashboard/planning/active">Return to Planning</Link><div><p>{notes.chapter.name}</p><h1>{notes.topic_title || "Source review needed"}</h1></div></header>
    <section className={noteStyles.sourceReview} aria-label="Source review needed"><h2>This topic needs a source review</h2><p>Verified teaching content is not ready for this topic. Missing or conflicting source information needs review before the notes can be shown safely.</p>
      <SourceLimitations reasons={[...(notes.source_limitations || []), ...(notes.review_required || []).map(item => item.reason)]} />
      <div className={noteStyles.navigation}><button onClick={retryLoad}>Retry loading notes</button><Link href="/dashboard/planning/active">Choose a topic in Planning</Link></div>
    </section>
  </div>;
  if (notes && !notes.pages?.length) return <LegacyNotesContent notes={notes} topicId={topic} />;
  return <div className={`${styles.notesContainer} ${noteStyles.reader}`}>
    <header className={styles.notesHeader}><Link href="/dashboard/planning/active">Return to Planning</Link><div>
      <p>{notes?.chapter.name}</p><h1>{notes?.topic_title || "Topic notes"}</h1>
      {notes?.estimated_minutes ? <p>{notes.estimated_minutes.min}–{notes.estimated_minutes.max} min · Topic duration</p> : null}
      {notes?.topic_read ? <p>Topic read</p> : null}
      {notes?.proficiency && (!notes.daily || showFull) ? <p>{({new_to_it:"Learning for the first time",know_the_basics:"Know the basics",mostly_confident:"Mostly confident"} as Record<string,string>)[notes.proficiency] || "Learning for the first time"}{notes.learning_depth ? ` · ${notes.learning_depth.replaceAll("_"," ")}` : ""}</p> : null}
    </div></header>
    <SourceLimitations reasons={notes?.source_limitations} />
    {error ? <div className={noteStyles.sessionPortion} role="alert"><p>{error}</p><button className={noteStyles.markRead} onClick={()=>void retryProgress()}>Retry saving progress</button></div> : null}
    {notes?.progress_rebased ? <p className={noteStyles.sessionPortion} role="status">These notes have been updated. Your reading position has been matched where possible, and page completion follows the updated notes.</p> : null}
    {finishOutcome === "sequence_read" ? <p role="status" className={noteStyles.sessionPortion}>You’ve read all the topics in this sequence.</p> :
      timeUp || finishOutcome === "time_up" ? <p role="status" className={noteStyles.sessionPortion}>Study time is up. Your place is saved.</p> :
      Number.isFinite(deadline) ? <NotesSessionTimer key={deadline} deadline={deadline} onExpire={setExpiredDeadline} /> : null}
    {daily && <nav aria-label="Notes views" className={`${noteStyles.navigation} ${noteStyles.viewTabs}`}>
      <SelectionAccent active={showFull ? "full" : "today"} selector='button[aria-pressed="true"]' className="journey-tab-crest" />
      <button type="button" aria-pressed={!showFull} onClick={openToday}>Today’s notes</button>
      <button type="button" aria-pressed={showFull} onClick={()=>openFull()}>Full notes</button>
    </nav>}
    {daily && <section aria-label="Today’s notes" hidden={showFull} className={noteStyles.dailyNotes}>
      {daily.tasks.some(task => task.pages?.length) ? <p className={noteStyles.sessionScope}>
        Today’s reading plan covers {daily.budget_minutes < 1 ? "less than a minute" : `about ${Math.round(daily.budget_minutes)} min`} of study. Your learning checks guide the level of each lesson.
      </p> : null}
      {daily.tasks.map(task => <DailyNotes key={`${daily.id}:${task.skill_id}`} planId={daily.id}
        task={task} timedOut={timeUp || Boolean(finishOutcome)} usedFullNotes={usedFull}
        returnPageId={params.get("todaySkill") === task.skill_id ? params.get("todayPage") : null}
        askHref={(reference, version) => askPageHref(reference, version, (reference.page_number ?? 1) - 1, task.skill_id)}
        onOpenSource={()=>openFull(task.page_id,task.skill_id)} />)}
      {!timeUp && !finishOutcome ? <Link className={noteStyles.continue} href={continueHref}>Continue to learning and quick check</Link> : null}
    </section>}
    {(!notes?.daily || showFull) && (current ? <>
      <nav aria-label="Reading pages" className={noteStyles.navigation}>
        <button disabled={finishing || page===0} onClick={()=>void navigate(page-1)}>Previous</button>
        <span>Page {page+1} of {pages.length}</span>
        {timedTopic && !finishOutcome && page===pages.length-1 ? <button disabled={finishing || completedPages.length - Number(completedPages.includes(current.id)) !== pages.length-1} onClick={()=>void markPageRead()}>{finishing ? "Opening next topic…" : "Finish topic"}</button> :
          <button disabled={finishing || page===pages.length-1 || timeUp} onClick={()=>void navigate(page+1)}>Next</button>}
        <Link href={askHref} onClick={rememberAskPosition}>Ask AI about this page</Link>
      </nav>
      <progress aria-label="Reading progress" value={tracksCompletedPages ? completedPages.length : page+1} max={pages.length} className="journey-progress" />
      {tracksCompletedPages ? <p className={noteStyles.readingSummary}>{completedPages.length} of {pages.length} pages read</p> : null}
      {portion && portion.end_page < pages.length - 1 && !timeUp && !finishOutcome ? <p className={noteStyles.sessionScope}>
        Today’s suggested reading {portion.start_page === portion.end_page ? `is page ${portion.start_page + 1}`
          : `is pages ${portion.start_page + 1}–${portion.end_page + 1}`}. You can resume at your saved page in your next session.
      </p> : null}
      <article ref={article} key={current.id} className={`${noteStyles.card} journey-reveal`} data-tone={page % 3}>
        <NoteLessonPage page={current} onOpenAsk={rememberAskPosition}
          askHref={notes?.content_version ? id => `${askHref}&notesBlock=${encodeURIComponent(id)}` : undefined} />
      </article>
      {tracksCompletedPages ? <button type="button" className={noteStyles.markRead} disabled={finishing || completedPages.includes(current.id)} onClick={()=>void markPageRead()}>{completedPages.includes(current.id) ? "Page marked read" : "Mark page read"}</button> : null}
      <p>Reading progress records your position. Demonstrate mastery with a quick check.</p>
      {!timeUp && finishOutcome !== "time_up" ? <Link className={noteStyles.continue} href={continueHref}>Continue to learning and quick check</Link> : null}
    </> : <p>No verified notes are mapped to this topic yet.</p>)}
    {notes?.review_required?.length ? <details className={noteStyles.sourceReview}><summary>Source material awaiting review</summary><p>Some source points need review. Conflicting information is not silently combined with the lesson.</p><ul>{Array.from(new Set(notes.review_required.map(r=>r.reason))).map(r=><li key={r}><NoteLearningText text={r} /></li>)}</ul></details> : null}
  </div>;
}
