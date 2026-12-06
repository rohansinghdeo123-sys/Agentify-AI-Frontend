import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { installWorkspaceMocks, WORKSPACE_TEST_BACKEND, WORKSPACE_TEST_USER_ID } from "./helpers/mockWorkspace";

const wcagTags = ["wcag2a", "wcag2aa", "wcag21aa"];
test.use({ launchOptions: { args: ["--disable-webgl"] } });

test("the day and night toggle slides, persists, and supports reduced motion", async ({ page, isMobile }, testInfo) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 660 });
  await page.goto("/login");
  const toggle = page.getByRole("button", { name: "Dark theme" });
  const thumb = toggle.locator("[data-theme-thumb]");
  await expect(toggle.getByText("Day mode", { exact: true })).toBeVisible();
  await expect(toggle).toHaveCSS("background-image", "none");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  const dayX = (await thumb.boundingBox())!.x;
  expect((await toggle.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await toggle.screenshot({ path: testInfo.outputPath("day-toggle.png") });

  await toggle.press("Space");
  await expect(toggle).toBeFocused();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(toggle.getByText("Night mode", { exact: true })).toBeVisible();
  await expect.poll(async () => (await thumb.boundingBox())!.x).toBeGreaterThan(dayX + 30);
  await toggle.screenshot({ path: testInfo.outputPath("night-toggle.png"), animations: "disabled" });

  await page.reload();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(thumb).toHaveCSS("transition-duration", "0s, 0s");
  await toggle.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(toggle.getByText("Day mode", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});

test("the closed upright book overlaps the Login card in a tall desktop-mode viewport", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 980, height: 1900 });
  await page.goto("/login");
  const title = (await page.getByRole("heading", { level: 1 }).boundingBox())!;
  const book = page.locator("[data-login-atlas-book]");
  const bookBox = (await book.boundingBox())!;
  const form = (await page.locator('[data-auth-mode="signin"]').boundingBox())!;
  expect(title.y).toBeLessThan(190);
  expect(bookBox.height).toBeGreaterThan(bookBox.width);
  expect(bookBox.y).toBeLessThan(form.y);
  expect(bookBox.y + bookBox.height).toBeGreaterThan(form.y + form.height);
  expect(bookBox.x - form.x).toBeGreaterThan(180);
  expect(bookBox.x).toBeLessThan(form.x + form.width);
  expect(bookBox.x + bookBox.width).toBeGreaterThan(form.x + form.width);
  await page.screenshot({ path: testInfo.outputPath("login-desktop-mode.png"), animations: "disabled" });
});

test("login OTP slots and resend clock stay in sync with the phone flow", async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 660 });
  await page.addInitScript(() => {
    Object.assign(window, {
      grecaptcha: { render: () => 0, getResponse: () => "test-captcha", reset: () => undefined },
    });
  });
  const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
  await page.route("https://identitytoolkit.googleapis.com/**", (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ headers });
    const endpoint = new URL(request.url()).pathname;
    if (endpoint.endsWith("/recaptchaParams")) return route.fulfill({ headers, json: { recaptchaSiteKey: "test-key" } });
    if (endpoint.endsWith("/recaptchaConfig")) return route.fulfill({ headers, json: {} });
    if (endpoint.endsWith("/projects")) return route.fulfill({ headers, json: { authorizedDomains: ["127.0.0.1"] } });
    if (endpoint.endsWith(":sendVerificationCode")) {
      expect(request.postDataJSON()).toMatchObject({ phoneNumber: "+916000000001" });
      return route.fulfill({ headers, json: { sessionInfo: "test-session" } });
    }
    if (endpoint.endsWith(":signInWithPhoneNumber")) {
      expect(request.postDataJSON()).toMatchObject({ code: "123456", sessionInfo: "test-session" });
      return route.fulfill({ headers, status: 400, json: { error: { message: "INVALID_CODE" } } });
    }
    return route.abort();
  });
  await page.goto("/login");
  await page.getByRole("button", { name: "Continue with phone" }).click();
  await page.getByRole("textbox", { name: "Mobile number" }).fill("+916000000001");
  await page.getByRole("button", { name: "Send code" }).click();

  const slots = page.getByRole("group", { name: "6-digit verification code" }).getByRole("textbox");
  await expect(slots).toHaveCount(6);
  await expect(slots.first()).toBeFocused();
  const first = (await slots.nth(0).boundingBox())!;
  const third = (await slots.nth(2).boundingBox())!;
  const fourth = (await slots.nth(3).boundingBox())!;
  expect(fourth.x - third.x).toBeGreaterThan(third.x - first.x - third.width);

  const resend = page.getByRole("button", { name: /Resend in \d+s/ });
  await expect(resend).toBeDisabled();
  const arc = resend.locator("circle[stroke-dasharray]");
  const initialArc = await arc.getAttribute("stroke-dasharray");
  await expect(arc).not.toHaveAttribute("stroke-dasharray", initialArc!);
  await slots.first().evaluate((input) => {
    const clipboard = new DataTransfer();
    clipboard.setData("text", "123456");
    input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true, cancelable: true }));
  });
  await expect(page.getByText("That code didn't match. Check the SMS and try again.")).toBeVisible();
  await expect(slots.first()).toHaveValue("1");
  await expect(slots.last()).toHaveValue("6");
  await page.getByRole("button", { name: "Change number" }).click();
  await expect(page.getByRole("textbox", { name: "Mobile number" })).toBeFocused();
});

