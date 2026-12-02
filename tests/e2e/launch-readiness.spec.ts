import { expect, test } from "@playwright/test";
import routeFixture from "./fixtures/planned-learning.json";
import notes from "./fixtures/teacher-opening-notes.json";
import { installWorkspaceMocks, WORKSPACE_TEST_BACKEND } from "./helpers/mockWorkspace";

test.use({ actionTimeout: 15_000, launchOptions: { args: ["--disable-webgl"] } });

test("public launch pages have canonical metadata and a working 404", async ({ page, request }) => {
  const robots = await request.get("/robots.txt");
  expect(robots.ok()).toBe(true);
  expect(await robots.text()).toContain("Disallow: /dashboard");
  expect(await robots.text()).toContain("Sitemap: https://agentifyai.in/sitemap.xml");
  const sitemap = await request.get("/sitemap.xml");
  expect(sitemap.ok()).toBe(true);
  const publicPages = ["/login", "/privacy", "/terms"];
  expect([...(await sitemap.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]))
    .toEqual(publicPages.map((path) => `https://agentifyai.in${path}`));

  const descriptions = new Set();
  for (const path of publicPages) {
    await page.goto(path);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", `https://agentifyai.in${path}`);
    descriptions.add(await page.locator('meta[name="description"]').getAttribute("content"));
    if (path === "/login") {
      await expect(page.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy");
      await expect(page.getByRole("link", { name: "Terms" })).toHaveAttribute("href", "/terms");
    }
  }
  expect(descriptions.has(null)).toBe(false);
  expect(descriptions.size).toBe(publicPages.length);
  const missing = await page.goto("/missing-launch-check");
  expect(missing?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "This study space does not exist." })).toBeVisible();
  await page.getByRole("link", { name: "Go to sign in" }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test("restored sign-in opens today's Notes from Atlas and Planning", async ({ page, isMobile }) => {
  await installWorkspaceMocks(page, isMobile ? "dark" : "light");
  await page.evaluate(() => localStorage.setItem("agentify-motion", "reduced"));
  const headers = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "Authorization, Content-Type",
  };
  await page.route(`${WORKSPACE_TEST_BACKEND}/planning/route/**`, (route) =>
    route.fulfill({ headers, json: routeFixture.route }));
  await page.route(`${WORKSPACE_TEST_BACKEND}/notes/**`, (route) =>
    route.fulfill({ headers, json: notes }));

  await page.goto("/login");
  await page.getByRole("button", { name: "Preview Planning" }).click();
  await page.getByRole("link", { name: "Create a plan" }).click();
  await page.getByRole("combobox", { name: /^Class\b/ }).selectOption({ label: "Class 11" });
  await page.getByRole("combobox", { name: /^Subject\b/ }).selectOption({ label: "Chemistry" });
  await page.getByText("Some Basic Concepts of Chemistry", { exact: true }).click();
  await expect(page.getByRole("checkbox", { name: /Some Basic Concepts of Chemistry/ })).toBeChecked();
  await page.getByRole("combobox", { name: /How well do you know Some Basic Concepts of Chemistry/ })
    .selectOption({ label: "New to It" });
  await page.getByRole("button", { name: "Build My Roadmap" }).click();
  await expect(page).toHaveURL(/\/planning\/active$/);
  await expect(page.getByRole("navigation", { name: "Planned chapters" }).locator("[data-positioned]")).toBeVisible();
  await page.getByRole("button", { name: /Start today.s route/i }).click();
  await expect(page).toHaveURL(/\/study\/notes\/.*[?&]planned=1\b/);
  await expect(page.getByText("Page 1 of 10", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Return to Planning" })).toBeVisible();
});
