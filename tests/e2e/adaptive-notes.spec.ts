import { expect, test } from "@playwright/test";
import type { ChapterNotes, NotePage } from "../../features/study/api";
import planned from "./fixtures/planned-learning.json";
import { installWorkspaceMocks, WORKSPACE_TEST_BACKEND, WORKSPACE_TEST_USER_ID } from "./helpers/mockWorkspace";

const headers = {"access-control-allow-origin":"*","access-control-allow-headers":"Authorization, Content-Type"};
const pages: NotePage[] = [
  {id:"water-observe",page_number:1,title:"What changes when water freezes?",text:"Water can change its state while remaining the same substance.",source_type:"NCERT",source_section_ids:["physical_states"],
    blocks:[{kind:"explanation",text:"Cooling water can change liquid water to ice. Its molecules remain H2O: a change of state does not turn it into CO2.",source_type:"NCERT"}],
    interrupts:[{type:"predict_what_happens",heading:"Predict the molecule",question:"Will freezing change H2O into CO2?",hint:"Think about physical state and chemical composition separately.",answer:"No. H2O remains H2O; freezing changes its physical state."}]},
  {id:"water-explain",page_number:2,title:"Separate physical state from composition",text:"State and composition answer different questions.",source_type:"NCERT",source_types:["NCERT"],source_section_ids:["physical_states","physical_changes"],
    blocks:[{kind:"definition",text:"A physical change changes a physical property while preserving chemical composition.",source_type:"NCERT"},
      {kind:"explanation",text:"In a closed container, melting changes the arrangement of water molecules while preserving their identity.",expanded_text:"The molecules remain H2O before and after melting; their arrangement and freedom of movement change.",source_type:"NCERT"}]},
  {id:"water-check",page_number:3,title:"Use the idea in a new situation",text:"Apply the distinction rather than memorising a label.",source_type:"NCERT",source_section_ids:["physical_changes"],
    blocks:[{kind:"takeaway",text:"Check whether the substance keeps its composition; a change in shape or state alone is not evidence of a new substance.",source_type:"NCERT"}],
    questions:[{question:"Does cutting ice into smaller pieces create a new compound?",answer:"No. The pieces retain the composition H2O."}]},
];
const lesson: ChapterNotes = {
  resolution:"lesson",chapter:{slug:"matter_around_us",name:"Matter Around Us",class_level:"Class 8",subject:"Science",chapter_number:1},
  topic_id:"matter_states",topic_title:"Water and its states",active_unit_id:"matter_states",catalog_source:"published",can_save_position:true,
  content_version:"adaptive_notes_v2_water_first",source_fingerprint:"water-sources-v1",proficiency:"know_the_basics",learning_depth:"concept focused",explanation_style:"balanced",
  estimated_minutes:{min:20,max:30},pages,completed_page_ids:[],saved_page:0,saved_page_id:pages[0].id,concepts:[],
  review_required:[{reason:"The sources describe different temperature conditions; this point needs review before they can be combined."}],
};
const url = `/dashboard/study/notes/${lesson.chapter.slug}?topic=${lesson.topic_id}&classLevel=Class+8&subject=Science`;

