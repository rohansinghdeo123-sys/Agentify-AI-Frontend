"use client";

import { memo, useEffect, useRef, useState, type FormEvent } from "react";
import { useAuth } from "@/context/AuthContext";
import { ApiRequestError } from "@/lib/apiClient";
import { PLANNING_PROFICIENCY_OPTIONS } from "@/features/planning/contracts";
import { saveDailyNotesEvent, type DailyNotesFeedback, type DailyNotesTask } from "@/features/study/api";
import { NoteLearningText, NotesSourceBadge } from "./NoteLearningBlocks";
import ThemedNotePoints from "./ThemedNotePoints";
import styles from "./topic-notes.module.css";

const DailyTeachingPoints = memo(ThemedNotePoints);

const teaching = {
  foundation: {label: "Build the foundation", detail: "Start with the idea and follow the reasoning before trying the check."},
  apply: {label: "Apply what you know", detail: "Use the method in a new example. Open the notes for a step-by-step refresher."},
  retrieve: {label: "Recall from memory", detail: "Try the question first. Then revisit the source if you need a refresher."},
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

export default function DailyNotes({planId, task, timedOut, usedFullNotes, onOpenSource}: {
  planId: string;
  task: DailyNotesTask;
  timedOut: boolean;
  usedFullNotes: boolean;
  onOpenSource: () => void;
}) {
  const {getAuthHeaders} = useAuth();
  const [answer, setAnswer] = useState("");
  const [feedback, setFeedback] = useState<DailyNotesFeedback | null>(task.feedback);
  const [read, setRead] = useState(task.read);
  const [support, setSupport] = useState(task.approach === "foundation");
  const [practiceStarted, setPracticeStarted] = useState(Boolean(task.feedback));
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const label = PLANNING_PROFICIENCY_OPTIONS.find(mode => mode.value === task.mode)?.label;
  const lesson = teaching[task.approach];
  const item = task.check;
  const coreLesson = task.approach === "foundation" && item?.kind === "core";
  const assisted = coreLesson ? support : task.approach !== "foundation" && (support || usedFullNotes);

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
  const notes = task.blocks.length ? <DailyTeachingPoints text="" blocks={task.blocks} /> : null;
  const actionLabel = !item ? "Mark this focus reviewed" : item.kind === "self_check" ? "Reveal the reasoning" : "Check my answer";

  return <article className={styles.card} data-tone={task.recall_only ? 2 : 0}>
    <div className={styles.eyebrow}><span>{task.recall_only ? "Scheduled recall" : lesson.label}</span><span className={styles.badge}>{label}</span></div>
    <NotesSourceBadge type="NCERT" />
    <h2>{task.title}</h2>
    <p>{task.recall_only ? "Make a quick attempt from memory, then check your reasoning." : lesson.detail}</p>
    {task.approach === "foundation" && (!coreLesson || !practiceStarted || guided) && notes}
    {coreLesson && !practiceStarted ? <button type="button" className={styles.markRead} disabled={timedOut} onClick={() => {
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
    {task.approach !== "foundation" && guided && notes}
    {notes && !guided && (task.approach !== "foundation" || practiceStarted) &&
      <button type="button" className={styles.markRead} onClick={() => setSupport(true)}>Show source notes</button>}
    <button type="button" className={styles.markRead} onClick={onOpenSource}>Open source in full notes</button>
  </article>;
}
