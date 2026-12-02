import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { installWorkspaceMocks, WORKSPACE_TEST_BACKEND, WORKSPACE_TEST_USER_ID } from "./helpers/mockWorkspace";

test.beforeAll(async ({ request }) => {
  // Compile the rich workspace once before timing client-side interactions.
  await request.get("/dashboard/study/session/compile-fixture?fresh=1", { timeout: 120_000 });
});

test("the conversation library recovers sync and keeps long titles and actions usable", async ({ page, isMobile }) => {
  await page.setViewportSize({ width: isMobile ? 320 : 900, height: 900 });
  await installWorkspaceMocks(page, isMobile ? "dark" : "light", { state: "ready" });
  const title = "The relationship between molecular mass and stoichiometric coefficients";
  let offline = true;
  await page.route(`${WORKSPACE_TEST_BACKEND}/coach/conversations/${WORKSPACE_TEST_USER_ID}`, (route) => route.fulfill({
    status: offline && route.request().method() !== "OPTIONS" ? 503 : 200,
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "Authorization, Content-Type",
    },
    json: offline ? { detail: "Temporary sync outage" } : { conversations: [{
      id: "long-title-history",
      title,
      updatedAt: "2026-09-08T09:00:00.000Z",
      messages: [{ role: "user", content: "What does a coefficient represent?", timestamp: "2026-09-08T09:00:00.000Z" }],
    }] },
  }));
  await page.goto("/dashboard/study/history");
  await expect(page.getByText(/Study history could not sync/)).toBeVisible();
  offline = false;
  await page.getByRole("button", { name: "Retry sync" }).click();

  const titleText = page.getByText(title, { exact: true });
  await expect(titleText).toBeVisible();
  await expect(titleText).toHaveCSS("white-space", "normal");
  await expect(page.getByText(/1 message ·/)).toBeVisible();
  const search = page.getByRole("searchbox", { name: "Search study conversations" });
  await search.focus();
  await expect(search).toHaveCSS("font-size", "16px");
  await search.fill("unmatched topic");
  await expect(page.getByRole("heading", { name: "No matching conversations" })).toBeVisible();
  await search.fill("stoichiometric");
  await expect(titleText).toBeVisible();

  const actions = page.getByRole("group", { name: `Manage ${title}` }).getByRole("button");
  const sizes = await actions.evaluateAll((buttons) => buttons.map(({ clientWidth, clientHeight }) => ({ clientWidth, clientHeight })));
  expect(sizes).toHaveLength(4);
  expect(sizes.every(({ clientWidth, clientHeight }) => clientWidth >= 44 && clientHeight >= 44)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});

test("the tutor formats a live answer and keeps the reader's scroll position", async ({ page }) => {
  await installWorkspaceMocks(page, "light", { state: "empty" });
  await page.addInitScript((backend) => {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      if (input !== `${backend}/coach/chat/stream`) return nativeFetch(input, init);
      const encoder = new TextEncoder();
      const body = new ReadableStream({
        start(controller) {
          const onDelta = (event: Event) => {
            const delta = (event as CustomEvent<string>).detail;
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "answer_delta", delta })}\n\n`));
          };
          window.addEventListener("test-study-delta", onDelta);
          init?.signal?.addEventListener("abort", () => {
            window.removeEventListener("test-study-delta", onDelta);
            controller.close();
          }, { once: true });
          document.documentElement.dataset.testStudyStream = "open";
        },
      });
      return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
    };
  }, WORKSPACE_TEST_BACKEND);
  await page.goto("/dashboard/study/session/stream-scroll-fixture?fresh=1");
  await page.getByRole("textbox", { name: "Message your AI tutor" }).fill("Explain measurement and units.");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-test-study-stream", "open");

  const sendDelta = (delta: string) => page.evaluate((detail) => {
    window.dispatchEvent(new CustomEvent("test-study-delta", { detail }));
  }, delta);
  const thread = page.getByRole("log");
  await sendDelta(`## Reading a measurement\n\n${"A measurement includes a number and a unit.\n\n".repeat(45)}`);
  await expect(thread.getByRole("heading", { name: "Reading a measurement" })).toBeAttached();
  await expect.poll(() => thread.evaluate((element) => (
    element.scrollHeight - element.clientHeight - element.scrollTop
  ))).toBeLessThanOrEqual(2);

  await thread.evaluate((element) => element.scrollTo({ top: 0, behavior: "instant" }));
  await sendDelta("The prefix kilo means one thousand.\n\n");
  await expect(thread.getByText("The prefix kilo means one thousand.")).toBeAttached();
  expect(await thread.evaluate((element) => element.scrollTop)).toBe(0);

  await page.getByRole("button", { name: "Stop response" }).click();
  await expect(page.getByRole("button", { name: "Send message" })).toBeVisible();
  await expect(thread.getByText("The prefix kilo means one thousand.")).toBeAttached();
});

for (const theme of ["light", "dark"] as const) {
  test(`Study history and tutor stay readable and recoverable in ${theme}`, async ({ page }, testInfo) => {
    await installWorkspaceMocks(page, theme, { state: "empty" });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    let historyOffline = true;
    await page.route(`${WORKSPACE_TEST_BACKEND}/coach/conversations/${WORKSPACE_TEST_USER_ID}`, (route) => route.fulfill({
      status: historyOffline ? 503 : 200,
      contentType: "application/json",
      body: JSON.stringify(historyOffline ? { detail: "Temporary sync outage" } : []),
    }));
    await page.goto("/dashboard/study");
    await expect(page.getByText("Your history could not sync")).toBeVisible();
    historyOffline = false;
    await page.getByRole("button", { name: "Retry sync" }).click();
    await expect(page.getByText("Your first conversation starts here")).toBeVisible();
    let audit = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(audit.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
    await page.getByRole("button", { name: /Ask AI directly/ }).click();
    const input = page.getByRole("textbox", { name: "Message your AI tutor" });
    // The first navigation compiles the rich tutor workspace in the dev server.
    await expect(input).toBeVisible({ timeout: 45_000 });
    expect(await input.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
    await page.getByRole("button", { name: "Open tutor tools" }).click();
    const guide = page.getByRole("button", { name: /Guide me step by step/ });
    await expect(guide).toBeVisible();
    const before = await guide.getAttribute("aria-pressed");
    await guide.click();
    await expect(guide).toHaveAttribute("aria-pressed", before === "true" ? "false" : "true");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Open tutor tools" })).toBeFocused();
    await page.route(`${WORKSPACE_TEST_BACKEND}/coach/chat/stream`, (route) => route.fulfill({
      contentType: "text/event-stream",
      body: `data: ${JSON.stringify({ type: "turn_event", event: "answer.completed", answer: "The mole connects particles to a measurable amount.\n\n```text\nn = mass / molar_mass\n```\n\n| Quantity | Unit |\n| --- | --- |\n| Amount of substance | mol |", blocks: [] })}\n\ndata: [DONE]\n\n`,
    }));
    await input.fill("Explain the mole concept with units.");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByText("The mole connects particles to a measurable amount.")).toBeVisible();
    await expect(page.getByRole("table")).toBeVisible();
    await input.fill("How do I apply this formula?");
    expect(await input.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
    audit = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(audit.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(`study-${theme}.png`) });
  });
}