test("today and full notes keep teaching, supporting examples and PDF evidence distinct", async ({page}, testInfo) => {
  await installWorkspaceMocks(page);
  const first: NotePage = {
    ...pages[0], title:"Physical changes", objective:"Describe what stays the same when matter changes state.",
    pdf_evidence:[{section_id:"states", section_title:"States of matter", source_pages:[2], excerpt:"Water can exist as ice."}],
    blocks:[
      {kind:"definition", text:"A physical change preserves the composition of a substance.", derivation:"ncert_derived"},
      {kind:"explanation", text:"The substance remains water even as the arrangement of molecules changes.", derivation:"ai_explanation"},
      {kind:"example", text:"Freezing water changes its state from liquid to solid.", derivation:"supplementary_example"},
    ],
  };
  const payload: ChapterNotes = {...lesson, pages:[first, pages[1]], review_required:[], daily:{
    id:"d".repeat(64), study_date:"2026-12-20", budget_minutes:5, tasks:[{
      skill_id:"physical_states", title:"Physical states", mode:"new_to_it", approach:"foundation",
      recall_only:false, page_id:first.id, pages:[first], more_pages:true, blocks:[], read:false, check:null, feedback:null,
    }],
  }};
  await page.route(`${WORKSPACE_TEST_BACKEND}/notes/**`, route=>route.fulfill({headers, json:payload}));
  await page.goto(url);
  await expect(page.getByText(/Today’s reading plan covers about 5 min/)).toBeVisible();
  await expect(page.getByText("20–30 min · Topic duration")).toBeVisible();
  await expect(page.getByText("Page 1 of 1",{exact:true})).toBeVisible();
  for (const view of ["Today’s notes", "Full notes"]) {
    if (view === "Full notes") {
      await page.getByRole("button",{name:view,exact:true}).click();
      await expect(page.getByText("Page 1 of 2",{exact:true})).toBeVisible();
    }
    const reader = page.locator("article:visible");
    await expect(reader.getByText(first.objective!)).toBeVisible();
    await expect(reader.getByText("NCERT concept",{exact:true})).toBeVisible();
    await expect(reader.getByText("AI explanation based on NCERT",{exact:true})).toBeVisible();
    await expect(reader.getByText("Supplementary example",{exact:true})).toBeVisible();
    await expect(reader.getByText("Water can exist as ice.")).toBeHidden();
    await reader.getByText("NCERT textbook references",{exact:true}).click();
    await expect(reader.getByText("States of matter · PDF page 2")).toBeVisible();
    await expect(reader.locator("blockquote")).toHaveText("Water can exist as ice.");
    await page.screenshot({path:testInfo.outputPath(view === "Full notes" ? "full.png" : "daily.png"),fullPage:true});
  }
});

test("missing PDF evidence shows the reason and never invents references", async ({page}) => {
  await installWorkspaceMocks(page);
  const reason = "This chapter’s NCERT PDF could not be verified.";
  await page.route(`${WORKSPACE_TEST_BACKEND}/notes/**`,route=>route.fulfill({headers,json:{
    ...lesson, pages:[], source_limitations:[reason], review_required:[],
  }}));
  await page.goto(url);
  await expect(page.getByText(reason)).toBeVisible();
  await expect(page.getByText(/PDF page/)).toHaveCount(0);
  await expect(page.getByText("Notes could not open")).toHaveCount(0);
});

test("the notes countdown preserves page controls until the study session expires", async ({ page }) => {
  await installWorkspaceMocks(page);
  const now = Date.now();
  const deadline = new Date(now + 60_000).toISOString();
  await page.clock.install({ time: now });
  await page.route(`${WORKSPACE_TEST_BACKEND}/notes/**`, route => route.fulfill({
    headers,
    json: { ...lesson, study_session: { ends_at: deadline, remaining_seconds: 60 } },
  }));
  await page.goto(`${url}&planned=1&startSession=1`);

  const countdown = page.getByRole("timer");
  const askAI = page.getByRole("link", { name: "Ask AI about this page" });
  const nextPage = page.getByRole("button", { name: "Next", exact: true });
  await expect(countdown).toContainText("remaining");
  await expect(page).toHaveURL(restoredUrl => !restoredUrl.searchParams.has("startSession"));
  await expect(nextPage).toBeEnabled();
  const initialCountdown = await countdown.textContent();
  const askHref = await askAI.getAttribute("href");
  expect(askHref).toBeTruthy();

  await page.clock.fastForward(2_000);
  await expect(countdown).not.toHaveText(initialCountdown ?? "");
  await expect(askAI).toHaveAttribute("href", askHref!);
  await expect(nextPage).toBeEnabled();

  await page.clock.fastForward(60_000);
  await expect(page.getByRole("status")).toContainText("Study time is up");
  await expect(nextPage).toBeDisabled();
});

