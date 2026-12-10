import type { NotePage } from "@/features/study/api";
import { NoteLearningText, NotesSourceBadge, PatternInterrupt } from "./NoteLearningBlocks";
import ThemedNotePoints from "./ThemedNotePoints";
import styles from "./topic-notes.module.css";

export function LessonRecap({ recap }: { recap: NonNullable<NotePage["recap"]> }) {
  return <section className={styles.recap} aria-label={recap.heading}>
    <h3>{recap.heading}</h3>
    <ul>{recap.points.map(point => <li key={point}><NoteLearningText text={point} /></li>)}</ul>
  </section>;
}

export default function NoteLessonPage({ page, askHref, onOpenAsk, checkQuestion }: {
  page: NotePage; askHref?: (id: string) => string; onOpenAsk?: () => void; checkQuestion?: string;
}) {
  const sourceTypes = [...new Set([...(page.source_types || []), ...(page.source_type ? [page.source_type] : []),
    ...(page.provenance || page.source_refs || []).flatMap(reference => reference.source_type ? [reference.source_type] : [])])];
  const questions = page.questions?.filter(question => question.question !== checkQuestion);
  return <>
    <div className={styles.sourceBadges}>{sourceTypes.map(type => <NotesSourceBadge key={type} type={type} />)}</div>
    <h2>{page.title}</h2>
    {page.objective ? <p className={styles.objective}><NoteLearningText text={page.objective} /></p> : null}
    {page.source_pages?.length ? <p>{page.source_type || page.source || "Source"} reference · PDF {page.source_pages.length === 1 ? "page" : "pages"} {page.source_pages.join(", ")}</p> : null}
    <ThemedNotePoints text={page.text} blocks={page.blocks} askHref={askHref} onOpenAsk={onOpenAsk} />
    {page.flow ? <figure className={styles.lessonFlow}>
      <figcaption>{page.flow.label}</figcaption>
      <ol>{page.flow.steps.map((step, index) => <li key={step}>
        {index ? <span aria-hidden="true" className={styles.flowConnector}>→</span> : null}
        <NoteLearningText text={step} />
      </li>)}</ol>
    </figure> : null}
    {page.interrupts?.filter(item => !checkQuestion || item.question !== checkQuestion).map((item, index) =>
      <PatternInterrupt key={index} interrupt={item} />)}
    {page.recap ? <LessonRecap recap={page.recap} /> : null}
    {questions?.length ? <section className={styles.review} aria-label="Check your understanding"><h3>Check your understanding</h3>
      <ol>{questions.map((question, index) => <li key={index}><NoteLearningText text={question.question} />
        <details><summary>Check the reasoning</summary><NoteLearningText text={question.answer} /></details>
      </li>)}</ol>
    </section> : null}
    {page.transition ? <div className={styles.transition}><NoteLearningText text={page.transition} /></div> : null}
  </>;
}
