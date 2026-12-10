"use client";

import Link from "next/link";
import { memo, useEffect, useRef, useState, type FormEvent } from "react";
import { useAuth } from "@/context/AuthContext";
import { ApiRequestError } from "@/lib/apiClient";
import { PLANNING_PROFICIENCY_OPTIONS } from "@/features/planning/contracts";
import { saveDailyNotesEvent, type DailyNotesFeedback, type DailyNotesTask, type NotePage } from "@/features/study/api";
import { NoteLearningText, NotesSourceBadge } from "./NoteLearningBlocks";
import ThemedNotePoints from "./ThemedNotePoints";
import NoteLessonPage, { LessonRecap } from "./NoteLessonPage";
import { createConversationId } from "@/features/study/conversationUtils";
import { restoreNotesReturnPosition, saveNotesReturnPosition } from "@/features/study/notesReaderState";
import styles from "./topic-notes.module.css";

const DailyTeachingPoints = memo(ThemedNotePoints);

const teaching = {
  foundation: {label: "Build the foundation", detail: "Start with the idea and follow the reasoning before trying the check."},
  apply: {label: "Apply what you know", detail: "Connect the rule to the example, then use the method without looking at the solution."},
  retrieve: {label: "Recall from memory", detail: "Try the question from memory first. Use the source notes afterward to check the details."},
  repair: {label: "Work through a sticking point", detail: "Revisit the key idea from your last check and try it again with the reasoning in view."},
};

export function useDailyNotesActivity(planId: string | undefined, active: boolean) {
  const {getAuthHeaders} = useAuth();
  useEffect(() => {
    if (!planId || !active) return;
    let lastInteraction = performance.now();
    let lastTick = lastInteraction;
    const activity = () => { lastInteraction = performance.now(); };
    const events = ["pointerdown", "keydown", "scroll", "touchstart"] as const;
    for (const event of events) window.addEventListener(event, activity, {capture: true, passive: true});
    const reset = () => { lastTick = performance.now(); activity(); };
    document.addEventListener("visibilitychange", reset);
    window.addEventListener("focus", reset);
    const interval = window.setInterval(() => {
      const now = performance.now();
      const seconds = Math.min(20, Math.floor((now - lastTick) / 1000));
      lastTick = now;
      if (seconds < 4 || document.hidden || !document.hasFocus() || now - lastInteraction > 90000) return;
      void getAuthHeaders().then(headers => saveDailyNotesEvent({headers}, planId, {kind: "time", seconds})).catch(() => {});
    }, 20000);
    return () => {
      window.clearInterval(interval);
      for (const event of events) window.removeEventListener(event, activity, true);
      document.removeEventListener("visibilitychange", reset);
      window.removeEventListener("focus", reset);
    };
  }, [planId, active, getAuthHeaders]);
}

