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

for (const theme of ["light", "dark"] as const) {
  test(`Sign-in options and email account creation fit in ${theme}`, async ({ page, isMobile }, testInfo) => {
    await page.addInitScript((value) => localStorage.setItem("agentify-theme", value), theme);
    if (isMobile) await page.setViewportSize({ width: 320, height: 660 });
    await page.goto("/login");
    const signIn = page.getByRole("region", { name: "Sign in", exact: true });
    const startX = (await signIn.boundingBox())!.x;
    await expect(page.getByText("Welcome back.", { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`split-signin-${theme}.png`), fullPage: true, animations: "disabled" });
    const switchMode = signIn.getByRole("button", { name: "Create account", exact: true });
    await switchMode.focus();
    await page.keyboard.press("Enter");

    const create = page.getByRole("region", { name: "Create account", exact: true });
    await expect(create.getByRole("textbox", { name: "Full name" })).toBeFocused();
    await expect(create.getByRole("textbox", { name: "Email address" })).toBeEditable();
    await expect(create.getByLabel("Password", { exact: true })).toHaveAttribute("autocomplete", "new-password");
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
    await expect(page.getByText("Personal agent", { exact: true })).toBeVisible();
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
