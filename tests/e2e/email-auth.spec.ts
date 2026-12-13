import { expect, test, type Page } from "@playwright/test";
import { installWorkspaceMocks, WORKSPACE_TEST_BACKEND, WORKSPACE_TEST_USER_ID } from "./helpers/mockWorkspace";

const email = "student@example.test";
const name = "Ananya Sharma";
const password = "Study-test-582!";
const headers = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "Authorization, Content-Type",
};

async function mockEmailAccount(page: Page, existing = false) {
  await installWorkspaceMocks(page);
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase("firebaseLocalStorageDb");
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Could not clear the pre-seeded sign-in session"));
  }));
  let verified = existing;
  let displayName = existing ? name : "";
  const mail: string[] = [];
  const profileRequests: boolean[] = [];
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const idToken = () => `${encode({ alg: "RS256", typ: "JWT" })}.${encode({
    iss: "https://securetoken.google.com/agentifyai-test",
    aud: "agentifyai-test",
    auth_time: now,
    user_id: WORKSPACE_TEST_USER_ID,
    sub: WORKSPACE_TEST_USER_ID,
    iat: now,
    exp: now + 3600,
    email,
    email_verified: verified,
    name: displayName,
    firebase: { sign_in_provider: "password", identities: { email: [email] } },
  })}.synthetic-test-signature`;
  const credential = () => ({
    localId: WORKSPACE_TEST_USER_ID, email, displayName,
    idToken: idToken(), refreshToken: "synthetic-password-refresh", expiresIn: "3600", registered: true,
  });

  await page.route("https://identitytoolkit.googleapis.com/**", (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ headers });
    const operation = new URL(request.url()).pathname.split(":").at(-1);
    const payload = request.postDataJSON();
    if (operation === "signUp" || operation === "signInWithPassword") {
      expect(payload).toMatchObject({ email, password });
      return route.fulfill({ headers, json: credential() });
    }
    if (operation === "lookup") {
      return route.fulfill({ headers, json: { users: [{
        localId: WORKSPACE_TEST_USER_ID,
        email,
        emailVerified: verified,
        displayName,
        providerUserInfo: [{ providerId: "password", email, federatedId: email }],
      }] } });
    }
    if (operation === "update") {
      displayName = payload.displayName;
      return route.fulfill({ headers, json: credential() });
    }
    if (operation === "sendOobCode") {
      mail.push(payload.requestType);
      if (payload.requestType === "PASSWORD_RESET") expect(payload.email).toBe(email);
      return route.fulfill({ headers, json: { email } });
    }
    return route.fallback();
  });
  await page.route("https://securetoken.googleapis.com/**", (route) => route.fulfill({
    headers,
    json: {
      expires_in: "3600", token_type: "Bearer", refresh_token: "synthetic-password-refresh",
      access_token: idToken(), id_token: idToken(), user_id: WORKSPACE_TEST_USER_ID, project_id: "agentifyai-test",
    },
  }));
  await page.route(`${WORKSPACE_TEST_BACKEND}/profile/me`, (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ headers });
    const claims = JSON.parse(Buffer.from(route.request().headers().authorization.split(".")[1], "base64url").toString());
    profileRequests.push(claims.email_verified);
    expect(claims.email_verified).toBe(true);
    return route.fulfill({ headers, json: {
      user_id: WORKSPACE_TEST_USER_ID,
      email,
      display_name: displayName,
      class_level: existing ? "Class 11" : "",
      onboarding_completed: existing,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    } });
  });
  return { verify: () => { verified = true; }, mail, profileRequests };
}