export default function DailyNotes({planId, task, timedOut, usedFullNotes, onOpenSource, returnPageId, askHref}: {
  planId: string;
  task: DailyNotesTask;
  timedOut: boolean;
  usedFullNotes: boolean;
  onOpenSource: () => void;
  returnPageId: string | null;
  askHref: (page: NotePage, version: string) => string;
}) {
  const {getAuthHeaders, userId} = useAuth();
  const [answer, setAnswer] = useState("");
  const [feedback, setFeedback] = useState<DailyNotesFeedback | null>(task.feedback);
  const [read, setRead] = useState(task.read);
  const guidedFirst = task.approach !== "retrieve";
  const [support, setSupport] = useState(guidedFirst || Boolean(returnPageId));
  const [practiceStarted, setPracticeStarted] = useState(Boolean(task.feedback));
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const mode = task.teaching_mode || task.mode;
  const label = mode === "new_to_it" ? "Learning for the First Time"
    : PLANNING_PROFICIENCY_OPTIONS.find(option => option.value === mode)?.label;
  const pages = task.pages || [];
  const [pageIndex, setPageIndex] = useState(() => Math.max(0, pages.findIndex(page => page.id === (returnPageId || task.saved_page_id))));
  const [completed, setCompleted] = useState(task.completed_page_ids || []);
  const [progressError, setProgressError] = useState("");
  const navigation = useRef({id:"",sequence:0});
  const pageArticle = useRef<HTMLDivElement>(null);
  const current = pages[pageIndex];
  const returnKey = current && userId ? `agentify-notes-return:today:${userId}:${current.id}` : "";
  useEffect(() => {
    if (!support && !feedback) return;
    const frame = window.requestAnimationFrame(() => restoreNotesReturnPosition(returnKey, pageArticle.current));
    return () => window.cancelAnimationFrame(frame);
  }, [feedback, returnKey, support]);

  const storePosition = async (next: number, finished: string[], focus: boolean) => {
    setPageIndex(next);
    setCompleted(finished);
    if (focus) window.requestAnimationFrame(() => pageArticle.current?.focus());
    navigation.current.id ||= createConversationId();
    const sequence = ++navigation.current.sequence;
    try {
      const headers = await getAuthHeaders();
      await saveDailyNotesEvent({headers}, planId, {kind:"position", skill_id:task.skill_id,
        page_id:pages[next].id, completed_page_ids:finished, navigation_id:navigation.current.id, sequence});
      if (sequence === navigation.current.sequence) setProgressError("");
    } catch {
      if (sequence === navigation.current.sequence) setProgressError("Your reading position could not sync.");
    }
  };
  const finishPage = () => current ? Array.from(new Set([...completed, current.id])) : completed;
  const lesson = teaching[task.approach];
  const item = task.check;
  const coreLesson = task.approach === "foundation" && item?.kind === "core";
  const guidedCheck = coreLesson || (guidedFirst && pages.length > 0 && item && item.kind !== "self_check");
  const assisted = support || usedFullNotes;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (pending.current || timedOut || feedback || read) return;
    pending.current = true;
    setWorking(true);
    setError("");
    try {
      const headers = await getAuthHeaders();
      const result = await saveDailyNotesEvent({headers}, planId, item
        ? {kind: "check", skill_id: task.skill_id, item_id: item.id, answer: answer.trim() || undefined, assisted}
        : {kind: "read", skill_id: task.skill_id});
      if (result.feedback) setFeedback(result.feedback);
      else setRead(true);
    } catch (failure) {
      if (failure instanceof ApiRequestError && failure.status === 503) {
        setError("We couldn’t check your answer just now. Your learning level is unchanged. Try again.");
      } else if (failure instanceof ApiRequestError && failure.status === 422 && item) {
        setError("Try stating your answer more clearly, then check it again.");
      } else {
        setError("Your progress could not be saved. Try again or reopen today’s notes.");
      }
    } finally {
      pending.current = false;
      setWorking(false);
    }
  };

  const guided = support || Boolean(feedback);
  const pageAsk = current && task.content_version ? askHref(current, task.content_version) : undefined;
  const remember = () => saveNotesReturnPosition(returnKey, pageArticle.current);
  const notes = current ? <>
    <nav className={styles.navigation} aria-label={`Reading pages for ${task.title}`}>
      <button type="button" disabled={pageIndex === 0} onClick={() => void storePosition(pageIndex - 1, completed, true)}>Previous</button>
      <span>Page {pageIndex + 1} of {pages.length}</span>
      <button type="button" disabled={pageIndex >= pages.length - 1 || timedOut}
        onClick={() => void storePosition(pageIndex + 1, finishPage(), true)}>Next</button>
      {pageAsk ? <Link href={pageAsk} prefetch={false} onClick={remember}>Ask AI about this page</Link> : null}
    </nav>
    <progress className="journey-progress" aria-label={`Reading progress for ${task.title}`} value={completed.length} max={pages.length} />
    <div className={styles.dailyPage} ref={pageArticle} key={current.id} tabIndex={-1}>
      <NoteLessonPage page={current} onOpenAsk={remember} checkQuestion={item?.question}
        askHref={pageAsk ? id => `${pageAsk}&notesBlock=${encodeURIComponent(id)}` : undefined} />
      {pageIndex === pages.length - 1 && task.recap ? <LessonRecap recap={task.recap} /> : null}
    </div>
    <button type="button" className={styles.markRead} disabled={completed.includes(current.id) || timedOut}
      onClick={() => void storePosition(pageIndex, finishPage(), false)}>
      {completed.includes(current.id) ? "Page marked read" : "Mark page read"}
    </button>
    {progressError ? <p role="alert">{progressError} <button type="button" className={styles.markRead}
      onClick={() => void storePosition(pageIndex, completed, false)}>Retry saving progress</button></p> : null}
  </> : task.blocks.length ? <DailyTeachingPoints text="" blocks={task.blocks} /> : null;
  const showLesson = guided || (guidedFirst && !practiceStarted);
  const actionLabel = !item ? "Mark this focus reviewed" : item.kind === "self_check" ? "Reveal the reasoning" : "Check my answer";

  return <article className={styles.card} data-tone={task.recall_only ? 2 : 0}>
    <div className={styles.eyebrow}><span>{task.recall_only ? "Scheduled recall" : lesson.label}</span><span className={styles.badge}>{label}</span></div>
    {!current ? <NotesSourceBadge type="NCERT" /> : null}
    <h2>{task.title}</h2>
    <p>{task.recall_only ? "Make a quick attempt from memory, then check your reasoning." : lesson.detail}</p>
    {task.needs_more_time ? <p className={styles.sessionScope}>This concept may take longer than the time available. You can pick up from your saved page.</p> : null}
    {task.more_pages && !task.needs_more_time ? <p className={styles.sessionScope}>This session covers part of the topic. The other pages are in Full Notes.</p> : null}
    {guidedFirst && showLesson && notes}
    {guidedCheck && !practiceStarted ? <button type="button" className={styles.markRead} disabled={timedOut} onClick={() => {
      setSupport(false);
      setPracticeStarted(true);
    }}>Put the notes away and try</button> : <form onSubmit={save} className={styles.dailyCheck}>
      {item ? <>
        <h3>{item.kind === "self_check" ? "Check your reasoning" : "Try a quick check"}</h3>
        <div><NoteLearningText text={item.question} /></div>
        {!feedback && item.kind !== "self_check" && <>
          <label>Your answer<input value={answer} onChange={event => setAnswer(event.target.value)} required maxLength={250} autoComplete="off" disabled={working || timedOut} /></label>
          {assisted && <p>Answer with support. This attempt is for practice.</p>}
        </>}
      </> : null}
      {!feedback && !read && <button type="submit" className={`${styles.markRead} ${styles.checkAction}`} aria-busy={working} disabled={working || timedOut || Boolean(item && item.kind !== "self_check" && !answer.trim())}>
        <span className={styles.checkActionLabel}>{actionLabel}</span>
        {working && <span>{item && item.kind !== "self_check" ? "Checking…" : "Saving…"}</span>}
      </button>}
      {feedback && <div className={styles.interrupt} role="status">
        <strong>{feedback.correct === null ? "Compare your reasoning" : feedback.correct ? "Correct" : "Review this step"}</strong>
        <div><NoteLearningText text={feedback.explanation} /></div>
        {feedback.assisted && <p>This attempt was saved as practice with support.</p>}
      </div>}
      {read && <p role="status">Review saved.</p>}
      {error && <p role="alert">{error}</p>}
    </form>}
    {!guidedFirst && showLesson && notes}
    {notes && !showLesson &&
      <button type="button" className={styles.markRead} onClick={() => setSupport(true)}>Show source notes</button>}
    <button type="button" className={styles.markRead} onClick={onOpenSource}>Open source in full notes</button>
  </article>;
}
