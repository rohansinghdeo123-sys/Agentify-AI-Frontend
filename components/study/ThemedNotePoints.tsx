import Link from "next/link";
import { notePoints } from "./notePoints";
import styles from "./topic-notes.module.css";
import { NoteLearningText, NotesSourceBadge, PatternInterrupt } from "./NoteLearningBlocks";
import type { NoteTeachingBlock } from "@/features/study/api";

const labels: Record<string, string> = {
  prerequisite: "Before you start", definition: "Scientific definition", formula: "Formula and rules",
  law: "Scientific law", principle: "Key principle", terms: "Symbols and terms", units: "Units",
  condition: "When it applies", conditions: "When it applies", limitation: "Important exception",
  worked_example: "Worked example", derivation: "Derivation", misconception: "A common mistake",
  clarification: "Clarification", example: "In practice", comparison: "Compare", takeaway: "Key takeaway",
};

function WorkedSteps({ steps }: { steps: string[] }) {
  return <ol className={styles.workedSteps}>{steps.map((step, index) =>
    <li key={index}><NoteLearningText text={step} /></li>)}</ol>;
}

function ComparisonTable({ table }: { table: NonNullable<NoteTeachingBlock["table"]> }) {
  return <div className={styles.comparison} tabIndex={0} role="region" aria-label="Concept comparison">
    <table><thead><tr>{table.headers.map((header, i) => <th key={i} scope="col">{header}</th>)}</tr></thead>
      <tbody>{table.rows.map((row, index) => <tr key={index}>{row.map((cell, i) => i === 0
        ? <th key={i} scope="row"><NoteLearningText text={cell} /></th>
        : <td key={i}><NoteLearningText text={cell} /></td>)}</tr>)}</tbody>
    </table>
  </div>;
}

type Props = {
  text: string;
  blocks?: NoteTeachingBlock[];
  askHref?: (id: string) => string;
  onOpenAsk?: () => void;
};

export default function ThemedNotePoints({ text, blocks, askHref, onOpenAsk }: Props) {
  const points: NoteTeachingBlock[] = blocks?.length ? blocks : notePoints(text).map(value => ({ kind: "legacy", text: value }));
  return <ul className={styles.points} role="list">{points.map((block, i) => {
    if (block.kind === "pattern_interrupt") {
      return <li key={i} className={styles.interruptItem}><PatternInterrupt interrupt={{
        type: block.interrupt_type || "think_about_it", heading: block.heading || "Pause and think",
        question: block.question || block.activity || block.text, hint: block.hint, answer: block.answer,
      }} /></li>;
    }
    const worked = block.kind === "worked_example" || block.kind === "derivation";
    const preview = block.presentation === "source_preview";
    const kind = block.kind === "legacy" && /^(?:For example|For instance|Example)\b/i.test(block.text)
      ? "example" : block.kind;
    const label = preview && worked ? "Try this example" : labels[kind];
    const colon = block.text.indexOf(":");
    const lead = block.kind === "legacy" && colon > 0 && colon < 85 ? block.text.slice(0, colon + 1) : "";
    return <li key={block.id || i} data-kind={kind}>
      <span className={styles.dot} aria-hidden="true" />
      <div className={styles.teachingText}>
        {label ? <span className={styles.exampleLabel}>{label}</span> : null}
        {block.derivation ? <span className={styles.provenance}>
          {block.derivation === "ai_explanation" ? "AI explanation based on NCERT"
            : block.derivation === "reviewed_worked_practice" ? "Practice based on NCERT"
            : "NCERT-based teaching notes"}
        </span> : <NotesSourceBadge type={block.source_type} />}
        {block.table ? <ComparisonTable table={block.table} />
          : block.worked_steps?.length && !preview ? <WorkedSteps steps={block.worked_steps} />
          : lead ? <><strong>{lead} </strong><NoteLearningText text={block.text.slice(lead.length).trimStart()} /></>
          : <NoteLearningText text={block.text} />}
        {block.expanded_text ? <div className={styles.expandedReasoning}>
          {!preview && ["definition", "formula", "worked_example"].includes(block.kind)
            ? <NoteLearningText text={block.expanded_text} />
            : <details><summary>{preview ? worked ? "Reveal full worked solution" : "Read full source explanation" : "See the full reasoning"}</summary>
              {block.worked_steps?.length ? <WorkedSteps steps={block.worked_steps} /> : <NoteLearningText text={block.expanded_text} />}
            </details>}
        </div> : null}
        {askHref && block.id && (label || block.kind === "explanation") ? <Link className={styles.askBlock} href={askHref(block.id)}
          prefetch={false} onClick={onOpenAsk} aria-label={`Ask AI about ${(label || "this explanation").toLowerCase()} ${i + 1}`}>Ask about this</Link> : null}
      </div>
    </li>;
  })}</ul>;
}
