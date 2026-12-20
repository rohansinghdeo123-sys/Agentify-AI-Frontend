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

type Frame = [time: number, phase: string];
type Probe = { frames: Frame[]; phase: string };
declare global {
  interface Window { atlasProbe: Probe }
}

function summarize(frames: Frame[]) {
  const samples = new Map<string, number[]>();
  for (let i = 1; i < frames.length; i++) {
    const [time, phase] = frames[i];
    const durations = samples.get(phase) ?? [];
    durations.push(time - frames[i - 1][0]);
    samples.set(phase, durations);
  }
  return Object.fromEntries(Array.from(samples, ([phase, durations]) => {
    durations.sort((a, b) => a - b);
    const rank = (q: number) => Math.round(durations[Math.ceil(durations.length * q) - 1] * 10) / 10;
    return [phase, {
      frames: durations.length,
      fps: Math.round(1000 * durations.length / durations.reduce((sum, n) => sum + n, 0)),
      medianMs: rank(.5), p95Ms: rank(.95), worstMs: rank(1),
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
      const clear = gl.clear;
      let last: CSSNumberish | null = null;
      // Count actual WebGL frame submissions, not callbacks or multiple passes.
      gl.clear = function (mask) {
        const canvas = this.canvas;
        if (canvas instanceof HTMLCanvasElement && canvas.dataset.atlasSky === "live" && mask & this.COLOR_BUFFER_BIT) {
          const stamp = document.timeline.currentTime;
          if (stamp !== last) {
            last = stamp;
            probe.frames.push([performance.now(), canvas.parentElement?.dataset.atlasCinematic ?? probe.phase]);
          }
        }
        clear.call(this, mask);
      };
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
    // Fixed windows include slow frames. Disable input automation during sampling.
    await page.waitForTimeout(2400);
    await scene.getByRole("button", { name: "Preview Study Lab" }).evaluate(button => {
      window.atlasProbe.phase = "zoom";
      (button as HTMLButtonElement).click();
    });
    await expect(scene.locator("#workspace-preview")).toBeVisible();
    await page.waitForTimeout(1000);
    await page.evaluate(() => { window.atlasProbe.phase = "focused"; });
    await page.waitForTimeout(1800);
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
    for (const phase of ["rise", "opening", "world", "markers", "map", "zoom", "focused"]) {
      expect(phases[phase]?.frames, phase).toBeGreaterThan(0);
    }
  });
}