test("daily evidence is saved separately and the exact full source stays available", async ({page}) => {
  await installWorkspaceMocks(page);
  const id = "a".repeat(64);
  const itemId = "b".repeat(64);
  let checked = false;
  let checkAttempts = 0;
  await page.route(`${WORKSPACE_TEST_BACKEND}/notes/**`, route => {
    const method = route.request().method();
    if (method === "OPTIONS") return route.fulfill({headers});
    if (method === "POST") {
      const submitted = route.request().postDataJSON();
      if (submitted.kind === "time") return route.fulfill({headers,json:{saved:true}});
      expect(submitted).toMatchObject({
        kind:"check", skill_id:"physical_changes", item_id:itemId, answer:"no", assisted:false,
      });
      if (++checkAttempts === 1) return route.fulfill({headers,status:503,json:{detail:"Review unavailable"}});
      checked = true;
      return route.fulfill({headers,json:{saved:true,feedback:{correct:true,assisted:false,explanation:"The substance keeps its composition."}}});
    }
    const params = new URL(route.request().url()).searchParams;
    expect(params.get("study_timezone")).toBeTruthy();
    return route.fulfill({headers,json:{...lesson,daily:{
      id,study_date:"2026-11-29",budget_minutes:15,tasks:[{
        skill_id:"physical_changes",title:"Physical changes",mode:"mostly_confident",approach:"retrieve",
        recall_only:false,page_id:pages[2].id,blocks:pages[2].blocks,read:false,
        check:{id:itemId,kind:"recall",question:"Does cutting ice create a new compound?"},
        feedback:checked ? {correct:true,assisted:false,explanation:"The substance keeps its composition."} : null,
      }],
    }}});
  });
  await page.goto(url);
  await expect(page.getByRole("heading",{name:"Physical changes",exact:true})).toBeVisible();
  await expect(page.getByText("Recall from memory",{exact:true})).toBeVisible();
  await expect(page.getByText("Mostly Confident",{exact:true})).toBeVisible();
  await page.getByRole("textbox",{name:"Your answer"}).fill("no");
  await page.getByRole("button",{name:"Check my answer"}).click();
  await expect(page.getByRole("alert").filter({hasText:"Your learning level is unchanged"})).toBeVisible();
  await expect(page.getByRole("textbox",{name:"Your answer"})).toHaveValue("no");
  await page.getByRole("button",{name:"Check my answer"}).click();
  await expect(page.getByRole("status")).toContainText("Correct");
  await page.reload();
  await expect(page.getByRole("status")).toContainText("Correct");
  await page.getByRole("button",{name:"Open source in full notes"}).click();
  await expect(page.getByText("Page 3 of 3",{exact:true})).toBeVisible();
  await expect(page.getByRole("progressbar",{name:"Reading progress"})).toHaveAttribute("value","0");
  await expect(page.getByRole("link",{name:"Ask AI about this page"})).toHaveAttribute("href",new RegExp(pages[2].id));
});

