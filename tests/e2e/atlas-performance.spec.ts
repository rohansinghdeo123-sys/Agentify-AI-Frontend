import { expect, test } from "@playwright/test";
import { installWorkspaceMocks } from "./helpers/mockWorkspace";

// Run serially against the production build, without traces/video/screenshots.
// The flag selects the high-performance adapter in headless Chrome on hybrid
// laptops. The page cannot override the user's system/driver GPU selection.
test.skip(!process.env.ATLAS_PERF, "Opt in with ATLAS_PERF=1 on a hardware WebGL host");
test.use({
  trace: "off",
  launchOptions: { args: process.env.ATLAS_GPU === "high" ? ["--force-high-performance-gpu"] : [] },
});

// ATLAS_MIN_FPS=60 additionally gates each phase on mean rate, p95 and stalls.
const minimumFps = Number(process.env.ATLAS_MIN_FPS ?? 0);
type Frame = [time: number, phase: string, width: number, height: number];
type Probe = { frames: Frame[]; phase: string };
declare global {
  interface Window { atlasProbe: Probe }
}

function summarize(frames: Frame[]) {
  const samples = new Map<string, { gaps: number[]; minViewport: number[]; lastViewport: number[] }>();
  for (let i = 1; i < frames.length; i++) {
    const [time, phase, w, h] = frames[i];
    if (!samples.has(phase)) samples.set(phase, { gaps: [], minViewport: [w, h], lastViewport: [] });
    const sample = samples.get(phase)!;
    sample.gaps.push(time - frames[i - 1][0]);
    sample.lastViewport = [w, h];
    if (w * h < sample.minViewport[0] * sample.minViewport[1]) sample.minViewport = [w, h];
  }
  return Object.fromEntries(Array.from(samples, ([phase, { gaps: durations, minViewport, lastViewport }]) => {
    durations.sort((a, b) => a - b);
    const rank = (q: number) => Math.round(durations[Math.ceil(durations.length * q) - 1] * 10) / 10;
    return [phase, {
      frames: durations.length,
      fps: Math.round(100_000 * durations.length / durations.reduce((sum, n) => sum + n, 0)) / 100,
      medianMs: rank(.5), p95Ms: rank(.95), p99Ms: rank(.99), worstMs: rank(1),
      overBudget60Pct: Math.round(1000 * durations.filter(ms => ms > 1000 / 60).length / durations.length) / 10,
      longFrames: durations.filter(ms => ms > 50).length,
      minViewport, lastViewport,
    }];
  }));
}

