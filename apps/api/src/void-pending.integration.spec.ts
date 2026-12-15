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
 * Void and concurrency behaviour around unpriced (pending) valuation.
 *
 *  - A sale void must never reintroduce stock as though it were priced.
 *  - A purchase void must not leave a fabricated average behind.
 *  - Concurrent stock-outs must not both succeed against the same quantity.
 */
const FRONTEND_ORIGIN = process.env.FRONTEND_ORIGIN ?? "http://localhost:3000";
const runId = randomUUID();
const password = "void-pending-password";
let app: INestApplication;
let baseUrl: string;
let cookie: string;
let organizationId: string;

jest.setTimeout(180_000);

async function call(path: string, method = "GET", body?: unknown, extra: Record<string, string> = {}) {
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
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  await app.listen(0, "127.0.0.1");
  const address = app.getHttpServer().address();
  if (!address || typeof address === "string") throw new Error("No test address.");
  baseUrl = `http://127.0.0.1:${address.port}`;

  let response = await fetch(`${baseUrl}/auth/register`, {
    method: "POST",
    headers: { origin: FRONTEND_ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({
      email: `ubos-voidpending-${runId}@example.com`,
      password,
      name: "Void Pending Owner",
      organizationName: "Void Pending Org",
    }),
  });
  for (let attempt = 0; response.status === 429 && attempt < 10; attempt += 1) {
    await new Promise((r) => setTimeout(r, 21_000));
    response = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { origin: FRONTEND_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({
        email: `ubos-voidpending-${runId}-${attempt}@example.com`,
        password,
        name: "Void Pending Owner",
        organizationName: `Void Pending Org ${attempt}`,
      }),
    });
  }
  expect(response.status).toBe(201);
  cookie = (response.headers.get("set-cookie") ?? "").split(";")[0];
  const body = (await response.json()) as { user: { organizations: Array<{ id: string }> } };
  organizationId = body.user.organizations[0].id;
});

afterAll(async () => {
  const users = await database.user.findMany({
    where: { email: { contains: runId } },
    select: { id: true },
  });
  const userIds = users.map(({ id }) => id);
  await database.journalEntryLine.deleteMany({ where: { journalEntry: { organizationId } } });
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
  await database.rolePermission.deleteMany({ where: { role: { organizationId } } });
  await database.role.deleteMany({ where: { organizationId } });
  await database.user.deleteMany({ where: { id: { in: userIds } } });
  await database.organization.deleteMany({ where: { id: organizationId } });
  await app.close();
  await database.$disconnect();
});

async function makeProduct(costPrice = "1.00") {
  const suffix = Math.random().toString(16).slice(2, 8);
  const response = await call("/business/products", "POST", {
    name: `Void pending ${runId.slice(0, 6)} ${suffix}`,
    unitPrice: "100.00",
    costPrice,
  });
  expect(response.status).toBe(201);
  return (await response.json()) as { id: string };
}

async function makeSupplier() {
  const suffix = Math.random().toString(16).slice(2, 8);
  const response = await call("/business/suppliers", "POST", {
    name: `Void pending supplier ${runId.slice(0, 6)} ${suffix}`,
  });
  expect(response.status).toBe(201);
  return (await response.json()) as { id: string };
}

async function receive(supplierId: string, productId: string, quantity: number, unitCost: string, key: string) {
  return call(
    "/business/purchases",
    "POST",
    {
      supplierId,
      invoiceNumber: `VP-${key}-${runId.slice(0, 8)}`,
      items: [{ productId, quantity, unitCost }],
    },
    { "idempotency-key": `vp-${key}-${runId}` },
  );
}

it("purchase void restores an unpriced row to unpriced, not to a fabricated average", async () => {
  const supplier = await makeSupplier();
  const product = await makeProduct();

  // Price the row via a receipt, then void it: the row must return to empty.
  const receipt = await receive(supplier.id, product.id, 5, "20.00", "void1");
  expect(receipt.status).toBe(201);
  const invoice = (await receipt.json()) as { id: string };

  const priced = await database.inventory.findUniqueOrThrow({ where: { productId: product.id } });
  expect(priced.averageCost.toFixed(2)).toBe("20.00");

  const voided = await call(`/business/accounting/void/purchases/${invoice.id}`, "POST", {});
  expect(voided.status).toBeLessThan(300);

  const after = await database.inventory.findUniqueOrThrow({ where: { productId: product.id } });
  expect(after.quantity).toBe(0);
  // Nothing is on hand, so no average should linger.
  expect(after.averageCost.toFixed(2)).toBe("0.00");
});

it("sale void does not make unpriced stock saleable again", async () => {
  const supplier = await makeSupplier();
  const product = await makeProduct();

  const receipt = await receive(supplier.id, product.id, 4, "12.50", "void2");
  expect(receipt.status).toBe(201);

  const sale = await call(
    "/business/sales",
    "POST",
    { items: [{ productId: product.id, quantity: 1 }] },
    { "idempotency-key": `vp-sale-${runId}` },
  );
  expect(sale.status).toBe(201);
  const saleBody = (await sale.json()) as { id: string };

  const voided = await call(`/business/accounting/void/sales/${saleBody.id}`, "POST", {});
  expect(voided.status).toBeLessThan(300);

  const after = await database.inventory.findUniqueOrThrow({ where: { productId: product.id } });
  expect(after.quantity).toBe(4);
  // The restored stock keeps its established cost, so it remains saleable.
  expect(after.averageCost.toFixed(2)).toBe("12.50");
});

it("concurrent stock-outs cannot both consume the same units", async () => {
  const supplier = await makeSupplier();
  const product = await makeProduct();

  const receipt = await receive(supplier.id, product.id, 1, "10.00", "race");
  expect(receipt.status).toBe(201);

  const [first, second] = await Promise.all([
    call(
      "/business/sales",
      "POST",
      { items: [{ productId: product.id, quantity: 1 }] },
      { "idempotency-key": `vp-race-a-${runId}` },
    ),
    call(
      "/business/sales",
      "POST",
      { items: [{ productId: product.id, quantity: 1 }] },
      { "idempotency-key": `vp-race-b-${runId}` },
    ),
  ]);

  const statuses = [first.status, second.status].sort();
  // Exactly one succeeds; the other is refused for insufficient stock.
  expect(statuses).toEqual([201, 409]);

  const after = await database.inventory.findUniqueOrThrow({ where: { productId: product.id } });
  expect(after.quantity).toBe(0);
  expect(
    await database.sale.count({ where: { organizationId, status: { not: "voided" } } }),
  ).toBe(1);
});