test("one Finish topic click retries a transient failure and opens the next topic", async ({page}) => {
  await installWorkspaceMocks(page);
  const deadline = new Date(Date.now() + 900_000).toISOString();
  const nextTopic = "changes_in_matter";
  let finishAttempts = 0;
  await page.route(`${WORKSPACE_TEST_BACKEND}/notes/**`, route => {
    const topic = new URL(route.request().url()).searchParams.get("topic_id");
    return route.fulfill({headers,json:{
      ...lesson, topic_id:topic, active_unit_id:topic,
      topic_title:topic === nextTopic ? "Changes in matter" : lesson.topic_title,
      pages:[pages[0]], study_session:{ends_at:deadline,remaining_seconds:900},
    }});
  });
  await page.route(`${WORKSPACE_TEST_BACKEND}/planning/route/heartbeat/**`, route => {
    if (route.request().method() === "OPTIONS") return route.fulfill({headers});
    const position = route.request().postDataJSON().last_position;
    expect(position.finish_notes).toBe(true);
    expect(position.notes_completed_page_ids).toEqual([pages[0].id]);
    if (position.notes_topic !== nextTopic && ++finishAttempts === 1) {
      return route.fulfill({headers,status:503,json:{detail:"Temporarily unavailable"}});
    }
    const json = position.notes_topic === nextTopic
      ? {saved:true,notes_outcome:"time_up"}
      : {saved:true,notes_outcome:"continue",next_notes:{chapter_slug:lesson.chapter.slug,topic_id:nextTopic}};
    return route.fulfill({headers,json});
  });
  await page.goto(`${url}&planned=1&startSession=1`);
  await expect(page.getByRole("timer")).toContainText("remaining");
  await page.getByRole("button",{name:"Finish topic"}).click();
  await expect(page.getByRole("heading",{name:"Changes in matter",exact:true})).toBeVisible();
  expect(finishAttempts).toBe(2);
  await expect(page.getByRole("timer")).toContainText("remaining");
  await page.getByRole("button",{name:"Finish topic"}).click();
  await expect(page.getByRole("status")).toContainText("Study time is up");
  await expect(page).toHaveURL(new RegExp(nextTopic));
});