const nativeWebGL = process.env.PLAYWRIGHT_WEBGL_HARDWARE === "1";
test.use({ launchOptions: { args: nativeWebGL ? [] : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });
if (process.env.PLAYWRIGHT_RECORD_ATLAS === "1") test.use({ video: "on" });

test("a new email account verifies before onboarding and retains the student's full name", async ({ page, isMobile }) => {
  const account = await mockEmailAccount(page);
  await page.goto("/login");
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  const signup = page.getByRole("region", { name: "Create account", exact: true });
  await signup.getByLabel("Full name").fill(name);
  await signup.getByLabel("Email address").fill(email);
  await signup.getByLabel("Password", { exact: true }).fill(password);
  await signup.getByRole("button", { name: "Create account", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Verify your email", exact: true })).toBeVisible();
  await expect.poll(() => account.mail).toEqual(["VERIFY_EMAIL"]);
  await expect(page.getByRole("status")).toContainText("Verification email sent.");
  const check = page.getByRole("button", { name: "I’ve verified my email" });
  await check.click();
  await expect(page.getByText(/Your email is still unverified/)).toBeVisible();
  expect(account.profileRequests).toEqual([]);

  await page.goto("/dashboard/planning");
  await expect(page).toHaveURL(/\/login$/);
  await expect(check).toBeVisible();
  await page.getByRole("button", { name: "Resend verification email" }).click();
  await expect.poll(() => account.mail).toEqual(["VERIFY_EMAIL", "VERIFY_EMAIL"]);
  account.verify();
  if (isMobile) await page.reload();
  else await check.click();
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.getByRole("checkbox", { name: /I agree to AgentifyAI/ }).check();
  await page.getByRole("checkbox", { name: /I consent to collection/ }).check();
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Your name" })).toHaveValue(name);
  expect(account.profileRequests.length).toBeGreaterThan(0);
});

test("a returning email user can request a reset and sign in", async ({ page, isMobile }) => {
  const account = await mockEmailAccount(page, true);
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
      value(this: HTMLCanvasElement, kind: string, options?: unknown) {
        if (kind.startsWith("webgl")) return null;
        return Reflect.apply(getContext, this, [kind, options]);
      },
    });
  });
  if (isMobile) await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/login");
  await page.getByRole("button", { name: "Sign in with email" }).click();
  const emailInput = page.getByLabel("Email address");
  await emailInput.fill(email);
  await page.getByRole("button", { name: "Forgot your password?" }).click();
  await expect(emailInput).toHaveValue(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByRole("status")).toContainText("If this email is registered");
  expect(account.mail).toEqual(["PASSWORD_RESET"]);
  await page.getByRole("button", { name: "Back to email sign-in" }).click();
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("region", { name: "Sign in with email", exact: true })
    .getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect.poll(() => account.profileRequests.length).toBeGreaterThan(0);
  await expect(page.locator('[aria-labelledby="learning-journey-title"]')).toHaveAttribute("data-atlas", "fallback");
  await expect(page.locator("[data-book-handoff]")).toHaveCount(0);
});

