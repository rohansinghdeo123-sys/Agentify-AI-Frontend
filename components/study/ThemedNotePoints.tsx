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

const provenance: Record<NonNullable<NoteTeachingBlock["derivation"]>, string> = {
  ncert_derived: "NCERT concept",
  approved_section_index: "NCERT section index",
  reviewed_teacher_explanation: "Teacher explanation based on NCERT",
  ai_explanation: "AI explanation based on NCERT",
  reviewed_worked_practice: "Practice based on NCERT",
  supplementary_example: "Supplementary example",
};

function WorkedSteps({ steps }: { steps: string[] }) {
  return <ol className={styles.workedSteps}>{steps.map((step, index) =>
    <li key={index}><NoteLearningText text={step} /></li>)}</ol>;
}

function Solution({ block }: { block: NoteTeachingBlock }) {
  const steps = block.worked_steps || [];
  const expanded = block.expanded_text || "";
  // Compact pages can attach examples or a teacher's explanation to a
  // textbook concept. Retain the provenance of each part when revealing it.
  const parts = block.expansion_parts?.length
    ? block.expansion_parts
    : expanded.split(/\n\s*\n/).map(text => ({ text, derivation: undefined }));
  const normalize = (text: string) => text.trim().replace(/\s+/g, " ");
  const taught = new Set([block.text, steps.join(" "), [block.text, ...steps].join(" ")].map(normalize));
  const remaining = steps[0] === block.text ? steps.slice(1) : steps;
  return <>
    {remaining.length ? <WorkedSteps steps={remaining} /> : null}
    {parts.map(({text, derivation}, index) => {
      if (!text.trim() || taught.has(normalize(text))) return null;
      const continuation = !index && text.startsWith(block.text) && /\s/.test(text.charAt(block.text.length));
      return <div key={index} className={styles.reasoningPart}>
        {derivation && derivation !== block.derivation ? <span className={styles.provenance}>{provenance[derivation]}</span> : null}
        <NoteLearningText text={continuation ? text.slice(block.text.length).trimStart() : text} />
      </div>;
    })}
  </>;
}

function ComparisonTable({ table }: { table: NonNullable<NoteTeachingBlock["table"]> }) {
  return <div className={styles.comparison} tabIndex={0} role="region" aria-label="Concept comparison">
    <table><thead><tr>{table.headers.map((header, i) => <th key={i} scope="col"><NoteLearningText text={header} /></th>)}</tr></thead>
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
        {block.derivation ? <span className={styles.provenance}>{provenance[block.derivation]}</span>
          : <NotesSourceBadge type={block.source_type} />}
        {block.table ? <ComparisonTable table={block.table} />
          : block.worked_steps?.length && !preview ? <>
            {block.problem ? <NoteLearningText text={block.problem} /> : null}
            <WorkedSteps steps={block.problem === block.worked_steps[0] ? block.worked_steps.slice(1) : block.worked_steps} />
          </>
          : lead ? <><strong>{lead} </strong><NoteLearningText text={block.text.slice(lead.length).trimStart()} /></>
          : <NoteLearningText text={block.text} />}
        {block.expanded_text || block.expansion_parts?.length || (preview && block.worked_steps?.length) ? <div className={styles.expandedReasoning}>
          {!preview && block.expanded_text && ["definition", "formula", "worked_example"].includes(block.kind)
            ? <NoteLearningText text={block.expanded_text} />
            : <details><summary>{preview ? worked ? "Reveal full worked solution" : "Read the full explanation" : "See the full reasoning"}</summary>
              <Solution block={block} />
            </details>}
        </div> : null}
        {askHref && block.id && (label || block.kind === "explanation") ? <Link className={styles.askBlock} href={askHref(block.id)}
          prefetch={false} onClick={onOpenAsk} aria-label={`Ask AI about ${(label || "this explanation").toLowerCase()} ${i + 1}`}>Ask about this</Link> : null}
      </div>
    </li>;
  })}</ul>;
}
