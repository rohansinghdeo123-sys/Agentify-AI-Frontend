import { Fragment } from "react";
import { tokenizeStudyText } from "@/lib/studyChemistry";

// Keep compound exponents and descriptive subscripts together when a
// plain-text NCERT expression is outside the shared chemical tokenizer.
function notation(text: string) {
  if (!/[_^]/.test(text)) return text;
  return text.split(/((?<=\b[A-Za-z])_[A-Za-z]{2,18}\b|(?<=[A-Za-z0-9)\]|])\^(?:\([A-Za-z0-9.+/−-]+\)|Δn\(g\)|[A-Za-z](?!\w)|[+−-]?\d+(?:\.\d+)?))/g)
    .map((part, i) => {
      if (i % 2 === 0) return part;
      if (part.startsWith("_")) return <sub key={i}>{part.slice(1)}</sub>;
      return <sup key={i}>{part.startsWith("^(") ? part.slice(2, -1) : part.slice(1)}</sup>;
    });
}

function renderText(text: string) {
  // The shared integer-power tokenizer must not consume only the whole
  // number of a fractional exponent (for example, a pH calculation).
  const display = text.replace(/\^([+−-]?\d+\.\d+)/g, "^($1)");
  return <>{tokenizeStudyText(display).map((p,i) => {
    if(p.kind === "text") return <span key={i}>{notation(p.value)}</span>;
    if(p.kind === "hybridization") return <span key={i}>sp<sup>{p.superscript}</sup></span>;
    if(p.kind === "variable_subscript") return <span key={i}>{p.value}<sub>{p.subscript}</sub></span>;
    if(p.kind === "variable_power") return <span key={i}>{p.value}<sup>{p.superscript}</sup></span>;
    return <span key={i}>{p.atoms.map((a,j)=><span key={j}>{a.symbol}{a.subscript?<sub>{a.subscript}</sub>:null}</span>)}{p.superscript?<sup>{p.superscript}</sup>:null}</span>;
  })}</>;
}

export default function NotesChemistryText({text}:{text:string}) {
  // Read the entire charge before treating a minus followed by ">" as
  // an arrow, or a single-letter ion as a variable raised to a power.
  const parts = text.split(/([⁰¹²³⁴⁵⁶⁷⁸⁹]*[⁻⁺](?![⁰¹²³⁴⁵⁶⁷⁸⁹])|\^\d*[+-](?!\d))/g);
  if (parts.length === 1) return renderText(text);
  return <>{parts.map((part, i) => i % 2
    ? <sup key={i}>{part.replace(/^\^/, "").normalize("NFKC").replace("−", "-")}</sup>
    : <Fragment key={i}>{renderText(part)}</Fragment>)}</>;
}