test.describe("login book handoff", () => {
  function emailSubmit(page: Page) {
    return page.getByRole("region", { name: "Sign in with email", exact: true })
      .getByRole("button", { name: "Sign in", exact: true });
  }

  async function enterEmailCredentials(page: Page) {
    await page.getByRole("button", { name: "Sign in with email" }).click();
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
  }

  test("the cloud bridge appears on Login while the dashboard and artwork are delayed", async ({ page }) => {
    await mockEmailAccount(page, true);
    await page.route("**/atlas/arrival-cloudscape.webp", (route) => route.abort());
    let allowDashboard!: () => void;
    const dashboardGate = new Promise<void>((resolve) => { allowDashboard = resolve; });
    await page.route((url) => url.pathname === "/dashboard" && url.searchParams.has("_rsc"), async (route) => {
      await dashboardGate;
      await route.continue();
    });
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await enterEmailCredentials(page);

    const bridge = page.locator('body > [data-atlas-arrival]');
    const skip = bridge.getByRole("button", { name: "Skip intro" });
    try {
      await emailSubmit(page).click();
      await expect(bridge).toHaveAttribute("data-atlas-arrival", "clouds");
      await expect(bridge.locator('[data-atlas-cloudscape="arrival"]')).toBeVisible();
      await expect(skip).toBeVisible();
      await expect(page).toHaveURL(/\/login$/);
      await expect(bridge.locator("canvas")).toHaveCount(0);
      await expect(page.locator("[data-login-book-stage]")).toHaveAttribute("inert", "");
      await skip.click();
      await expect(bridge).toHaveCount(0);
    } finally {
      allowDashboard();
    }

    await expect(page).toHaveURL(/\/dashboard$/);
    const atlas = page.locator('[aria-labelledby="learning-journey-title"]');
    await expect(atlas.getByRole("button", { name: "Preview Planning" })).toBeVisible();
    await expect(bridge).toHaveCount(0);
  });

  for (const theme of ["light", "dark"] as const) {
    test("email sign-in reveals one continuous Atlas scene in " + theme, async ({ page, isMobile }, testInfo) => {
      test.setTimeout(150_000);
      const account = await mockEmailAccount(page, true);
      const errors: string[] = [];
      const retiredScenery: string[] = [];
      page.on("request", (request) => {
        const path = new URL(request.url()).pathname;
        if (/\/atlas\/(?:cloud-(?:crown|ridge|veil)|arrival-ridges)\.webp$/.test(path)) retiredScenery.push(path);
      });
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error" && /THREE\.|WebGL/.test(message.text())) errors.push(message.text());
      });
      await page.evaluate((value) => localStorage.setItem("agentify-theme", value), theme);

      await page.addInitScript(() => {
        const bridgePhases = new Set<string>();
        const atlasPhases = new Set<string>();
        const markerPhases = new Set<string>();
        const frameGaps: number[] = [];
        const framePixels: number[] = [];
        let sceneCanvas: HTMLCanvasElement | null = null;
        let startedSampling = false;
        let lastFrame = 0;

        function sampleFrame(time: number) {
          if (!document.querySelector("[data-atlas-cinematic]")) return;
          if (lastFrame) frameGaps.push(time - lastFrame);
          if (sceneCanvas) framePixels.push(sceneCanvas.width * sceneCanvas.height);
          lastFrame = time;
          requestAnimationFrame(sampleFrame);
        }

        const observer = new MutationObserver((changes) => {
          const root = document.documentElement;
          const bridge = document.querySelector<HTMLElement>("body > [data-atlas-arrival]");
          const phase = document.querySelector<HTMLElement>("[data-atlas-cinematic]")?.dataset.atlasCinematic;
          const canvases = document.querySelectorAll<HTMLCanvasElement>('[aria-labelledby="learning-journey-title"] canvas');
          if (bridge?.dataset.atlasArrival) bridgePhases.add(bridge.dataset.atlasArrival);
          if (phase) {
            atlasPhases.add(phase);
            if (!startedSampling) {
              startedSampling = true;
              requestAnimationFrame(sampleFrame);
            }
          }
          if (canvases.length > 0) {
            sceneCanvas ??= canvases[0];
            if (canvases.length !== 1 || canvases[0] !== sceneCanvas) root.dataset.testAtlasCanvasReplaced = "true";
          }
          for (const change of changes) {
            if (change.attributeName !== "data-intro-stage" || !(change.target instanceof HTMLElement)) continue;
            const { mode, introStage } = change.target.dataset;
            if (mode && introStage && introStage !== "waiting") markerPhases.add(mode + ":" + introStage);
          }
          root.dataset.testBookBridge = [...bridgePhases].join(",");
          root.dataset.testBookStages = [...atlasPhases].join(",");
          root.dataset.testBookMarkers = [...markerPhases].join(",");
          if (!phase && frameGaps.length) {
            root.dataset.testBookFrameGaps = JSON.stringify(frameGaps);
            root.dataset.testAtlasFramePixels = JSON.stringify(framePixels);
          }
        });
        observer.observe(document, {
          subtree: true, childList: true, attributes: true,
          attributeFilter: ["data-atlas-arrival", "data-atlas-cinematic", "data-intro-stage"],
        });
      });

      await page.goto("/login", { waitUntil: "domcontentloaded" });
      const root = page.locator("html");
      await expect(root).toHaveAttribute("data-theme", theme);
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      const book = page.locator("[data-login-atlas-book]:visible");
      const form = page.locator('[data-auth-mode="signin"]:visible');
      await expect(book).toBeVisible();
      await expect(book).toHaveCSS("pointer-events", "none");
      await expect(book).toHaveCSS("background-image", /^url\(/);
      await expect(form).toBeVisible();
      const bookRect = (await book.boundingBox())!;
      const formRect = (await form.boundingBox())!;
      expect(bookRect.height).toBeGreaterThan(bookRect.width);
      if (isMobile) {
        expect(bookRect.y - formRect.y - formRect.height).toBeGreaterThan(12);
        expect(bookRect.x + bookRect.width / 2).toBeCloseTo(formRect.x + formRect.width / 2, 0);
        expect(formRect.width).toBeGreaterThan((page.viewportSize()?.width ?? 0) * .8);
      } else {
        expect(bookRect.x - formRect.x - formRect.width).toBeGreaterThan(20);
        expect(bookRect.y + bookRect.height / 2).toBeCloseTo(formRect.y + formRect.height / 2, 0);
        expect(bookRect.width).toBeGreaterThan(240);
      }
      await page.getByRole("button", { name: "Sign in with email" }).click({ trial: true });
      await page.screenshot({ path: testInfo.outputPath("entry-book-" + theme + ".png"), fullPage: true, animations: "disabled" });

      await enterEmailCredentials(page);
      await emailSubmit(page).click();

      await expect(page).toHaveURL(/\/dashboard$/);
      await expect.poll(() => account.profileRequests.length).toBeGreaterThan(0);
      const atlas = page.locator('[aria-labelledby="learning-journey-title"]');
      const canvas = atlas.locator("canvas");
      await expect(atlas).toHaveAttribute("data-atlas", "ready", { timeout: 45_000 });
      await expect(canvas).toBeVisible();
      await expect(canvas).toHaveAttribute("data-atlas-sky", "live");
      expect(await canvas.evaluate((element) =>
        (element as HTMLCanvasElement).getContext("webgl2")?.getContextAttributes()?.alpha)).toBe(true);
      await expect(root).toHaveAttribute("data-theme", theme);
      await expect(root).toHaveAttribute("data-test-book-bridge", "clouds,clearing");
      await expect(page.locator("[data-atlas-arrival]")).toHaveCount(0);
      await expect(root).not.toHaveAttribute("data-test-atlas-canvas-replaced", "true");
      if (isMobile) {
        const viewport = page.viewportSize()!;
        await page.setViewportSize({ width: viewport.width, height: viewport.height - 36 });
      }
      await expect(atlas.getByRole("button", { name: "Replay intro" })).toBeVisible({ timeout: 65_000 });
      await expect(root).toHaveAttribute("data-test-book-stages", "rise,settle,opening,world,markers");
      await expect(root).toHaveAttribute("data-test-book-markers",
        "planning:traveling,planning:landed,study:traveling,study:landed,revision:traveling,revision:landed,exam:traveling,exam:landed");
      await expect(canvas).toHaveCount(1);
      await expect(root).not.toHaveAttribute("data-test-atlas-canvas-replaced", "true");
      await expect(atlas.getByRole("list", { name: "Explore the learning path" }).getByRole("button")).toHaveCount(4);
      const photograph = atlas.locator('[data-atlas-cloudscape="world"]');
      await expect(photograph).toBeVisible();
      expect(await photograph.evaluate((element) => getComputedStyle(element, "::before").backgroundImage))
        .toContain("/atlas/arrival-cloudscape.webp");
      await page.screenshot({ path: testInfo.outputPath("atlas-" + theme + ".png"), animations: "disabled" });
      expect(errors).toEqual([]);
      expect(retiredScenery).toEqual([]);

      const timing = await canvas.evaluate((element) => {
        const gl = (element as HTMLCanvasElement).getContext("webgl2");
        const debug = gl?.getExtension("WEBGL_debug_renderer_info");
        const renderer = debug ? gl?.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl?.getParameter(gl.RENDERER);
        const gaps = JSON.parse(document.documentElement.dataset.testBookFrameGaps ?? "[]") as number[];
        const framePixels = JSON.parse(document.documentElement.dataset.testAtlasFramePixels ?? "[]") as number[];
        gaps.sort((left, right) => left - right);
        return {
          renderer,
          samples: gaps.length,
          medianFrameMs: gaps[Math.floor(gaps.length * .5)],
          p95FrameMs: gaps[Math.floor(gaps.length * .95)],
          longFrames: gaps.filter((gap) => gap > 50).length,
          minBufferPixels: Math.min(...framePixels),
          maxBufferPixels: Math.max(...framePixels),
          settledBufferPixels: (element as HTMLCanvasElement).width * (element as HTMLCanvasElement).height,
        };
      });
      await testInfo.attach("cinematic-frame-timing", { body: JSON.stringify(timing, null, 2), contentType: "application/json" });
    });
  }
});
