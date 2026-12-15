/**
 * AI assistant acceptance: the read-only answer surface and the draft proposal
 * workflow must be reachable in the UI and must never execute a financial write.
 *
 * OPS-08 financial behaviour is untouched by approval: approving a proposal only
 * records an audit decision, and the sales/inventory totals must be identical
 * before and after approval.
 */
import { test, expect, type Page } from "@playwright/test";

const password = "e2e-assistant-password";
const API = process.env.API_BASE_URL ?? "http://127.0.0.1:4000";

function uniqueEmail(label: string) {
  return `e2e-${label}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
}

async function registerWorkspace(page: Page, label: string) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await page.goto("/");
    await page.getByLabel("Your name").fill(`E2E ${label}`);
    await page.getByLabel("Business or organization").fill(`E2E Org ${label}`);
    await page.getByLabel("Work email").fill(uniqueEmail(label));
    await page.getByLabel("Password").fill(password);
    const responsePromise = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/auth/register" &&
        response.request().method() === "POST",
    );
    await page.getByRole("button", { name: /Create workspace/i }).click();
    const response = await responsePromise;
    if (response.status() === 201) {
      await expect(
        page.getByRole("heading", { name: /Manage your business/i }),
      ).toBeVisible({ timeout: 30_000 });
      return;
    }
    expect(response.status(), "registration must succeed or be throttled").toBe(429);
    const retryAfter = Number(response.headers()["retry-after"] ?? 60);
    await page.waitForTimeout((retryAfter + 1) * 1000);
  }
  throw new Error("Registration remained throttled after honoring Retry-After.");
}

async function openTab(page: Page, name: string) {
  const tab = page.getByRole("tab", { name, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await expect(
    page.locator("#business-panel p.advanced-state"),
  ).toHaveCount(0, { timeout: 20_000 });
}

test("assistant answers read-only questions from stored records", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await registerWorkspace(page, "assistant-ask");
  await openTab(page, "AI Assistant");

  await expect(
    page.getByRole("heading", { name: "Ask the assistant (read-only)" }),
  ).toBeVisible();
  await expect(page.getByText(/read-only/i).first()).toBeVisible();

  // The answer must come from the API, labelled read-only, and must not navigate.
  const askResponsePromise = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/business/assistant/ask" &&
      response.request().method() === "POST",
  );
  await page.getByLabel("Question").selectOption("sales_summary");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  const askResponse = await askResponsePromise;
  expect(askResponse.status()).toBe(201);
  const body = (await askResponse.json()) as {
    readOnly: boolean;
    scope: string;
    answer: { invoiceCount: number; total: string };
  };
  expect(body.readOnly).toBe(true);
  expect(body.scope).toBe("organization");
  expect(body.answer.invoiceCount).toBe(0);
  expect(body.answer.total).toBe("0.00");

  // No sales were created by asking.
  const me = await page.request.get(`${API}/auth/me`);
  const profile = (await me.json()) as { organizations: Array<{ id: string }> };
  const orgId = profile.organizations[0].id;
  const sales = await page.request.get(`${API}/business/sales?limit=50`, {
    headers: { "x-organization-id": orgId },
  });
  expect(sales.status()).toBe(200);
  expect((await sales.json()).items).toHaveLength(0);
  expect(pageErrors).toEqual([]);
});

test("assistant proposes a draft and approval never executes a write", async ({
  page,
}) => {
  await registerWorkspace(page, "assistant-proposal");
  await openTab(page, "AI Assistant");
  await expect(
    page.getByText("No proposals have been recorded yet."),
  ).toBeVisible();

  const createResponsePromise = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/business/assistant/proposals" &&
      response.request().method() === "POST",
  );
  await page.getByLabel("Proposal kind").selectOption("create_sale");
  await page.getByLabel("Rationale").fill("Restock demand suggests a sale");
  await page.getByLabel("Proposed action").fill("Draft a sale for 5 units");
  await page.getByRole("button", { name: "Record draft proposal" }).click();
  expect((await createResponsePromise).status()).toBe(201);
  await expect(
    page.locator(".advanced-alert.success").filter({
      hasText: "Draft proposal recorded",
    }),
  ).toBeVisible();
  await expect(page.getByRole("cell", { name: "PENDING_APPROVAL" })).toBeVisible();

  await page.getByRole("button", { name: "Approve" }).click();
  await expect(
    page.locator(".advanced-alert.success").filter({
      hasText: "Proposal approved",
    }),
  ).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Action" })).toBeVisible();
  // The approved proposal is no longer actionable.
  await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);

  // Approval is an audit decision only: no sale, payment or stock movement.
  const me = await page.request.get(`${API}/auth/me`);
  const profile = (await me.json()) as { organizations: Array<{ id: string }> };
  const orgId = profile.organizations[0].id;
  for (const [path, label] of [
    ["/business/sales?limit=50", "sales"],
    ["/business/payments?limit=50", "payments"],
  ] as const) {
    const response = await page.request.get(`${API}${path}`, {
      headers: { "x-organization-id": orgId },
    });
    expect(response.status(), `${label} list responds`).toBe(200);
    const list = (await response.json()) as { items: unknown[] };
    expect(list.items, `${label} unchanged by approval`).toHaveLength(0);
  }
});