for (const theme of ["light", "dark"] as const) {
  test(`Login brand and feature previews work in ${theme}`, async ({ page, isMobile }, testInfo) => {
    await page.addInitScript((value) => localStorage.setItem("agentify-theme", value), theme);
    if (isMobile) await page.setViewportSize({ width: 320, height: 660 });
    await page.goto("/login");
    const brand = page.getByRole("link", { name: "AgentifyAI home" });
    const letters = brand.locator('[style*="--letter-order"]');
    await expect(letters).toHaveCount(10);
    expect((await letters.allTextContents()).join("")).toBe("AgentifyAI");
    await expect(letters.first()).toHaveCSS("animation-delay", "0.045s");
    await expect(letters.last()).toHaveCSS("animation-delay", "0.54s");
    await expect(letters.last()).toHaveCSS("opacity", "1");

    const emblem = brand.locator('[data-state="thinking"]');
    const emblemWrap = emblem.locator("..");
    await expect(emblemWrap).toHaveCSS("animation-delay", "0.69s");
    await expect(emblem.locator(".chat-logo-sweep")).toHaveCSS("animation-iteration-count", "1");
    const beam = page.getByText("Built for focused students", { exact: true }).locator("svg");
    await expect(beam).toHaveCSS("animation-delay", "1.04s");
    await expect(page.getByRole("button", { name: "Continue with Google" })).toBeEnabled();

    const tiles = page.getByRole("region", { name: "How AgentifyAI helps you study" });
    const personal = tiles.getByRole("button", { name: /^Personal agent/ });
    const mission = tiles.getByRole("button", { name: /^Autonomous Mission/ });
    const grounded = tiles.getByRole("button", { name: /^Course-grounded/ });
    const preview = tiles.locator("#login-feature-preview");
    await expect(tiles.getByRole("listitem").first()).toHaveCSS("animation-delay", "0.91s");
    await expect(tiles.getByRole("listitem").last()).toHaveCSS("animation-delay", "1.07s");
    await personal.focus();
    await expect(personal).toHaveCSS("outline-style", "solid");
    await personal.press("Enter");
    await expect(personal).toBeFocused();
    await expect(personal).toHaveAttribute("aria-expanded", "true");
    await expect(preview).toContainText("Think of a mole like a dozen.");
    if (isMobile) await mission.tap();
    else await mission.click();
    await expect(personal).toHaveAttribute("aria-expanded", "false");
    await expect(preview).toContainText("With 30 minutes for Chemistry");

    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(letters.first()).toHaveCSS("animation-name", "none");
    await expect(emblemWrap).toHaveCSS("animation-name", "none");
    await expect(beam).toHaveCSS("animation-name", "none");
    await expect(tiles.getByRole("listitem").last()).toHaveCSS("animation-name", "none");
    await grounded.press("Space");
    await expect(mission).toHaveAttribute("aria-expanded", "false");
    await expect(preview).toContainText("1.00 mol.");
    await page.screenshot({ path: testInfo.outputPath(`login-feature-${theme}.png`), fullPage: true });
    await grounded.press("Space");
    await expect(grounded).toHaveAttribute("aria-expanded", "false");
    await expect(preview).toBeEmpty();
  });

  test(`Sign-in options and email account creation fit in ${theme}`, async ({ page, isMobile }, testInfo) => {
    await page.addInitScript((value) => localStorage.setItem("agentify-theme", value), theme);
    if (isMobile) await page.setViewportSize({ width: 320, height: 660 });
    await page.goto("/login");
    const signIn = page.getByRole("region", { name: "Sign in", exact: true });
    const startX = (await signIn.boundingBox())!.x;
    const phoneBox = (await signIn.getByRole("button", { name: "Continue with phone" }).boundingBox())!;
    expect(phoneBox.height).toBeGreaterThanOrEqual(44);
    if (isMobile) {
      expect(phoneBox.y + phoneBox.height).toBeLessThanOrEqual(page.viewportSize()!.height);
      expect((await page.getByText("Personal agent", { exact: true }).boundingBox())!.y).toBeGreaterThan(phoneBox.y);
    }
    await expect(page.getByText("Welcome back.", { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`split-signin-${theme}.png`), fullPage: true, animations: "disabled" });
    const switchMode = signIn.getByRole("button", { name: "Create account", exact: true });
    await switchMode.focus();
    await page.keyboard.press("Enter");

    const create = page.getByRole("region", { name: "Create account", exact: true });
    await expect(create.getByRole("textbox", { name: "Full name" })).toBeFocused();
    await expect(create.getByRole("textbox", { name: "Email address" })).toBeEditable();
    const password = create.getByLabel("Password", { exact: true });
    await expect(password).toHaveAttribute("autocomplete", "new-password");
    await expect(password).toHaveAttribute("type", "password");
    await password.fill("synthetic-password");
    await create.getByRole("button", { name: "Show password" }).press("Space");
    await expect(password).toHaveAttribute("type", "text");
    await create.getByRole("button", { name: "Hide password" }).press("Enter");
    await expect(password).toHaveAttribute("type", "password");
    await expect(password).toHaveValue("synthetic-password");
    await password.clear();
    if (isMobile) {
      expect((await create.boundingBox())!.x).toBeCloseTo(startX, 0);
    } else {
      await expect.poll(async () => (await create.boundingBox())!.x).toBeGreaterThan(startX + 250);
    }
    await expect(page.getByText("Start your learning journey.", { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`split-signup-${theme}.png`), fullPage: true, animations: "disabled" });
    const violations = (await new AxeBuilder({ page }).withTags(wcagTags).analyze()).violations;
    expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await create.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(signIn).toHaveCSS("transition-duration", "0s");
    await expect(signIn.getByRole("button", { name: "Create account", exact: true })).toBeFocused();
    await expect(signIn.getByRole("button", { name: "Continue with Google" })).toBeEnabled();
    await expect(signIn.getByRole("button", { name: "Continue with phone" })).toBeEnabled();
    await signIn.getByRole("button", { name: "Sign in with email" }).click();
    await expect(page.getByRole("textbox", { name: "Email address" })).toBeFocused();
    await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute("autocomplete", "current-password");
  });

  test(`login phone form stays readable and keyboard accessible in ${theme}`, async ({ page, isMobile }, testInfo) => {
    await page.addInitScript((value) => localStorage.setItem("agentify-theme", value), theme);
    await page.goto("/login");
    await expect(page.getByRole("button", { name: /^Personal agent/ })).toBeVisible();
    const logo = page.getByRole("link", { name: "AgentifyAI home" }).locator('[data-state="thinking"]');
    await expect(logo.locator(".chat-logo-sweep")).toHaveCSS("animation-name", "chat-logo-sweep");
    await page.getByRole("button", { name: "Continue with phone" }).click();
    const phone = page.getByRole("textbox", { name: "Mobile number" });
    await expect(phone).toBeFocused();
    await expect(page.locator('[data-auth-step="phone"] .auth-step-fields')).toHaveCSS("animation-name", "auth-phone-in");
    const sweep = page.locator(".auth-page-edge");
    if (isMobile) await expect(sweep).toBeHidden();
    else await expect(sweep).toHaveCSS("animation-name", "auth-page-turn");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(logo.locator(".chat-logo-sweep")).toHaveCSS("animation-name", "none");
    await expect(sweep).toBeHidden();
    await phone.fill("12");
    await page.getByRole("button", { name: "Send code" }).click();
    await expect(phone).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText("Enter your mobile number with the country code", { exact: false })).toBeVisible();
    await phone.focus();
    const violations = (await new AxeBuilder({ page }).withTags(wcagTags).analyze()).violations;
    expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: testInfo.outputPath(`login-${theme}.png`), fullPage: true });
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.getByRole("button", { name: "Continue with phone" })).toBeFocused();
  });

  test(`onboarding moves focus and keeps fields readable in ${theme}`, async ({ page, isMobile }) => {
    await installWorkspaceMocks(page, theme);
    if (isMobile) await page.setViewportSize({ width: 320, height: 640 });
    let profile = {
      user_id: WORKSPACE_TEST_USER_ID,
      email: "learner@example.test",
      display_name: "Aarav Sharma",
      class_level: "",
      onboarding_completed: false,
      created_at: "2026-09-08T09:00:00.000Z",
      updated_at: "2026-09-08T09:00:00.000Z",
    };
    await page.route(`${WORKSPACE_TEST_BACKEND}/profile/me`, async (route) => {
      const method = route.request().method();
      if (method === "OPTIONS") return route.fallback();
      if (method === "PATCH") profile = { ...profile, ...route.request().postDataJSON() };
      return route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: profile });
    });
    await page.goto("/onboarding");
    const create = page.getByRole("button", { name: "Create account" });
    await expect(create).toHaveAttribute("aria-disabled", "true");
    await page.getByRole("checkbox", { name: /I agree to AgentifyAI/ }).check();
    await page.getByRole("checkbox", { name: /I consent to collection/ }).check();
    await create.click();
    await expect(page.getByRole("heading", { name: /What's your name\?/ })).toBeFocused();
    const name = page.getByRole("textbox", { name: "Your name" });
    const background = await name.evaluate((input) => getComputedStyle(input).backgroundColor);
    await page.keyboard.press("Tab");
    await expect(name).toBeFocused();
    await expect(name).toHaveCSS("background-color", background);
    await name.fill("Sam Sharma");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.getByRole("heading", { name: /Which class/ })).toBeFocused();
    const select = page.getByRole("combobox", { name: "Select your class" });
    await page.keyboard.press("Tab");
    await expect(select).toBeFocused();
    await select.selectOption("Class 11");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    const violations = (await new AxeBuilder({ page }).withTags(wcagTags).analyze()).violations;
    expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    expect(profile).toMatchObject({ display_name: "Sam Sharma", class_level: "Class 11", onboarding_completed: true });
  });

  test(`Terms and Privacy stay readable and navigable in ${theme}`, async ({ page, isMobile }) => {
    await page.addInitScript((value) => localStorage.setItem("agentify-theme", value), theme);
    if (isMobile) await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("/terms#acceptable-use");
    await expect(page.getByRole("heading", { name: "Acceptable use", exact: true })).toBeVisible();
    for (const title of ["Terms of Service", "Privacy Policy"]) {
      await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      const violations = (await new AxeBuilder({ page }).withTags(wcagTags).analyze()).violations;
      expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
      if (title === "Terms of Service") {
        const privacyLink = page.getByRole("link", { name: "Privacy Policy", exact: true });
        await privacyLink.focus();
        await page.keyboard.press("Enter");
      }
    }
    await page.getByRole("button", { name: "Dark theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme === "light" ? "dark" : "light");
  });
}

test("the account panel fits short screens and restores keyboard focus on close", async ({ page }) => {
  await installWorkspaceMocks(page, "dark");
  await page.setViewportSize({ width: 360, height: 300 });
  await page.goto("/dashboard/planning");
  const account = page.locator("summary[aria-label^='Open account menu']");
  await account.focus();
  await page.keyboard.press("Enter");
  const motion = page.getByRole("switch", { name: "Reduce motion" });
  await expect(motion).toBeVisible();
  await expect(page.locator(".market-user-service-row").getByRole("status")).toHaveText("Ready");
  await motion.click();
  await expect(motion).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("html")).toHaveAttribute("data-motion", "reduced");
  const panel = await page.locator(".market-user-popover").boundingBox();
  expect(panel).not.toBeNull();
  expect(panel!.y + panel!.height).toBeLessThanOrEqual(300);
  await page.keyboard.press("Escape");
  await expect(motion).toBeHidden();
  await expect(account).toBeFocused();
  await expect(page.locator(".market-user-service-row").getByRole("status", { includeHidden: true })).toHaveCount(0);
});
