import { test, expect, type Page } from "@playwright/test";

test.setTimeout(180_000);

const password = "e2e-business-module-password";
const API = process.env.API_BASE_URL ?? "http://127.0.0.1:4000";

function uniqueEmail(label: string) {
  return `e2e-${label}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
}

function successBanner(page: Page, text: string) {
  return page.locator(".alert.success", { hasText: text });
}

async function registerWorkspace(page: Page, label: string) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await page.goto("/");
    const email = uniqueEmail(label);
    await page.getByLabel("Your name").fill(`E2E ${label}`);
    await page.getByLabel("Business or organization").fill(`E2E Org ${label}`);
    await page.getByLabel("Work email").fill(email);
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
      return { email, organizationName: `E2E Org ${label}` };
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
    page.locator("#business-panel p.business-state").filter({ hasText: /^Loading / }),
  ).toHaveCount(0, { timeout: 20_000 });
}

async function createProduct(page: Page, name: string) {
  await openTab(page, "Products");
  await page.getByLabel("Product name").fill(name);
  await page.getByLabel("Selling price").fill("10.00");
  await page.getByLabel("Unit cost").fill("5.00");
  await page.getByRole("button", { name: /Create product/i }).click();
  await expect(page.getByRole("cell", { name, exact: true })).toBeVisible();
}

async function receiveOpeningStock(page: Page, productName: string, units: number) {
  // Price FIRST: receiving onto unpriced on-hand stock is refused.
  await priceStock(page, productName, units);
  await openTab(page, "Inventory");
  const form = page.locator("form", { has: page.getByRole("heading", { name: "Adjust stock" }) });
  await form.locator('select[name="productId"]').selectOption({ label: productName });
  await form.locator('input[name="quantityDelta"]').fill(String(units));
  await form.getByRole("button", { name: /Record adjustment/i }).click();
  await expect(successBanner(page, "Stock adjustment recorded")).toBeVisible();
}

async function priceStock(page: Page, productName: string, units: number) {
  const me = await page.request.get(`${API}/auth/me`);
  const profile = (await me.json()) as { organizations: Array<{ id: string }> };
  const headers = { origin: new URL(page.url()).origin, "x-organization-id": profile.organizations[0].id };
  const supplier = await page.request.post(`${API}/business/suppliers`, {
    headers: { ...headers, "idempotency-key": `stock-supplier-${Date.now()}` },
    data: { name: `Pricing ${Date.now()}` },
  });
  expect(supplier.status()).toBe(201);
  const supplierId = ((await supplier.json()) as { id: string }).id;
  const products = await page.request.get(`${API}/business/products?limit=100`, { headers });
  const product = ((await products.json()) as { items: Array<{ id: string; name: string }> }).items.find(
    (item) => item.name.startsWith(productName),
  );
  expect(product, `product ${productName} exists`).toBeTruthy();
  const receipt = await page.request.post(`${API}/business/purchases`, {
    headers: {
      ...headers,
      "idempotency-key": `stock-price-${Date.now()}-${Math.floor(Math.random() * 1e9)}`,
    },
    data: {
      supplierId,
      invoiceNumber: `PRICE-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
      items: [{ productId: product!.id, quantity: units, unitCost: "10.00" }],
    },
  });
  expect(receipt.status(), await receipt.text()).toBe(201);
}

async function recordSale(page: Page, productName: string, quantity: number) {
  await openTab(page, "Sales");
  const form = page.locator("form", { has: page.getByRole("heading", { name: "Create sales invoice" }) });
  await form.locator('select[name="productId-0"]').selectOption({ label: productName });
  await form.locator('input[name="quantity-0"]').fill(String(quantity));
  await form.getByRole("button", { name: "Create invoice" }).click();
  await expect(
    successBanner(page, "Sales invoice created and stock movements recorded"),
  ).toBeVisible();
}

test("analytics shows real sales and inventory from persisted business records", async ({ page }) => {
  await registerWorkspace(page, "analytics-ui");
  const product = `Analytics UI ${Date.now()}`;
  await createProduct(page, product);
  await receiveOpeningStock(page, product, 10);
  await recordSale(page, product, 2);

  await openTab(page, "Analytics");
  await expect(
    page.locator(".advanced-metric").filter({ hasText: "Sales invoiced" }).getByText("20.00"),
  ).toBeVisible();
  await expect(
    page.locator(".advanced-metric").filter({ hasText: "Inventory units" }).getByText("8"),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: "Persisted sales trend" })).toContainText("20.00");
  await expect(page.getByRole("region", { name: "Top products by recorded sales" })).toContainText(product);
});

test("accounting UI presents posted journals and a balanced trial balance", async ({ page }) => {
  await registerWorkspace(page, "accounting-ui");
  const product = `Accounting UI ${Date.now()}`;
  await createProduct(page, product);
  await receiveOpeningStock(page, product, 5);
  await recordSale(page, product, 2);

  await openTab(page, "Accounting");
  await expect(page.locator(".advanced-status.good")).toContainText("Trial balance balances");
  await expect(page.getByRole("region", { name: "Trial balance accounts" })).toContainText("Sales");
  await expect(page.locator(".advanced-entry").filter({ hasText: /Sale/ }).first()).toBeVisible();
});

test("audit UI shows persisted product history for the active organization", async ({ page }) => {
  const workspace = await registerWorkspace(page, "audit-ui");
  const product = `Audited UI ${Date.now()}`;
  await createProduct(page, product);

  await openTab(page, "Audit History");
  await expect(page.getByRole("region", { name: "Organization audit history" })).toContainText(
    "catalog.product_created",
  );
  await expect(page.getByRole("region", { name: "Organization audit history" })).toContainText(
    workspace.email,
  );
});

