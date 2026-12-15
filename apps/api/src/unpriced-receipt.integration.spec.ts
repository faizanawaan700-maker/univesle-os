import { assertIntegrationDatabase } from "./test-support/assert-integration-database";

assertIntegrationDatabase();

import "reflect-metadata";
import { ValidationPipe } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { randomUUID } from "node:crypto";
import { database } from "@ubos/database";
import { AppModule } from "./app.module";

/**
 * Receiving stock onto an UNPRICED balance must not establish a valuation for
 * the unknown portion.
 *
 * 100 units on hand with no established cost, then 10 received at 500.00. If the
 * unknown 100 were treated as zero cost, the average would become 45.45 across
 * all 110 units — a fabricated valuation for goods whose cost was never known.
 */
const FRONTEND_ORIGIN = process.env.FRONTEND_ORIGIN ?? "http://localhost:3000";
const runId = randomUUID();
const password = "unpriced-receipt-password";
let app: INestApplication;
let baseUrl: string;
let cookie: string;
let organizationId: string;

jest.setTimeout(180_000);

async function call(
  path: string,
  method = "GET",
  body?: unknown,
  extra: Record<string, string> = {},
) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      origin: FRONTEND_ORIGIN,
      cookie,
      "x-organization-id": organizationId,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...extra,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeAll(async () => {
  await database.$connect();
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  app = moduleRef.createNestApplication();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  await app.listen(0, "127.0.0.1");
  const address = app.getHttpServer().address();
  if (!address || typeof address === "string")
    throw new Error("No test address.");
  baseUrl = `http://127.0.0.1:${address.port}`;

  let response = await fetch(`${baseUrl}/auth/register`, {
    method: "POST",
    headers: { origin: FRONTEND_ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({
      email: `ubos-unpriced-${runId}@example.com`,
      password,
      name: "Unpriced Owner",
      organizationName: "Unpriced Org",
    }),
  });
  for (let attempt = 0; response.status === 429 && attempt < 10; attempt += 1) {
    await new Promise((r) => setTimeout(r, 21_000));
    response = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { origin: FRONTEND_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({
        email: `ubos-unpriced-${runId}-${attempt}@example.com`,
        password,
        name: "Unpriced Owner",
        organizationName: `Unpriced Org ${attempt}`,
      }),
    });
  }
  expect(response.status).toBe(201);
  cookie = (response.headers.get("set-cookie") ?? "").split(";")[0];
  const body = (await response.json()) as {
    user: { organizations: Array<{ id: string }> };
  };
  organizationId = body.user.organizations[0].id;
});

afterAll(async () => {
  const users = await database.user.findMany({
    where: { email: { contains: runId } },
    select: { id: true },
  });
  const userIds = users.map(({ id }) => id);
  await database.journalEntryLine.deleteMany({
    where: { journalEntry: { organizationId } },
  });
  await database.journalEntry.deleteMany({ where: { organizationId } });
  await database.account.deleteMany({ where: { organizationId } });
  await database.payment.deleteMany({ where: { organizationId } });
  await database.saleItem.deleteMany({ where: { organizationId } });
  await database.purchaseInvoiceItem.deleteMany({ where: { organizationId } });
  await database.sale.deleteMany({ where: { organizationId } });
  await database.purchaseInvoice.deleteMany({ where: { organizationId } });
  await database.stockMovement.deleteMany({ where: { organizationId } });
  await database.auditLog.deleteMany({ where: { organizationId } });
  await database.inventory.deleteMany({ where: { organizationId } });
  await database.product.deleteMany({ where: { organizationId } });
  await database.supplier.deleteMany({ where: { organizationId } });
  await database.session.deleteMany({ where: { userId: { in: userIds } } });
  await database.organizationMember.deleteMany({ where: { organizationId } });
  await database.rolePermission.deleteMany({
    where: { role: { organizationId } },
  });
  await database.role.deleteMany({ where: { organizationId } });
  await database.user.deleteMany({ where: { id: { in: userIds } } });
  await database.organization.deleteMany({ where: { id: organizationId } });
  await app.close();
  await database.$disconnect();
});

