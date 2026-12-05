import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { installWorkspaceMocks, WORKSPACE_TEST_BACKEND } from "./helpers/mockWorkspace";
import planned from "./fixtures/planned-learning.json";

test("the active roadmap expands one accessible topic at a time on narrow screens", async ({ page, isMobile }) => {
  await page.setViewportSize({ width: isMobile ? 320 : 820, height: 900 });
  await installWorkspaceMocks(page, isMobile ? "dark" : "light");
  await page.route(`${WORKSPACE_TEST_BACKEND}/planning/route/**`, (route) => route.fulfill({
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "Authorization, Content-Type",
    },
    json: planned.route,
  }));
  await page.goto("/dashboard/planning/active");
  const chapters = page.getByRole("navigation", { name: "Planned chapters" });
  await expect(chapters.getByRole("button", { pressed: true })).toContainText("Some Basic Concepts of Chemistry");
  const roadmap = page.getByRole("region", { name: "Learn the chapter in the right order" });
  const coverage = roadmap.getByText("NCERT coverage", { exact: true });
  await expect(roadmap.getByRole("button", { name: /^Chemistry and the Nature of Matter/ })).toBeVisible();
  await expect(coverage).toHaveCount(0);

  const first = roadmap.getByRole("button", { name: /^Chemistry and the Nature of Matter/ });
  const second = roadmap.getByRole("button", { name: /^Measurement and Reliable Chemical Data/ });
  await first.focus();
  await page.keyboard.press("Enter");
  await expect(first).toHaveAttribute("aria-expanded", "true");
  await expect(coverage).toHaveCount(1);
  await expect(coverage).toBeVisible();
  await second.focus();
  await page.keyboard.press("Space");
  await expect(first).toHaveAttribute("aria-expanded", "false");
  await expect(second).toHaveAttribute("aria-expanded", "true");
  await expect(coverage).toHaveCount(1);
  expect(await roadmap.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});

test("a temporary catalog failure keeps reviewed chapters selectable and can recover", async ({ page }) => {
  await installWorkspaceMocks(page);
  let unavailable = true;
  await page.route(`${WORKSPACE_TEST_BACKEND}/catalog`, route => {
    if (!unavailable || route.request().method() === "OPTIONS") return route.fallback();
    return route.fulfill({status: 503, json: {detail: "Temporarily unavailable"},
      headers: {"access-control-allow-origin": "*"}});
  });
  await page.goto("/dashboard/planning");
  await expect(page.getByRole("status").filter({hasText:"live syllabus is unavailable"})).toBeVisible();
  await page.getByRole("combobox", {name: /^Class\b/}).selectOption({label: "Class 11"});
  await page.getByRole("combobox", {name: /^Subject\b/}).selectOption({label: "Chemistry"});
  const chapter = page.getByRole("checkbox", {name: /Some Basic Concepts of Chemistry/});
  await expect(chapter).toBeEnabled();
  await chapter.focus();
  await page.keyboard.press("Space");
  await expect(chapter).toBeChecked();
  unavailable = false;
  await page.getByRole("button", {name: "Try again"}).click();
  await expect(page.getByText("The live syllabus is unavailable.", {exact:false})).toHaveCount(0);
  await expect(chapter).toBeChecked();
});

for (const theme of ["light", "dark"] as const) {
  test(`planning selection and recoverable errors remain clear in ${theme}`, async ({ page }, testInfo) => {
    await installWorkspaceMocks(page, theme);
    await page.route(`${WORKSPACE_TEST_BACKEND}/planning/route/start/**`, (route) => route.abort("failed"));
    await page.goto("/dashboard/planning");
    await expect(page.getByText("Choose up to six chapters.", { exact: false })).toBeVisible();
    const chapter = page.getByRole("checkbox", { name: /Some Basic Concepts of Chemistry/ });
    await chapter.focus();
    await page.keyboard.press("Space");
    await expect(chapter).toBeChecked();
    await page.getByRole("combobox", { name: "How well do you know Some Basic Concepts of Chemistry?" }).selectOption("new_to_it");
    await page.getByRole("button", { name: "15 min", exact: true }).click();
    await expect(page.getByRole("button", { name: "15 min", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Build My Roadmap" }).click();
    await expect(page.getByRole("form").getByRole("alert")).toContainText("Your selections are saved");
    await expect(chapter).toBeChecked();
    await expect(page.getByRole("button", { name: "Build My Roadmap" })).toBeEnabled();
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(results.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: testInfo.outputPath(`planning-${theme}.png`) });
  });
}

test("a lost roadmap response opens the matching saved route without submitting twice", async ({ page }) => {
  await installWorkspaceMocks(page);
  let writes = 0;
  const headers = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "Authorization, Content-Type",
  };
  await page.route(`${WORKSPACE_TEST_BACKEND}/planning/route/current/**`, (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    return writes ? route.fulfill({ headers, json: planned.route }) : route.fulfill({ status: 404, headers });
  });
  await page.route(`${WORKSPACE_TEST_BACKEND}/planning/route/start/**`, (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({
      status: 204, headers: { ...headers, "access-control-allow-methods": "POST" },
    });
    expect(route.request().postDataJSON()).toMatchObject({
      study_time_today: "60",
      chapters: [{ chapter_ref: "some_basic_concepts_of_chemistry", chapter_proficiency: "new_to_it" }],
    });
    writes += 1;
    return route.abort("failed");
  });
  await page.goto("/dashboard/planning");
  await page.getByText("Some Basic Concepts of Chemistry", { exact: true }).click();
  await expect(page.getByRole("checkbox", { name: /Some Basic Concepts of Chemistry/ })).toBeChecked();
  await page.getByRole("combobox", { name: /How well do you know Some Basic Concepts of Chemistry/ }).selectOption("new_to_it");
  await page.getByRole("button", { name: "1 hour", exact: true }).click();
  await page.getByRole("button", { name: "Build My Roadmap" }).click();
  await expect(page).toHaveURL(/\/planning\/active$/);
  await expect(page.getByRole("navigation", { name: "Planned chapters" })).toContainText("Some Basic Concepts of Chemistry");
  expect(writes).toBe(1);
});
