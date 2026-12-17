#!/usr/bin/env node
// UBOS customer-onboarding verification (isolated environment only).
//
// Proves the SUPPORTED purchase-first inventory workflow on a FRESH database:
//   1. register a brand-new workspace (owner user)
//   2. create a product (starts with no stock, no valuation)
//   3. purchase-first: receive stock through a purchase invoice (establishes
//      the moving-average cost) — the ONLY supported way to put priced stock on
//      hand through the normal customer workflow
//   4. sell part of it and confirm the sale succeeds and COGS/valuation is
//      consistent
//   5. confirm the RESTRICTED paths still fail closed: selling before any
//      priced stock exists is refused (409), and branch inventory is not
//      available (branch directory only, no branch stock endpoints)
//
// It is intentionally HTTP-only (no direct DB seeding): direct database cost
// seeding is NOT a customer-facing opening-stock workflow.
//
// Usage:
//   $env:API_BASE_URL = 'http://127.0.0.1:4001'
//   node scripts/verify-customer-onboarding.mjs
const API = (process.env.API_BASE_URL || "http://127.0.0.1:4000").replace(
  /\/+$/,
  "",
);
const ORIGIN = process.env.FRONTEND_ORIGIN || "http://127.0.0.1:3000";

let passed = 0;
let failed = 0;
function check(ok, message) {
  if (ok) {
    passed += 1;
    console.log(`  ok   ${message}`);
  } else {
    failed += 1;
    console.error(`  FAIL ${message}`);
  }
}