test("branch UI creates and renames organization-scoped branch records", async ({ page }) => {
  await registerWorkspace(page, "branch-ui");
  await openTab(page, "Branches");

  const originalName = `North ${Date.now()}`;
  await page.getByLabel("Branch name", { exact: true }).fill(originalName);
  await page.getByRole("button", { name: "Create branch" }).click();
  await expect(page.locator(".advanced-alert.success")).toContainText("Branch created");
  await expect(page.getByRole("row", { name: new RegExp(originalName) })).toBeVisible();

  await page.getByRole("button", { name: "Rename" }).click();
  const updatedName = `${originalName} Updated`;
  const renameForm = page.locator("form", { has: page.getByRole("heading", { name: "Rename branch" }) });
  await renameForm.getByLabel("Branch name").fill(updatedName);
  await page.getByRole("button", { name: "Save branch" }).click();
  await expect(page.locator(".advanced-alert.success")).toContainText("Branch updated");
  await expect(page.getByRole("row", { name: new RegExp(updatedName) })).toBeVisible();
});

test("team UI invites a limited member and enforces the member's permissions", async ({
  browser,
  page,
}) => {
  await registerWorkspace(page, "team-ui");
  await openTab(page, "Team and Permissions");
  await page.getByText("Create a role", { exact: true }).click();
  await page.getByLabel("Role name").fill("Catalog viewer");
  await page.getByLabel("Role key").fill(`catalog-viewer-${Date.now()}`);
  await page.getByLabel(/catalog\.read/).check();
  await page.getByRole("button", { name: "Create role" }).click();
  await expect(page.getByRole("region", { name: "Organization roles and permissions" })).toContainText(
    "Catalog viewer",
  );

  const invitedEmail = uniqueEmail("limited-member");
  await page.getByLabel("Work email", { exact: true }).fill(invitedEmail);
  await page.getByLabel("Role", { exact: true }).selectOption({ label: "Catalog viewer" });
  await page.getByRole("button", { name: "Create invitation" }).click();
  const invitationLink = page.getByLabel("Invitation link");
  await expect(invitationLink).toHaveValue(/\/invitations\/accept\?token=/);
  const inviteUrl = await invitationLink.inputValue();

  const inviteContext = await browser.newContext();
  try {
    const invitedPage = await inviteContext.newPage();
    await invitedPage.goto(inviteUrl);
    await invitedPage.getByLabel("Your name").fill("Limited Catalog Member");
    await invitedPage.getByLabel("Create password").fill(password);
    await invitedPage.getByRole("button", { name: "Accept invitation" }).click();
    await expect(invitedPage.getByRole("status")).toContainText("Invitation accepted");
    await invitedPage.getByRole("link", { name: "Continue to UBOS" }).click();
    await invitedPage.getByRole("button", { name: "Sign in", exact: true }).click();
    await invitedPage.getByLabel("Work email").fill(invitedEmail);
    await invitedPage.getByLabel("Password").fill(password);
    await invitedPage.getByRole("button", { name: "Sign in", exact: true }).click();

    await expect(invitedPage.getByRole("tab", { name: "Products" })).toBeVisible();
    await expect(invitedPage.getByRole("tab", { name: "Team and Permissions" })).toHaveCount(0);
    await openTab(invitedPage, "Products");
    await expect(invitedPage.getByRole("button", { name: /Create product/i })).toHaveCount(0);

    const profileResponse = await invitedPage.request.get(`${API}/auth/me`);
    expect(profileResponse.status()).toBe(200);
    const profile = (await profileResponse.json()) as {
      organizations: Array<{ id: string }>;
    };
    const organizationId = profile.organizations[0].id;
    const deniedCreate = await invitedPage.request.post(
      `${API}/business/products`,
      {
        headers: { "x-organization-id": organizationId },
        data: { name: "Forbidden product", unitPrice: "1.00", costPrice: "0.50" },
      },
    );
    expect(deniedCreate.status()).toBe(403);
    const productsResponse = await invitedPage.request.get(
      `${API}/business/products?limit=50`,
      { headers: { "x-organization-id": organizationId } },
    );
    expect(productsResponse.status()).toBe(200);
    expect((await productsResponse.json()).items).toHaveLength(0);
  } finally {
    await inviteContext.close();
  }
});

test("organization selector switches between persisted organization scopes", async ({ page }) => {
  const workspace = await registerWorkspace(page, "organization-switch");
  const product = `Org scoped ${Date.now()}`;
  await createProduct(page, product);

  await page.getByLabel("Add organization").fill("E2E Secondary Organization");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(successBanner(page, "Organization created")).toBeVisible();
  const selector = page.getByLabel("Active organization");
  await expect(selector.locator("option")).toHaveCount(2);
  await expect(selector).toHaveValue(/.+/);

  await selector.selectOption({ label: "E2E Secondary Organization" });
  await openTab(page, "Products");
  await expect(page.getByText("No products to show yet.")).toBeVisible();
  await selector.selectOption({ label: workspace.organizationName });
  await openTab(page, "Products");
  await expect(page.getByRole("cell", { name: product, exact: true })).toBeVisible();
});

test("advanced module layouts fit the supported viewport widths", async ({ page }) => {
  await registerWorkspace(page, "responsive-modules");
  const widths = [375, 390, 768, 1024, 1440];
  const modules = ["Analytics", "Audit History", "Branches", "Accounting", "Team and Permissions"];

  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    for (const module of modules) {
      await openTab(page, module);
      const fits = await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      );
      expect(fits, `${module} overflows at ${width}px`).toBe(true);
    }
  }
});
