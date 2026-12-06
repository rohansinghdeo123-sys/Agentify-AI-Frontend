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
  else await page.route("**/atlas/entry-book-journey-*.webp", (route) => route.abort());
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
  test("a slow HD download still shows the cloud-first book entrance", async ({ page }) => {
    await mockEmailAccount(page, true);
    await page.route(/\/atlas\/entry-book-journey-(wide|portrait)-/, (route) => route.abort());
    await page.goto("/login");
    await page.getByRole("button", { name: "Sign in with email" }).click();
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("region", { name: "Sign in with email", exact: true })
      .getByRole("button", { name: "Sign in", exact: true }).click();

    await expect(page).toHaveURL(/\/dashboard$/);
    const atlas = page.locator('[aria-labelledby="learning-journey-title"]');
    await expect(atlas.locator('[data-book-playback="compact"]')).toBeAttached();
    await atlas.getByRole("button", { name: "Skip intro" }).click();
    await expect(atlas.locator("[data-atlas-arrival]")).toHaveCount(0);
    await expect(atlas.getByRole("button", { name: "Preview Planning" })).toBeVisible();
  });

  test("clouds cover the Atlas before the same book rises, settles, and opens", async ({ page, isMobile }, testInfo) => {
    test.setTimeout(120_000);
    await mockEmailAccount(page, true);
    const theme = isMobile ? "dark" : "light";
    await page.addInitScript((value) => {
      localStorage.setItem("agentify-theme", value);
      const seen = new Map<string, string>();
      let arrived: number | undefined;
      let original: HTMLElement | undefined;
      const remember = (element: HTMLElement) => {
        const phase = element.dataset.bookHandoff;
        if (!phase) return;
        original ??= element;
        if (element !== original) document.documentElement.dataset.testBookReplaced = "true";
        if (phase === "open" && arrived !== undefined && !seen.has(phase)) {
          document.documentElement.dataset.testOpenDuration = String(Math.round(performance.now() - arrived));
        }
        if (element.dataset.bookPlayback) document.documentElement.dataset.testPlayback = element.dataset.bookPlayback;
        if (!seen.has(phase)) seen.set(phase, location.pathname);
      };
      const observer = new MutationObserver((records) => {
        for (const record of records) {
          if (record.type === "attributes" && record.target instanceof HTMLElement) {
            const layer = record.target;
            if (layer.dataset.atlasArrival === "clouds" && arrived === undefined) {
              arrived = performance.now();
              seen.set("clouds", location.pathname);
              const { left, top, width, height } = layer.getBoundingClientRect();
              const atlas = layer.parentElement?.getBoundingClientRect();
              document.documentElement.dataset.testCloudCoverage = String(Boolean(atlas &&
                left === atlas.left && top === atlas.top && width === atlas.width && height === atlas.height));
            }
            remember(layer);
          }
          for (const node of record.addedNodes) {
            if (!(node instanceof HTMLElement)) continue;
            if (node instanceof HTMLCanvasElement && node.closest("[data-atlas]") && original?.isConnected) {
              const animation = original.firstElementChild?.getAnimations()[0];
              document.documentElement.dataset.testCanvasOpened = animation?.playState;
            }
            remember(node);
            const book = node.querySelector<HTMLElement>("[data-book-handoff]");
            if (book) remember(book);
          }
        }
        if (seen.size) document.documentElement.dataset.testBookStages = [...seen.entries()]
          .map(([phase, path]) => `${phase}:${path}`).join(",");
      });
      observer.observe(document, { childList: true, subtree: true, attributeFilter: ["data-book-handoff", "data-book-playback", "data-atlas-arrival"] });
    }, theme);
    const sprite = page.waitForResponse((response) => /\/atlas\/entry-book-journey-(wide|portrait)-/.test(response.url())
      && response.url().endsWith(`-${theme}.webp`) && response.ok());
    await page.goto("/login");
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const book = page.locator("[data-login-atlas-book]:visible");
    await expect(book).toBeVisible();
    await expect(book).toHaveCSS("pointer-events", "none");
    await expect(book).toHaveCSS("background-image", new RegExp(`entry-book-cover-${theme}\\.webp`));
    const bookRect = (await book.boundingBox())!;
    const form = page.locator('[data-auth-mode="signin"]:visible');
    const formRect = (await form.boundingBox())!;
    // On phones the visible portion also needs to include the cover's emblem.
    expect(formRect.y - bookRect.y).toBeGreaterThan(bookRect.height * (isMobile ? .65 : 0));
    expect(bookRect.y + bookRect.height).toBeGreaterThan(formRect.y + (isMobile ? 70 : 125));
    expect(bookRect.x).toBeGreaterThan(formRect.x);
    expect(bookRect.x).toBeLessThan(formRect.x + formRect.width);
    expect(bookRect.x + bookRect.width - formRect.x - formRect.width).toBeGreaterThan(isMobile ? 34 : 95);
    if (!isMobile) expect(bookRect.x - formRect.x).toBeGreaterThan(200);
    expect(await form.evaluate((element) => {
      const { left, top, width } = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(left + width / 2, top + 40));
    })).toBe(true);
    expect(bookRect.height).toBeGreaterThan(bookRect.width);
    await (await sprite).finished();
    await page.screenshot({ path: testInfo.outputPath(`entry-book-${theme}.png`), fullPage: true, animations: "disabled" });

    if (isMobile) {
      // Even with a cold dashboard, the book waits for the Atlas to arrive under clouds.
      await page.route((url) => url.pathname === "/dashboard" && url.searchParams.has("_rsc"), async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        await route.continue();
      });
    }
    await page.getByRole("button", { name: "Sign in with email" }).click();
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("region", { name: "Sign in with email", exact: true })
      .getByRole("button", { name: "Sign in", exact: true }).click();

    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.locator("html")).toHaveAttribute("data-test-book-stages",
      "covered:/login,clouds:/dashboard,rising:/dashboard,settled:/dashboard,opening:/dashboard,open:/dashboard");
    await expect(page.locator("html")).toHaveAttribute("data-test-cloud-coverage", "true");
    const atlas = page.locator('[aria-labelledby="learning-journey-title"]');
    await expect(atlas).toHaveAttribute("data-atlas", "ready", { timeout: 45_000 });
    await expect(page.locator("html")).toHaveAttribute("data-test-canvas-opened", "finished");
    await expect(atlas.getByRole("button", { name: "Skip intro" })).toBeVisible();
    if (nativeWebGL) {
      await expect(page.locator("html")).toHaveAttribute("data-test-playback", "composited");
      if (isMobile) {
        const viewport = page.viewportSize()!;
        await page.setViewportSize({ width: viewport.width, height: viewport.height - 48 });
      }
    }
    await expect(page.locator("[data-book-handoff]")).toHaveCount(0);
    await expect(page.locator("html")).not.toHaveAttribute("data-test-book-replaced", "true");
    if (nativeWebGL) {
      expect(Number(await page.locator("html").getAttribute("data-test-open-duration"))).toBeGreaterThanOrEqual(2350);
    }
    await atlas.getByRole("button", { name: "Skip intro" }).click();
    await expect(atlas.getByRole("button", { name: "Replay intro" })).toBeVisible();
    await expect(page.locator("[data-book-handoff]")).toHaveCount(0);
  });
});