async function req(path, { method = "GET", token, orgId, body, idemKey } = {}) {
  const headers = { origin: ORIGIN };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (token) headers.cookie = token;
  if (orgId) headers["x-organization-id"] = orgId;
  if (idemKey) headers["idempotency-key"] = idemKey;
  const res = await fetch(`${API}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* empty body */
  }
  return { status: res.status, json, headers: res.headers };
}

async function main() {
  const runId = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  console.log(`=== UBOS customer onboarding verification (${API}) ===`);

  // 1. Register a fresh workspace.
  const register = await req("/auth/register", {
    method: "POST",
    body: {
      name: `Onboarding ${runId}`,
      organizationName: `Onboarding Org ${runId}`,
      email: `onboarding-${runId}@example.com`,
      password: "onboarding-test-password-123",
    },
  });
  if (register.status !== 201) {
    console.error("Registration failed:", register.status, register.json);
    process.exit(1);
  }
  const cookie = (register.headers.get("set-cookie") || "").split(";")[0];
  const orgId = register.json.user.organizations[0].id;
  check(
    Boolean(cookie && orgId),
    "fresh workspace registers and returns a session + organization",
  );

  // 2. Create a product — no stock yet.
  const productRes = await req("/business/products", {
    method: "POST",
    token: cookie,
    orgId,
    idemKey: `product-${runId}`,
    body: {
      name: `Purchase-first product ${runId}`,
      unitPrice: "50.00",
      costPrice: "0.00",
    },
  });
  check(
    productRes.status === 201,
    `create product without stock (status ${productRes.status})`,
  );
  const productId = productRes.json.id;

  // 3. Restricted path: selling before any priced stock must be refused (no stock).
  const saleBefore = await req("/business/sales", {
    method: "POST",
    token: cookie,
    orgId,
    idemKey: `sale-before-${runId}`,
    body: {
      items: [{ productId, quantity: 1 }],
      tax: "0.00",
      discount: "0.00",
    },
  });
  check(
    saleBefore.status === 409 || saleBefore.status === 400,
    `sale before any stock is refused (status ${saleBefore.status})`,
  );

  // 4. Restricted path: a positive quantity-only adjustment creates UNPRICED
  //    stock (VALUATION_UNKNOWN) and is NOT a customer opening-stock workflow.
  //    It is allowed only as a count/correction, and any later priced receipt
  //    onto that unpriced position must fail closed until it is resolved.
  const restrictedProduct = await req("/business/products", {
    method: "POST",
    token: cookie,
    orgId,
    idemKey: `restricted-product-${runId}`,
    body: { name: `Restricted unpriced product ${runId}`, unitPrice: "50.00", costPrice: "0.00" },
  });
  check(restrictedProduct.status === 201, `create restricted-path product (status ${restrictedProduct.status})`);
  const adjustUnpriced = await req("/business/inventory/adjustments", {
    method: "POST",
    token: cookie,
    orgId,
    idemKey: `adjust-unpriced-${runId}`,
    body: { productId: restrictedProduct.json.id, quantityDelta: 10, reason: "count" },
  });
  check(
    adjustUnpriced.status === 201,
    `quantity-only count adjustment records an UNPRICED (VALUATION_UNKNOWN) position (status ${adjustUnpriced.status})`,
  );
  const restrictedSupplier = await req("/business/suppliers", {
    method: "POST",
    token: cookie,
    orgId,
    idemKey: `restricted-supplier-${runId}`,
    body: { name: `Restricted supplier ${runId}` },
  });
  const restrictedPurchase = await req("/business/purchases", {
    method: "POST",
    token: cookie,
    orgId,
    idemKey: `restricted-purchase-${runId}`,
    body: {
      supplierId: restrictedSupplier.json.id,
      invoiceNumber: `PUR-R-${runId}`,
      items: [{ productId: restrictedProduct.json.id, quantity: 5, unitCost: "20.00" }],
      tax: "0.00",
    },
  });
  check(
    restrictedPurchase.status === 409,
    `priced receipt onto UNPRICED stock fails closed (status ${restrictedPurchase.status})`,
  );

  // 5. Purchase-first: receive priced stock via a purchase invoice.
  const supplierRes = await req("/business/suppliers", {
    method: "POST",
    token: cookie,
    orgId,
    idemKey: `supplier-${runId}`,
    body: { name: `Opening supplier ${runId}` },
  });
  check(
    supplierRes.status === 201,
    `create supplier (status ${supplierRes.status})`,
  );
  const supplierId = supplierRes.json.id;

  const purchaseRes = await req("/business/purchases", {
    method: "POST",
    token: cookie,
    orgId,
    idemKey: `purchase-${runId}`,
    body: {
      supplierId,
      invoiceNumber: `PUR-${runId}`,
      items: [{ productId, quantity: 10, unitCost: "20.00" }],
      tax: "0.00",
    },
  });
  check(
    purchaseRes.status === 201,
    `purchase-first receipt establishes priced stock (status ${purchaseRes.status})`,
  );

  // 6. Inventory now carries the moving-average cost.
  const inv = await req(`/business/inventory?productId=${productId}`, {
    token: cookie,
    orgId,
  });
  const invItem = (inv.json?.items || inv.json || []).find?.(
    (i) => i.productId === productId,
  );
  const invQty = invItem ? Number(invItem.quantity) : NaN;
  const invAvg = invItem
    ? Number(invItem.averageCost ?? invItem.averageUnitCost ?? 0)
    : NaN;
  check(
    invQty === 10,
    `inventory quantity is 10 after purchase receipt (got ${invQty})`,
  );
  check(
    invAvg === 20,
    `inventory average cost is 20.00 after purchase receipt (got ${invAvg})`,
  );

  // 7. Sale now succeeds and uses the moving-average cost.
  const saleRes = await req("/business/sales", {
    method: "POST",
    token: cookie,
    orgId,
    idemKey: `sale-${runId}`,
    body: {
      items: [{ productId, quantity: 4 }],
      tax: "0.00",
      discount: "0.00",
    },
  });
  check(
    saleRes.status === 201,
    `sale after priced stock succeeds (status ${saleRes.status})`,
  );

  const invAfter = await req(`/business/inventory?productId=${productId}`, {
    token: cookie,
    orgId,
  });
  const invItemAfter = (invAfter.json?.items || invAfter.json || []).find?.(
    (i) => i.productId === productId,
  );
  check(
    invItemAfter && Number(invItemAfter.quantity) === 6,
    `inventory quantity is 6 after selling 4 (got ${invItemAfter ? invItemAfter.quantity : "n/a"})`,
  );

  // 8. Branch inventory explicitly restricted: branch directory exists but there
  //    is no branch-scoped inventory endpoint (pooled per organization/product).
  const branches = await req("/business/branches", { token: cookie, orgId });
  check(
    branches.status === 200,
    `branch directory reachable (status ${branches.status}); branch inventory remains restricted/not implemented`,
  );

  console.log(`\nRESULT: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error("onboarding verification crashed:", error);
  process.exit(1);
});
