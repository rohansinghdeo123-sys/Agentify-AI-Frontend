import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { createHash } from "node:crypto";
import { expectDistinctJourneyMarkers } from "./helpers/journeyMarkers";
import { installWorkspaceMocks, WORKSPACE_TEST_USER_ID } from "./helpers/mockWorkspace";

const hardware = process.env.PLAYWRIGHT_WEBGL_HARDWARE === "1";

test.use({
  launchOptions: { args: hardware ? [] : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
  trace: { mode: "retain-on-failure", screenshots: false, snapshots: true },
});

test("the 3D journey plays after sign-in and preserves navigation", async ({ page, isMobile }, testInfo) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  const fallbackRequests: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (/^\/(?:atlas-overview|learning-journey).*\.webp$/.test(path)) fallbackRequests.push(path);
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && /THREE\.|WebGL/.test(message.text())) errors.push(message.text());
  });
  await installWorkspaceMocks(page, "dark", { state: "ready" });
  // Simulate signing in again in a tab that has seen the intro and saved a workspace return.
  await page.evaluate((userId) => {
    sessionStorage.setItem(`agentify-atlas-intro:${userId}`, "1");
    sessionStorage.setItem(`agentify-atlas-return:${userId}`, JSON.stringify({ mode: "exam" }));
  }, WORKSPACE_TEST_USER_ID);
  await page.addInitScript(() => {
    const phases = new Set<string>();
    const stops = new Set<string>();
    function checkFlight() {
      const marker = document.querySelector<HTMLElement>('[data-intro-stage="traveling"]');
      if (!marker) return;
      const a = marker.getBoundingClientRect();
      for (const landed of document.querySelectorAll<HTMLElement>('[data-intro-stage="landed"]')) {
        const b = landed.getBoundingClientRect();
        if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) {
          document.documentElement.dataset.testAtlasOverlap = marker.dataset.mode + "/" + landed.dataset.mode;
        }
      }
      requestAnimationFrame(checkFlight);
    }
    const witness = new MutationObserver((changes) => {
      if (document.querySelector('[data-intro="true"]')) document.documentElement.dataset.testAtlasIntro = "observed";
      const phase = document.querySelector('[aria-labelledby="learning-journey-title"]')?.getAttribute("data-atlas");
      if (phase && !phases.has(phase)) {
        phases.add(phase);
        document.documentElement.dataset.testAtlasPhases = [...phases].join(",");
      }
      for (const change of changes) {
        if (change.attributeName !== "data-intro-stage" || !(change.target instanceof HTMLElement)) continue;
        const { mode, introStage } = change.target.dataset;
        if (introStage === "traveling") requestAnimationFrame(checkFlight);
        if (mode && introStage && introStage !== "waiting") stops.add(`${mode}:${introStage}`);
      }
      if (stops.size) document.documentElement.dataset.testAtlasStops = [...stops].join(",");
    });
    witness.observe(document, { attributes: true, attributeFilter: ["data-atlas", "data-intro", "data-intro-stage"], childList: true, subtree: true });
  });
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(/\/dashboard$/);
  const scene = page.locator('section[aria-labelledby="learning-journey-title"]');
  const canvas = scene.locator("canvas");
  await expect(scene).toHaveAttribute("data-atlas", "ready", { timeout: 45_000 });
  const skip = scene.getByRole("button", { name: "Skip intro" });
  await expect(page.locator("html")).toHaveAttribute("data-test-atlas-phases", "loading,ready");
  await expect(page.locator("html")).toHaveAttribute("data-test-atlas-intro", "observed");
  expect(await page.evaluate((userId) => sessionStorage.getItem(`agentify-atlas-return:${userId}`), WORKSPACE_TEST_USER_ID)).toBeNull();
  const heading = scene.getByRole("heading", { name: "Your Learning Journey" });
  await expect(heading).toHaveCSS("text-align", "center");
  const insights = page.getByRole("navigation", { name: "Learning insights" });
  const headingBox = (await heading.boundingBox())!;
  const insightsBox = (await insights.boundingBox())!;
  expect(headingBox.x + headingBox.width / 2).toBeCloseTo(page.viewportSize()!.width / 2, 0);
  expect(headingBox.y).toBeGreaterThan(insightsBox.y + insightsBox.height);
  expect(headingBox.y).toBeLessThan(125);
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAttribute("data-atlas-sky", "live");
  const skyFrame = async () => {
    const { width, height } = page.viewportSize()!;
    const frame = await page.screenshot({
      clip: { x: Math.floor(width * .07), y: Math.floor(height * .26), width: 40, height: 60 },
      style: '[data-atlas-cloudscape="world"] { visibility: hidden; }',
    });
    return createHash("sha256").update(frame).digest("hex");
  };
  const replay = scene.getByRole("button", { name: "Replay intro" });
  // The CPU fallback can take longer to complete the same sequence.
  await expect(replay).toBeVisible({ timeout: 55_000 });
  expect(await page.locator("html").getAttribute("data-test-atlas-overlap")).toBeNull();
  await expect(page.locator("html")).toHaveAttribute("data-test-atlas-stops",
    "planning:traveling,planning:landed,study:traveling,study:landed,revision:traveling,revision:landed,exam:traveling,exam:landed");
  if (hardware) {
    const settledSky = await skyFrame();
    await expect.poll(skyFrame).not.toBe(settledSky);
  }
  await page.reload();
  await expect(replay).toBeVisible({ timeout: 45_000 });
  await expect(skip).toHaveCount(0);
  await expect(page.locator("html")).not.toHaveAttribute("data-test-atlas-intro", "observed");
  const markers = scene.getByRole("list", { name: "Explore the learning path" });
  const studio = markers.getByRole("button", { name: "Preview Study Lab" });
  const panel = scene.locator("#workspace-preview");
  await replay.click();
  await expect(skip).toBeVisible();
  await expect(studio.locator("..")).toHaveCSS("opacity", "0");
  await studio.press("Enter");
  await expect(panel.getByRole("heading", { name: "Study Lab", exact: true })).toBeFocused();
  await panel.getByRole("button", { name: "Back to Journey" }).click();
  await expect(studio).toBeFocused();
  await replay.click();
  await expect(skip).toBeVisible();
  await skip.click();
  await expect(replay).toBeVisible({ timeout: 15_000 });

  const destinations = [
    ["Planning", "Open Planning", "/dashboard/planning"],
    ["Study Lab", "Open Study Lab", "/dashboard/study"],
    ["Revision", "Start a review", "/dashboard/revision"],
    ["Exam", "Open Exam", "/dashboard/exam"],
  ] as const;
  await expectDistinctJourneyMarkers(markers);
  const planning = markers.getByRole("button", { name: "Preview Planning" });
  await expect(planning.locator("..")).toHaveAttribute("style", /--atlas-x: /);
  if (!isMobile) {
    await replay.hover();
    const hoverOpacity = await replay.evaluate((button) => {
      const swatch = document.createElement("canvas").getContext("2d")!;
      swatch.fillStyle = getComputedStyle(button).backgroundColor;
      swatch.fillRect(0, 0, 1, 1);
      return swatch.getImageData(0, 0, 1, 1).data[3] / 255;
    });
    expect(hoverOpacity).toBeGreaterThan(.95);
    const start = await planning.boundingBox();
    const view = await canvas.boundingBox();
    if (!start || !view) throw new Error("Missing 3D overview bounds");
    const dragOrigin = { x: view.x + view.width * .31, y: view.y + view.height * .58 };
    expect(await canvas.evaluate((element, { x, y }) => document.elementFromPoint(x, y) === element, dragOrigin)).toBe(true);
    await page.mouse.move(dragOrigin.x, dragOrigin.y);
    await page.mouse.down();
    await page.mouse.move(dragOrigin.x + view.width * .07, dragOrigin.y - view.height * .02, { steps: 5 });
    await page.mouse.up();
    await expect.poll(async () => (await planning.boundingBox())?.x).not.toBe(start.x);
    await scene.getByRole("button", { name: "Reset view" }).click();
    await expect.poll(async () => (await planning.boundingBox())?.x).toBeCloseTo(start.x, 0);
    const proposal = await planning.boundingBox();
    if (!proposal) throw new Error("Missing Planning label after reset");
    for (const offset of [.031, .055, .075]) {
      await page.mouse.move(proposal.x + proposal.width / 2, proposal.y - view.height * offset);
      if (await canvas.evaluate((element) => getComputedStyle(element).cursor) === "pointer") break;
    }
    await expect(canvas).toHaveCSS("cursor", "pointer");
    await page.mouse.down();
    await page.mouse.up();
    const panel = scene.locator("#workspace-preview");
    await expect(panel.getByRole("heading", { name: "Planning", exact: true })).toBeVisible();
    await panel.getByRole("button", { name: "Back to Journey" }).click();
    await scene.getByRole("button", { name: "Reset view" }).click();
  } else {
    const start = await planning.boundingBox();
    const view = await canvas.boundingBox();
    if (!start || !view) throw new Error("Missing 3D overview bounds");
    const touch = { x: view.x + view.width * .11, y: view.y + view.height * .4 };
    expect(await canvas.evaluate((element, { x, y }) => document.elementFromPoint(x, y) === element, touch)).toBe(true);
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [touch] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: touch.x + 45, y: touch.y - 10 }] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } finally {
      await cdp.detach();
    }
    await expect.poll(async () => (await planning.boundingBox())?.x).not.toBe(start.x);
    await scene.getByRole("button", { name: "Reset view" }).click();
    await expect.poll(async () => (await planning.boundingBox())?.x).toBeCloseTo(start.x, 0);
  }

  await page.screenshot({ path: testInfo.outputPath("atlas-dark.png") });
  await page.getByRole("button", { name: "Dark theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(canvas).toHaveCSS("opacity", "1");
  const analytics = insights.getByRole("link", { name: "Analytics" });
  await expect(analytics).toHaveAttribute("href", "/dashboard/analytics");
  await expect(analytics).toHaveCSS("color", "rgb(23, 32, 51)");
  await expect(insights.getByRole("link", { name: "Global Rankings" })).toHaveAttribute("href", "/dashboard/rankings");
  if (hardware) {
    const settledSky = await skyFrame();
    await expect.poll(skyFrame).not.toBe(settledSky);
  }
  await page.screenshot({ path: testInfo.outputPath("atlas-light.png") });

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(replay).toHaveCount(0);
  await expect.poll(async () => {
    const stillSky = await skyFrame();
    await page.waitForTimeout(300);
    return (await skyFrame()) === stillSky;
  }).toBe(true);
  if (isMobile) {
    const viewport = page.viewportSize()!;
    await page.setViewportSize({ width: 320, height: 620 });
    await expectDistinctJourneyMarkers(markers);
    await page.setViewportSize(viewport);
  }
  for (const [name, action, route] of destinations) {
    const marker = markers.getByRole("button", { name: `Preview ${name}` });
    await marker.click();
    await expect(panel.getByRole("heading", { name, exact: true })).toBeFocused();
    await expect(panel.getByRole("link", { name: action })).toHaveAttribute("href", route);
    await expect(marker).toHaveAttribute("aria-expanded", "true");
    await panel.getByRole("button", { name: "Back to Journey" }).click();
    await expect(marker).toBeFocused();
  }

  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(axe.violations.filter(({ impact }) => impact === "serious" || impact === "critical")).toEqual([]);
  await markers.getByRole("button", { name: "Preview Exam" }).click();
  await panel.getByRole("link", { name: "Open Exam" }).click();
  await expect(page).toHaveURL(/\/dashboard\/exam$/);
  await page.getByRole("link", { name: "Return to Workspace" }).click();
  await expect(scene).toHaveAttribute("data-atlas", "ready", { timeout: 45_000 });
  await expect(markers.getByRole("button", { name: "Preview Exam" })).toBeFocused();
  await expect(skip).toHaveCount(0);
  expect(fallbackRequests).toEqual([]);
  expect(errors).toEqual([]);

  const contextLoss = await canvas.evaluateHandle((element) =>
    (element as HTMLCanvasElement).getContext("webgl2")?.getExtension("WEBGL_lose_context") ?? null);
  try {
    await contextLoss.evaluate((extension) => extension?.loseContext());
    await expect(scene).toHaveAttribute("data-atlas", "fallback");
    await expect(scene.locator('[data-atlas-cloudscape="world"]')).toBeVisible();
    await expectDistinctJourneyMarkers(markers);
    await contextLoss.evaluate((extension) => extension?.restoreContext());
    await expect(scene).toHaveAttribute("data-atlas", "ready");
    await expect(canvas).toHaveAttribute("data-atlas-sky", "live");
  } finally {
    await contextLoss.dispose();
  }
});