for (const theme of ["light", "dark"] as const) {
  test(`Atlas frame pacing in ${theme}`, async ({ page, isMobile }, testInfo) => {
    test.setTimeout(120_000);
    if (!isMobile) await page.setViewportSize({ width: 1920, height: 1080 });
    await installWorkspaceMocks(page, theme, { state: "ready" });
    await page.addInitScript(() => {
      const probe: Probe = { frames: [], phase: "map" };
      window.atlasProbe = probe;
      const gl = WebGL2RenderingContext.prototype;
      // Track the actual drawing rectangle and draw framebuffer without any
      // synchronous GPU queries in the measured interval.
      const states = new WeakMap<WebGL2RenderingContext, { screen: boolean; w: number; h: number }>();
      function state(ctx: WebGL2RenderingContext) {
        let s = states.get(ctx);
        if (!s) {
          s = { screen: true, w: ctx.canvas.width, h: ctx.canvas.height };
          states.set(ctx, s);
        }
        return s;
      }
      const { bindFramebuffer, viewport, drawArrays, drawElements, drawArraysInstanced, drawElementsInstanced, blitFramebuffer } = gl;
      gl.bindFramebuffer = function (target, fb) {
        if (target !== this.READ_FRAMEBUFFER) state(this).screen = fb === null;
        bindFramebuffer.call(this, target, fb);
      };
      gl.viewport = function (x, y, w, h) {
        const s = state(this);
        s.w = w;
        s.h = h;
        viewport.call(this, x, y, w, h);
      };
      let last: CSSNumberish | null = null;
      // Only the first canvas draw per animation tick counts. GPU presentation
      // may still differ from browser submissions.
      function record(ctx: WebGL2RenderingContext) {
        const s = state(ctx);
        if (!s.screen || last === document.timeline.currentTime) return;
        const canvas = ctx.canvas;
        if (!(canvas instanceof HTMLCanvasElement) || canvas.dataset.atlasSky !== "live") return;
        last = document.timeline.currentTime;
        probe.frames.push([performance.now(), canvas.parentElement?.dataset.atlasCinematic ?? probe.phase, s.w, s.h]);
      }
      gl.drawArrays = function (...args) { record(this); drawArrays.apply(this, args); };
      gl.drawElements = function (...args) { record(this); drawElements.apply(this, args); };
      gl.drawArraysInstanced = function (...args) { record(this); drawArraysInstanced.apply(this, args); };
      gl.drawElementsInstanced = function (...args) { record(this); drawElementsInstanced.apply(this, args); };
      gl.blitFramebuffer = function (...args) { record(this); blitFramebuffer.apply(this, args); };
    });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", msg => {
      if (/GL_INVALID|WebGL: INVALID|Shader Error/.test(msg.text())) errors.push(msg.text());
    });
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    const scene = page.locator('section[aria-labelledby="learning-journey-title"]');
    await expect(scene).toHaveAttribute("data-atlas", "ready", { timeout: 60_000 });
    await expect(scene.getByRole("button", { name: "Replay intro" })).toBeVisible({ timeout: 40_000 });
    // Count slow frames against the flight until it actually lands. Under
    // system load a fixed timeout can expire before even one zoom draw.
    const waitForLanding = async (phase: string) => {
      await page.waitForTimeout(1000);
      await page.waitForFunction(expected => {
        const canvas = document.querySelector<HTMLCanvasElement>('canvas[data-atlas-sky="live"]');
        const last = window.atlasProbe.frames.at(-1);
        return canvas && last && last[1] === expected && last[2] === canvas.width && last[3] === canvas.height;
      }, phase);
    };
    // Fixed observation windows include slow frames.
    await page.waitForTimeout(2400);
    await scene.getByRole("button", { name: "Preview Study Lab" }).evaluate(button => {
      window.atlasProbe.phase = "zoom";
      (button as HTMLButtonElement).click();
    });
    await expect(scene.locator("#workspace-preview")).toBeVisible();
    await waitForLanding("zoom");
    await page.evaluate(() => { window.atlasProbe.phase = "focused"; });
    await page.waitForTimeout(1800);
    await scene.getByRole("button", { name: "Back to Journey" }).evaluate(button => {
      window.atlasProbe.phase = "return";
      (button as HTMLButtonElement).click();
    });
    await expect(scene.locator("#workspace-preview")).toBeHidden();
    await waitForLanding("return");
    await page.evaluate(() => { window.atlasProbe.phase = "restored"; });
    await page.waitForTimeout(1200);
    const { gpu, frames, resolution } = await scene.locator("canvas").evaluate((canvas: HTMLCanvasElement) => {
      const gl = canvas.getContext("webgl2")!;
      const debug = gl.getExtension("WEBGL_debug_renderer_info");
      return {
        gpu: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : "unknown",
        resolution: [canvas.width, canvas.height],
        frames: window.atlasProbe.frames,
      };
    });
    const phases = summarize(frames);
    const report = { theme, gpu, resolution, phases };
    console.log(JSON.stringify(report));
    await testInfo.attach("Atlas performance", { body: JSON.stringify(report, null, 2), contentType: "application/json" });
    expect(gpu).not.toMatch(/swiftshader|software rasterizer|llvmpipe/i);
    expect(errors).toEqual([]);
    for (const phase of ["clouds", "rise", "settle", "opening", "world", "markers", "map", "zoom", "focused", "return", "restored"]) {
      expect(phases[phase]?.frames, phase).toBeGreaterThan(0);
      if (["map", "focused", "restored"].includes(phase)) expect(phases[phase].lastViewport, phase).toEqual(resolution);
      if (minimumFps > 0) {
        expect.soft(phases[phase].fps, phase).toBeGreaterThanOrEqual(minimumFps);
        expect.soft(phases[phase].p95Ms, phase).toBeLessThanOrEqual(Math.round(10000 / minimumFps) / 10);
        expect.soft(phases[phase].longFrames, phase).toBe(0);
      }
    }
  });
}
