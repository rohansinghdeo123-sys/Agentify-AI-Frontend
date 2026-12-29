import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import NotesChemistryText from "@/components/study/NotesChemistryText";
import NoteLessonPage from "@/components/study/NoteLessonPage";
import type { NotePage } from "@/features/study/api";
describe("notes scientific notation",()=>{
 it("preserves Unicode formula values and renders ASCII formula subscripts",()=>{
  const html=renderToStaticMarkup(createElement(NotesChemistryText,{text:"H₂O CO₂ H₂SO₄ Ca(OH)₂; H2O CO2; 273.15 K and 6.022 × 10²³ mol⁻¹"}));
  const visible=html.replace(/<[^>]+>/g,"");
  expect(visible).toContain("273.15 K");expect(visible).toContain("6.022 × 10²³ mol⁻¹");
  expect(html).toContain("<sub>2</sub>");expect(visible).toContain("Ca(OH)");
 });
 it("typesets named indices and whole exponents in plain-text equations",()=>{
  const html=renderToStaticMarkup(createElement(NotesChemistryText,{text:"M_initial V_initial = M_final V_final. E_photon. K(p) = K(c)(RT)^Δn(g). 10^(−4.30), 10^-3.20, [A]^a, 10^(5+8), mL^(-1)."}));
  expect(html).toContain("M<sub>initial</sub>");
  expect(html).toContain("E<sub>photon</sub>");
  for (const exponent of ["Δn(g)", "-4.30", "-3.20", "a", "5+8", "-1"]) expect(html).toContain(`<sup>${exponent}</sup>`);
 });
 it("keeps complete ion charges separate from comparisons and reaction arrows",()=>{
  const html=renderToStaticMarkup(createElement(NotesChemistryText,{text:"O²⁻>F⁻>Na⁺>Mg²⁺. S^2- + X⁺ + A⁻ + Cr₂O₇²⁻. M(g) -> M⁺(g) + e⁻."}));
  expect(html.match(/<sup>2-<\/sup>/g)).toHaveLength(3);
  expect(html.match(/&gt;/g)).toHaveLength(3);
  expect(html.match(/→/g)).toHaveLength(1);
  expect(html).not.toContain("^");
  expect(html).toContain("<sub>7</sub>");
 });
});

import { notePoints } from "@/components/study/notePoints";
import ThemedNotePoints from "@/components/study/ThemedNotePoints";
describe("themed source bullets",()=>{
 it("separates ideas without rewriting words, decimals, abbreviations or parenthesised examples",()=>{
  const source="Density is 1.25 g cm⁻³. Examples (e.g. H₂O and CO₂) retain their notation. Temperature is 273.15 K; units remain unchanged.";
  const points=notePoints(source);
  expect(points).toHaveLength(4);
  expect(points.join(" ")).toBe(source);
  expect(points[1]).toContain("e.g. H₂O");
 });
 it("renders distinct semantic bullets and highlights source examples",()=>{
  const html=renderToStaticMarkup(createElement(ThemedNotePoints,{text:"Matter has mass. It occupies space. For example, water is matter."}));
  expect(html.match(/<li/g)).toHaveLength(3);
  expect(html).toContain("In practice");
 });
 it("keeps math expressions intact",()=>{
  const display = "$$\nM = \\frac{n}{V}\n$$";
  expect(notePoints(display)).toEqual([display]);
  expect(notePoints("$M = \\frac{n}{V}$. Use the supplied units.")).toHaveLength(1);
 });
});

describe("NCERT source boundaries in the Notes reader", () => {
 const base: NotePage = {id:"a", title:"Density", text:"Density is mass per unit volume.", source_pages:[99]};
 const render = (data: Partial<NotePage>) => renderToStaticMarkup(createElement(NoteLessonPage, {page:{...base,...data}}));
 it("shows the objective and teaching before optional textbook evidence, using only supplied PDF indexes", () => {
  const html = render({
   objective:"Relate mass to volume.",
   pdf_evidence:[{section_id:"internal_anchor", section_title:"Density", source_pages:[3,2,3,0,-1,1.5], excerpt:"Mass per unit volume."}],
   blocks:[
    {kind:"definition", text:"Density is mass divided by volume.", derivation:"ncert_derived"},
    {kind:"explanation", text:"Keep the units consistent.", derivation:"ai_explanation"},
    {kind:"example", text:"Water in a jar.", derivation:"supplementary_example"},
   ],
  });
  expect(html).toContain("PDF pages 2, 3");
  expect(html).not.toContain("99");
  expect(html).not.toContain("internal_anchor");
  expect(html).toContain("<blockquote>");
  expect(html).toContain("AI explanation based on NCERT");
  expect(html).toContain("Supplementary example");
  expect(html.indexOf("Relate mass")).toBeLessThan(html.indexOf("Density is mass"));
  expect(html.indexOf("Density is mass")).toBeLessThan(html.indexOf("NCERT textbook references"));
 });
 it("never substitutes a broader reference for a missing section", () => {
  const html = render({blocks:[{kind:"definition",text:base.text,derivation:"approved_section_index"}], source_limitations:["Missing section.", "Missing section."]});
  expect(html).toContain("NCERT section index");
  expect(html).not.toContain("PDF page");
  expect(html.match(/Missing section\./g)).toHaveLength(1);
  expect(render({})).toContain("PDF page 99");
 });
 it("preserves the problem, reasoning and additional source details on worked pages", () => {
  const steps = ["Divide mass by volume.", "Check the units."];
  const problem = "Find the density.";
  const begin = render({blocks:[{kind:"worked_example",text:[problem,...steps].join("\n"),problem,worked_steps:[problem,...steps]}]});
  expect(begin.match(/Find the density\./g)).toHaveLength(1);
  expect(begin.match(/<li>/g)).toHaveLength(2);
  const preview = {kind:"worked_example", text:problem, worked_steps:steps, presentation:"source_preview" as const};
  const advanced = render({blocks:[{...preview, expanded_text:steps.join(" ") + "\n\nUse matching units for both samples."}]});
  expect(advanced).toContain("Use matching units for both samples.");
  expect(advanced.match(/Divide mass by volume\./g)).toHaveLength(1);
  expect(render({blocks:[preview]})).toContain("Reveal full worked solution");
 });
 it("reveals each compact teaching part with its own source and no repeated opening", () => {
  const html = render({blocks:[{
   kind:"definition", text:base.text, derivation:"ncert_derived", presentation:"source_preview",
   expansion_parts:[
    {text:base.text, derivation:"ncert_derived"},
    {text:"Divide the measured mass by the volume.", derivation:"reviewed_teacher_explanation"},
    {text:"For a cube, find the volume first.", derivation:"supplementary_example"},
   ],
  }]});
  expect(html.match(/Density is mass per unit volume\./g)).toHaveLength(1);
  expect(html).toMatch(/Teacher explanation based on NCERT.*Divide the measured mass/);
  expect(html).toMatch(/Supplementary example.*For a cube/);
 });
});