test("dynamic NCERT notes complete actual pages and return from a page-scoped tutor",async({page},testInfo)=>{
  await installWorkspaceMocks(page);
  let state = structuredClone(lesson);
  let writes = 0;
  let assessments = 0;
  let navigationId = "";
  await page.route(`${WORKSPACE_TEST_BACKEND}/notes/**`,route=>{
    if (route.request().method()==="GET") {
      const query = new URL(route.request().url()).searchParams;
      expect(query.get("class_level")).toBe("Class 8"); expect(query.get("subject")).toBe("Science");
    }
    return route.fulfill({headers,json:state});
  });
  await page.route(`${WORKSPACE_TEST_BACKEND}/planning/route/**`,route=>{
    if (route.request().method()==="OPTIONS") return route.fulfill({headers});
    const position = route.request().postDataJSON()?.last_position;
    if (position) {
      expect(position.notes_version).toBe(lesson.content_version);
      expect(position.notes_total_pages).toBe(3);
      expect(typeof position.notes_navigation_id).toBe("string");
      if (navigationId) expect(position.notes_navigation_id).toBe(navigationId);
      navigationId = position.notes_navigation_id;
      expect(Number.isInteger(position.notes_navigation_seq)).toBe(true);
      expect(position.notes_page_id).toBe(pages[position.notes_page].id);
      state = {...state,saved_page:position.notes_page,saved_page_id:position.notes_page_id,completed_page_ids:position.notes_completed_page_ids};
      writes++;
    }
    return route.fulfill({headers,json:{saved:true}});
  });
  await page.route(`${WORKSPACE_TEST_BACKEND}/coach/study-lab/complete-unit/**`,route=>{assessments++;return route.fulfill({headers,json:{}});});
  await page.goto(url);
  await expect(page.getByText("Page 1 of 3",{exact:true})).toBeVisible();
  await expect(page.getByRole("progressbar",{name:"Reading progress"})).toHaveAttribute("value","0");
  await expect(page.getByRole("progressbar",{name:"Reading progress"})).toHaveAttribute("max","3");
  expect(writes).toBe(0);
  const interrupt = page.getByRole("complementary",{name:"Predict the molecule"});
  await interrupt.getByText("Show a hint",{exact:true}).click();
  await interrupt.getByText("Reveal the explanation",{exact:true}).click();
  await expect(interrupt.locator("sub").first()).toBeVisible();
  await page.getByRole("button",{name:"Next",exact:true}).click();
  await expect(page.getByText("Page 2 of 3",{exact:true})).toBeVisible();
  await expect.poll(()=>state.completed_page_ids).toEqual([pages[0].id]);
  await expect(page.getByText("NCERT",{exact:true}).first()).toBeVisible();
  await page.getByText("See the full reasoning",{exact:true}).click();
  await expect(page.getByText("The molecules remain H2O before and after melting; their arrangement and freedom of movement change.",{exact:false})).toBeVisible();
  await page.getByText("Source material awaiting review",{exact:true}).click();
  await expect(page.getByText(lesson.review_required![0].reason,{exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Mark page read",exact:true}).click();
  await expect.poll(()=>state.completed_page_ids?.length).toBe(2);
  await page.getByRole("button",{name:"Next",exact:true}).click();
  await page.getByRole("button",{name:"Mark page read",exact:true}).click();
  await expect(page.getByText("3 of 3 pages read",{exact:true})).toBeVisible();
  await expect.poll(()=>state.completed_page_ids?.length).toBe(3);
  expect(assessments).toBe(0);
  await page.reload();
  await expect(page.getByText("Page 3 of 3",{exact:true})).toBeVisible();
  await expect(page.getByText("3 of 3 pages read",{exact:true})).toBeVisible();
  await page.screenshot({path:testInfo.outputPath("dynamic-completed-notes.png")});
  let learning: Record<string,unknown> = {};
  await page.route(`${WORKSPACE_TEST_BACKEND}/coach/chat/stream`,route=>{
    if (route.request().method()==="OPTIONS") return route.fulfill({headers});
    learning=route.request().postDataJSON().learning_context;
    return route.fulfill({headers,contentType:"text/event-stream",body:`data: ${JSON.stringify({type:"turn_event",event:"answer.completed",answer:"Cutting changes size while the substance remains H2O.",blocks:[]})}\n\ndata: [DONE]\n\n`});
  });
  await page.getByRole("link",{name:"Ask AI about this page"}).click();
  await page.getByRole("textbox",{name:"Message your AI tutor"}).fill("Explain this application.");
  await page.getByRole("button",{name:"Send message"}).click();
  await expect.poll(()=>learning.notes_page_id).toBe(pages[2].id);
  expect(learning.notes_page_number).toBe(3);
  expect(learning.notes_source_fingerprint).toBe(lesson.source_fingerprint);
  expect(learning.selected_subject).toBe("Science"); expect(learning.class_level).toBe("Class 8");
  expect(learning.notes_subtopic_ids).toEqual(pages[2].source_section_ids);
  await page.getByRole("link",{name:"Return to notes page"}).click();
  await expect(page.getByText("Page 3 of 3",{exact:true})).toBeVisible();
  expect(new URL(page.url()).searchParams.get("pageId")).toBe(pages[2].id);
  expect(new URL(page.url()).searchParams.get("notesVersion")).toBe(lesson.content_version);
});

test("regeneration rebases stale page IDs and completion against the new content",async({page})=>{
  await installWorkspaceMocks(page);
  const updated: ChapterNotes = {...lesson,content_version:"adaptive_notes_v2_water_changed",progress_rebased:true,
    pages:[{...pages[0],id:"new-observation"},pages[1],{...pages[2],id:"new-practice"},{...pages[2],id:"new-revision",page_number:4,title:"A final comparison"}],
    saved_page:1,saved_page_id:pages[1].id,completed_page_ids:[]};
  await page.route(`${WORKSPACE_TEST_BACKEND}/notes/**`,route=>route.fulfill({headers,json:updated}));
  await page.goto(`${url}&page=2&pageId=${pages[2].id}&notesVersion=${lesson.content_version}`);
  await expect(page.getByText("Page 2 of 4",{exact:true})).toBeVisible();
  await expect(page.getByText("0 of 4 pages read",{exact:true})).toBeVisible();
  await expect(page.getByRole("status").filter({hasText:"These notes have been updated"})).toBeVisible();
  await expect(page.locator("article h2")).toHaveText(pages[1].title);
});

test("missing or conflicting sources receive an explicit review state rather than filler notes",async({page})=>{
  await installWorkspaceMocks(page);
  let reviewed = false;
  await page.route(`${WORKSPACE_TEST_BACKEND}/notes/**`,route=>route.fulfill({headers,json:reviewed ? lesson : {
    ...lesson,resolution:"review_required",pages:[],review_required:[{reason:"The source sections disagree on the conditions for this statement."}],
  }}));
  await page.goto(url);
  await expect(page.getByRole("region",{name:"Source review needed"})).toBeVisible();
  await expect(page.getByText("The source sections disagree on the conditions for this statement.",{exact:true})).toBeVisible();
  await expect(page.getByRole("navigation",{name:"Reading pages"})).toHaveCount(0);
  await expect(page.locator("article")).toHaveCount(0);
  reviewed = true;
  await page.getByRole("button",{name:"Retry loading notes"}).click();
  await expect(page.getByText("Page 1 of 3",{exact:true})).toBeVisible();
});

test("notes can contain more than ten pages and save their last actual page",async({page})=>{
  await installWorkspaceMocks(page);
  const longer: ChapterNotes = {...lesson,pages:Array.from({length:12},(_,i)=>({...pages[i%pages.length],id:`extended-${i}`,page_number:i+1})),saved_page:11,saved_page_id:"extended-11"};
  await page.route(`${WORKSPACE_TEST_BACKEND}/notes/**`,route=>route.fulfill({headers,json:longer}));
  let saved: Record<string,unknown> = {};
  await page.route(`${WORKSPACE_TEST_BACKEND}/planning/route/**`,route=>{
    if (route.request().method()==="OPTIONS") return route.fulfill({headers});
    saved=route.request().postDataJSON().last_position;
    return route.fulfill({headers,json:{saved:true}});
  });
  await page.goto(url);
  await expect(page.getByText("Page 12 of 12",{exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:"Next",exact:true})).toBeDisabled();
  await page.getByRole("button",{name:"Mark page read",exact:true}).click();
  await expect.poll(()=>saved.notes_total_pages).toBe(12);
  expect(saved.notes_page).toBe(11);expect(saved.notes_page_id).toBe("extended-11");
  expect(saved.notes_completed_page_ids).toEqual(["extended-11"]);
});

test("advanced worked previews reveal complete solutions and Markdown keeps scientific notation",async({page})=>{
  await installWorkspaceMocks(page);
  const calculation = {...lesson,pages:[{...pages[0],text:"A source-backed worked example",
    recap:{heading:"Before the exam",points:["Keep the volume units consistent before dividing."]},
    blocks:[{kind:"worked_example",source_type:"NCERT",derivation:"reviewed_worked_practice",
      presentation:"source_preview",text:"Given m = 60 g and V = 20 cm^3, find density.",
      expanded_text:"Given m = 60 g and V = 20 cm^3, find density. Use density = mass / volume. Substitute: 60 / 20 = 3 g cm^(-3). Water is H2O; the amount formula is $n = m/M$."},
  ]}],saved_page_id:pages[0].id};
  await page.route(`${WORKSPACE_TEST_BACKEND}/notes/**`,route=>route.fulfill({headers,json:calculation}));
  await page.goto(url);
  await expect(page.getByText("Practice based on NCERT",{exact:true})).toBeVisible();
  await expect(page.getByRole("region",{name:"Before the exam"})).toContainText("Keep the volume units consistent before dividing.");
  await expect(page.getByText(/Substitute: 60 \/ 20/)).not.toBeVisible();
  await page.getByText("Reveal full worked solution",{exact:true}).click();
  await expect(page.getByText(/Substitute: 60 \/ 20/)).toBeVisible();
  await expect(page.getByText(/Water is H₂O/)).toBeVisible();
  await expect(page.locator(".katex").first()).toBeVisible();
});

test("Ask AI verifies a selected formula and restores its page and expanded solution", async ({page}) => {
  await installWorkspaceMocks(page);
  const blockId = "verified-formula";
  const state: ChapterNotes = {...lesson, pages: [{...pages[0], blocks: [{
    id: blockId, kind: "worked_example", source_type: "NCERT", derivation: "reviewed_teacher_explanation",
    presentation: "source_preview", text: "Balance the reduction half-reaction.",
    expanded_text: "Cu²⁺ + 2e⁻ → Cu", worked_steps: ["Identify Cu²⁺.", String.raw`\[\mathrm{Cu}^{2+}+2e^-\rightarrow\mathrm{Cu}\]`],
  }]}]};
  await page.route(`${WORKSPACE_TEST_BACKEND}/notes/**`, route => route.fulfill({headers,json:state}));
  let context: Record<string,unknown> = {};
  await page.route(`${WORKSPACE_TEST_BACKEND}/coach/chat/stream`, route => {
    if (route.request().method() === "OPTIONS") return route.fulfill({headers});
    context = route.request().postDataJSON().learning_context;
    return route.fulfill({headers,contentType:"text/event-stream",body:"data: [DONE]\n\n"});
  });
  await page.goto(url);
  const student = page.locator("article");
  await student.getByText("Reveal full worked solution",{exact:true}).click();
  await expect(student.locator(".katex").first()).toBeVisible();
  const ask = student.getByRole("link",{name:"Ask AI about try this example 1"});
  await ask.click();
  await page.getByRole("textbox",{name:"Message your AI tutor"}).fill("Why are two electrons needed?");
  await page.getByRole("button",{name:"Send message"}).click();
  await expect.poll(() => context.notes_block_id).toBe(blockId);
  await page.getByRole("link",{name:"Return to notes page"}).click();
  await expect(page.getByText("Page 1 of 1",{exact:true})).toBeVisible();
  await expect(page.locator("article details").first()).toHaveAttribute("open", "");
});

test("a saved route in another class and subject opens its current notes directly",async({page})=>{
  await installWorkspaceMocks(page);
  const universal = JSON.parse(JSON.stringify(planned.route)
    .replaceAll("ncert_class_11_chemistry_chapter_01","published_class_8_science_matter")
    .replaceAll("some_basic_concepts_of_chemistry",lesson.chapter.slug)
    .replaceAll("chem11_u01_lu01_chemistry_and_its_importance",lesson.topic_id!)
    .replaceAll("Class 11","Class 8").replaceAll("Chemistry","Science")
    .replaceAll("Some Basic Concepts of Science",lesson.chapter.name)) as typeof planned.route;
  await page.route(`${WORKSPACE_TEST_BACKEND}/catalog`,route=>route.fulfill({headers,json:{source:"published",subjects:[{subject:"Science",class_level:"Class 8",chapters:[{slug:lesson.chapter.slug,name:lesson.chapter.name,chapter_number:1,topics:[{id:lesson.topic_id,label:lesson.topic_title}]}]}]}}));
  await page.route(`${WORKSPACE_TEST_BACKEND}/planning/route/**`,route=>route.fulfill({headers,json:universal}));
  await page.route(`${WORKSPACE_TEST_BACKEND}/notes/**`,route=>route.fulfill({headers,json:lesson}));
  await page.goto("/dashboard/planning/active");
  await expect(page.getByRole("button",{name:"Start today’s route",exact:true})).toBeVisible({timeout:30000});
  await page.getByRole("button",{name:"Start today’s route",exact:true}).click();
  await expect(page.getByText("Page 1 of 3",{exact:true})).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(`/dashboard/study/notes/${lesson.chapter.slug}`);
  expect(new URL(page.url()).searchParams.get("topic")).toBe(lesson.topic_id);
  expect(new URL(page.url()).searchParams.get("classLevel")).toBe("Class 8");
  expect(universal.user_id).toBe(WORKSPACE_TEST_USER_ID);
});


test("the default daily lesson keeps whole pages, saves progress and returns from exact Ask AI context", async ({page}) => {
  await installWorkspaceMocks(page);
  const beginnerVersion = "adaptive_notes_v2_daily_beginner";
  const blockId = "formula-water";
  const first = {...pages[0], objective:"Explain what changes and what stays the same when water freezes."};
  const second: NotePage = {...pages[1], id:"water-daily-two", source_section_ids:["physical_states"], blocks:[{
    id:blockId, kind:"worked_example", text:"Use the molecular formula to check the identity of water.",
    source_type:"NCERT", presentation:"source_preview", expanded_text:"Water remains H₂O.",
    worked_steps:["Check the formula on each side.", String.raw`\[\mathrm{H_2O}(l)\rightarrow\mathrm{H_2O}(s)\]`],
  }], recap:{heading:"What to remember", points:["Water remains H₂O."]}};
  let saved = first.id;
  let completed: string[] = [];
  let exactReference = false;
  await page.route(`${WORKSPACE_TEST_BACKEND}/notes/**`, route => {
    if (route.request().method() === "OPTIONS") return route.fulfill({headers});
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      if (body.kind === "position") {
        saved = body.page_id;
        completed = body.completed_page_ids;
      }
      return route.fulfill({headers,json:{saved:true}});
    }
    const query = new URL(route.request().url()).searchParams;
    if (query.get("reference_only") === "true") {
      expect(query.get("content_version")).toBe(beginnerVersion);
      exactReference = true;
      return route.fulfill({headers,json:{...lesson,pages:[first,second],content_version:beginnerVersion,proficiency:"new_to_it"}});
    }
    return route.fulfill({headers,json:{...lesson,daily:{
      id:"c".repeat(64), study_date:"2026-12-10", budget_minutes:10, tasks:[{
        skill_id:"physical_states", title:"Physical states", mode:"new_to_it", teaching_mode:"new_to_it", approach:"foundation",
        pages:[first,second], content_version:beginnerVersion, saved_page_id:saved, completed_page_ids:completed,
        blocks:first.blocks, page_id:first.id, read:false, check:null, feedback:null,
      }],
    }}});
  });
  let context: Record<string,unknown> = {};
  await page.route(`${WORKSPACE_TEST_BACKEND}/coach/chat/stream`, route => {
    if (route.request().method() === "OPTIONS") return route.fulfill({headers});
    context = route.request().postDataJSON().learning_context;
    return route.fulfill({headers,contentType:"text/event-stream",body:"data: [DONE]\n\n"});
  });

  await page.goto(url);
  const today = page.getByRole("region", {name:"Today’s notes"});
  await expect(today.getByText("Learning for the First Time",{exact:true})).toBeVisible();
  await expect(today.getByText(first.objective)).toBeVisible();
  await expect(today.getByText("Page 1 of 2",{exact:true})).toBeVisible();
  await today.getByRole("button",{name:"Next",exact:true}).click();
  await expect.poll(() => saved).toBe(second.id);
  expect(completed).toEqual([first.id]);
  await page.reload();
  await expect(today.getByText("Page 2 of 2",{exact:true})).toBeVisible();
  await expect(today.getByRole("progressbar")).toHaveAttribute("value","1");
  await today.getByText("Reveal full worked solution",{exact:true}).click();
  await expect(today.locator(".katex").first()).toBeVisible();
  await today.getByRole("link",{name:"Ask AI about try this example 1"}).click();
  await expect.poll(() => exactReference).toBe(true);
  await page.getByRole("textbox",{name:"Message your AI tutor"}).fill("Why does the formula stay the same?");
  await page.getByRole("button",{name:"Send message"}).click();
  await expect.poll(() => context.notes_block_id).toBe(blockId);
  expect(context.notes_proficiency).toBe("new_to_it");
  expect(context.notes_subtopic_ids).toEqual(["physical_states"]);
  await page.getByRole("link",{name:"Return to notes page"}).click();
  await expect(today.getByText("Page 2 of 2",{exact:true})).toBeVisible();
  await expect(today.locator(".katex").first()).toBeVisible();
});