async function makeProduct(costPrice = "1.00") {
  const response = await call("/business/products", "POST", {
    name: `Unpriced product ${runId.slice(0, 6)} ${Math.random().toString(16).slice(2, 8)}`,
    unitPrice: "600.00",
    costPrice,
  });
  expect(response.status).toBe(201);
  return (await response.json()) as { id: string };
}

async function makeSupplier() {
  const response = await call("/business/suppliers", "POST", {
    name: `Unpriced supplier ${runId.slice(0, 6)} ${Math.random().toString(16).slice(2, 8)}`,
  });
  expect(response.status).toBe(201);
  return (await response.json()) as { id: string };
}

it("does not silently value unpriced on-hand stock when receiving new stock", async () => {
  const product = await makeProduct();
  const supplier = await makeSupplier();

  // 100 units on hand with NO established cost.
  await database.inventory.update({
    where: { productId: product.id },
    data: { quantity: 100, averageCost: 0 },
  });

  const receipt = await call(
    "/business/purchases",
    "POST",
    {
      supplierId: supplier.id,
      invoiceNumber: `UNPRICED-${runId.slice(0, 8)}`,
      items: [{ productId: product.id, quantity: 10, unitCost: "500.00" }],
    },
    { "idempotency-key": `unpriced-${runId}` },
  );

  const inventory = await database.inventory.findUniqueOrThrow({
    where: { productId: product.id },
  });

  if (receipt.status === 201) {
    // If the receipt is allowed, it must NOT blend the unknown 100 units into the
    // the new average. 45.45 (all 110 at ~45.45) is the fabricated figure to reject.
    expect(["0.00", inventory.averageCost.toFixed(2)]).toEqual(["0.00", "0.00"]);
  } else {
    // Fail-closed is the preferred outcome: the unpriced portion must be
    // resolved before it can be blended with known cost.
    expect([400, 409]).toContain(receipt.status);
    expect(inventory.quantity).toBe(100);
    expect(inventory.averageCost.toFixed(2)).toBe("0.00");
  }
});

it("still prices a genuinely empty row from the receipt", async () => {
  const product = await makeProduct();
  const supplier = await makeSupplier();

  const fresh = await database.inventory.findUniqueOrThrow({
    where: { productId: product.id },
  });
  expect(fresh.quantity).toBe(0);

  const receipt = await call(
    "/business/purchases",
    "POST",
    {
      supplierId: supplier.id,
      invoiceNumber: `FRESH-${runId.slice(0, 8)}`,
      items: [{ productId: product.id, quantity: 10, unitCost: "500.00" }],
    },
    { "idempotency-key": `fresh-${runId}` },
  );
  expect(receipt.status).toBe(201);

  const inventory = await database.inventory.findUniqueOrThrow({
    where: { productId: product.id },
  });
  expect(inventory.quantity).toBe(10);
  expect(inventory.averageCost.toFixed(2)).toBe("500.00");
});

it("blends priced stock normally", async () => {
  const product = await makeProduct();
  const supplier = await makeSupplier();

  const first = await call(
    "/business/purchases",
    "POST",
    {
      supplierId: supplier.id,
      invoiceNumber: `PRICED1-${runId.slice(0, 8)}`,
      items: [{ productId: product.id, quantity: 10, unitCost: "10.00" }],
    },
    { "idempotency-key": `priced1-${runId}` },
  );
  expect(first.status).toBe(201);

  const second = await call(
    "/business/purchases",
    "POST",
    {
      supplierId: supplier.id,
      invoiceNumber: `PRICED2-${runId.slice(0, 8)}`,
      items: [{ productId: product.id, quantity: 10, unitCost: "20.00" }],
    },
    { "idempotency-key": `priced2-${runId}` },
  );
  expect(second.status).toBe(201);

  const inventory = await database.inventory.findUniqueOrThrow({
    where: { productId: product.id },
  });
  // (10 x 10.00 + 10 x 20.00) / 20 = 15.00
  expect(inventory.averageCost.toFixed(2)).toBe("15.00");
});
