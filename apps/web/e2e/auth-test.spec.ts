/** UBOS browser E2E - Authentication verification */
import { test, expect } from "@playwright/test";

const API_BASE_URL = process.env.API_BASE_URL ?? "http://127.0.0.1:4001";

test("login with valid credentials and verify session", async ({ page }) => {
  test.setTimeout(240_000);
  // Go to the app
  await page.goto("/");

  // Look for login/register form elements
  await expect(page.getByLabel("Your name")).toBeVisible();
  await expect(page.getByLabel("Business or organization")).toBeVisible();
  await expect(page.getByLabel("Work email")).toBeVisible();
  await expect(page.getByLabel("Password")).toBeVisible();
  await expect(page.getByRole("button", { name: /Create workspace/i })).toBeVisible();

  // Honor the API registration throttle instead of treating a valid retry as failure.
  let email = "";
  let registered = false;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    email = `test-${Date.now()}-${attempt}@example.com`;
    await page.getByLabel("Your name").fill("Test User");
    await page.getByLabel("Business or organization").fill("Test Org");
    await page.getByLabel("Work email").fill(email);
    await page.getByLabel("Password").fill("e2e-browser-test-password");
    const responsePromise = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/auth/register" &&
      response.request().method() === "POST",
    );
    await page.getByRole("button", { name: /Create workspace/i }).click();
    const response = await responsePromise;
    if (response.status() === 201) {
      registered = true;
      break;
    }
    expect(response.status(), `registration response: ${response.status()}`).toBe(429);
    const retryAfter = Number(response.headers()["retry-after"] ?? 60);
    await page.waitForTimeout((retryAfter + 1) * 1000);
  }
  expect(registered, "registration did not succeed after honoring retry windows").toBe(true);

  // Wait for success
  await expect(page.getByRole("heading", { name: /Manage your business/i })).toBeVisible({ timeout: 30000 });

  // Verify /auth/me works with cookies
  const me = await page.evaluate(async (apiUrl) => {
    const r = await fetch(`${apiUrl}/auth/me`, { credentials: "include" });
    return { status: r.status, body: await r.text() };
  }, API_BASE_URL);

  expect(me.status).toBe(200);
  expect(me.body).toContain("Test User");
});

test("invalid credentials are rejected by the sign-in endpoint", async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Create your workspace" }),
  ).toBeVisible();
  // Switch to the real Sign in flow instead of registering a workspace.
  await page.locator(".form-switch button").click();
  await expect(
    page.getByRole("heading", { name: "Sign in to your account" }),
  ).toBeVisible();
  await page.getByLabel("Work email").fill(`unknown-${Date.now()}@example.com`);
  await page.getByLabel("Password").fill("definitely-not-the-password");
  const loginResponsePromise = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/auth/login" &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  const loginResponse = await loginResponsePromise;
  // Throttling is a separate control; honour it like the other specs so a
  // shared API window is never mistaken for an authentication result.
  expect(
    [401, 429],
    `login response: ${loginResponse.status()}`,
  ).toContain(loginResponse.status());
  if (loginResponse.status() === 401) {
    // The real API rejection: one generic message, no account enumeration.
    const body = (await loginResponse.json()) as { message?: string };
    expect(body.message).toBe("Email or password is incorrect.");
    await expect(page.locator(".form-card .alert.error")).toHaveText(
      "Email or password is incorrect.",
    );
  }
  // A rejected sign-in must not establish an authenticated session.
  await expect(
    page.getByRole("heading", { name: /Manage your business/i }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Sign in to your account" }),
  ).toBeVisible();
  const sessionCookies = (await context.cookies(API_BASE_URL)).filter(
    (cookie) => cookie.name === "ubos_session",
  );
  expect(sessionCookies).toHaveLength(0);
  // Server-side proof: `/auth/me` must not return an authenticated user.
  const meStatus = await page.evaluate(async (apiUrl) => {
    const r = await fetch(`${apiUrl}/auth/me`, { credentials: "include" });
    return r.status;
  }, API_BASE_URL);
  expect(meStatus).toBe(401);
});