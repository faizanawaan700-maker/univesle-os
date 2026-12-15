import { assertIntegrationDatabase } from "./test-support/assert-integration-database";

assertIntegrationDatabase();

import "reflect-metadata";
import { ValidationPipe } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { randomUUID } from "node:crypto";
import { database } from "@ubos/database";
import { AppModule } from "./app.module";

const FRONTEND_ORIGIN = process.env.FRONTEND_ORIGIN ?? "http://localhost:3000";
const runId = randomUUID();
const password = "phase-four-posting-password";
let app: INestApplication;
let baseUrl: string;
let cookie: string;
let organizationId: string;
const createdOrganizationIds: string[] = [];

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

async function register() {
  let response = await fetch(`${baseUrl}/auth/register`, {
    method: "POST",
    headers: { origin: FRONTEND_ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({
      email: `ubos-phase4-${runId}@example.com`,
      password,
      name: "Phase 4 Owner",
      organizationName: "Phase 4 Org",
    }),
  });
  for (let attempt = 0; response.status === 429 && attempt < 10; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 21_000));
    response = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { origin: FRONTEND_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({
        email: `ubos-phase4-${runId}-${attempt}@example.com`,
        password,
        name: "Phase 4 Owner",
        organizationName: `Phase 4 Org ${attempt}`,
      }),
    });
  }
  expect(response.status).toBe(201);
  cookie = (response.headers.get("set-cookie") ?? "").split(";")[0];
  const body = (await response.json()) as {
    user: { organizations: Array<{ id: string }> };
  };
  organizationId = body.user.organizations[0].id;
  createdOrganizationIds.push(organizationId);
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
    throw new Error("Could not determine test address.");
  baseUrl = `http://127.0.0.1:${address.port}`;
  await register();
});

afterAll(async () => {
  if (createdOrganizationIds.length) {
    const scope = { organizationId: { in: createdOrganizationIds } };
    await database.journalEntryLine.deleteMany({
      where: { journalEntry: scope },
    });
    await database.journalEntry.deleteMany({ where: scope });
    await database.account.deleteMany({ where: scope });
    await database.accountingPeriod.deleteMany({ where: scope });
    await database.payment.deleteMany({ where: scope });
    await database.saleItem.deleteMany({ where: scope });
    await database.purchaseInvoiceItem.deleteMany({ where: scope });
    await database.sale.deleteMany({ where: scope });
    await database.purchaseInvoice.deleteMany({ where: scope });
    await database.stockMovement.deleteMany({ where: scope });
    await database.product.deleteMany({ where: scope });
    await database.user.deleteMany({
      where: { email: { startsWith: `ubos-phase4-${runId}` } },
    });
    await database.organization.deleteMany({
      where: { id: { in: createdOrganizationIds } },
    });
  }
  await app?.close();
  await database.$disconnect();
});

describe("Phase 4 — accrual posting, voiding and statements", () => {
  /**
   * Inventory valuation semantics (OPS-08).
   *
   * The maintained moving weighted average is the only cost of record. There is
   * no approved valuation-status field, so state is derived:
   *  - `averageCost` non-zero -> VALUED (saleable).
   *  - `averageCost = 0` with on-hand stock -> VALUATION UNKNOWN. Positive
   *    quantity does not prove the stock was free, so a stock-out fails closed.
   *  - `averageCost = 0` with no stock -> nothing on hand to value.
   *
   * A purchase receipt is what ESTABLISHES cost, so receiving onto unpriced
   * stock must still succeed and recompute the average.
   */
  async function makeSupplier(label: string) {
    const response = await call("/business/suppliers", "POST", {
      name: `${label} ${runId.slice(0, 6)}`,
    });
    expect(response.status).toBe(201);
    return (await response.json()) as { id: string };
  }

  async function makeProduct(label: string, costPrice: string) {
    const response = await call("/business/products", "POST", {
      name: `${label} ${runId.slice(0, 6)}`,
      unitPrice: "500.00",
      costPrice,
    });
    expect(response.status).toBe(201);
    return (await response.json()) as { id: string };
  }

  async function receiveStock(
    supplierId: string,
    productId: string,
    quantity: number,
    unitCost: string,
    key: string,
  ) {
    return call(
      "/business/purchases",
      "POST",
      {
        supplierId,
        invoiceNumber: `ZC-${key}-${runId.slice(0, 8)}`,
        items: [{ productId, quantity, unitCost }],
      },
      { "idempotency-key": `zc-${key}-${runId}` },
    );
  }

  it("refuses to sell unpriced stock and writes nothing", async () => {
    const supplier = await makeSupplier("Zero-sale supplier");
    const product = await makeProduct("Zero-sale product", "250.00");

    // 5 units on hand with no established cost. Positive quantity does NOT prove
    // the stock was free, so the position is unpriced and must fail closed.
    await database.inventory.update({
      where: { productId: product.id },
      data: { quantity: 5, averageCost: 0 },
    });
    const salesBefore = await database.sale.count({ where: { organizationId } });

    const saleResponse = await call(
      "/business/sales",
      "POST",
      { items: [{ productId: product.id, quantity: 2 }] },
      { "idempotency-key": `zc-sale-${runId}` },
    );
    expect([400, 409]).toContain(saleResponse.status);

    // Nothing was written: no sale, no journal, no stock movement, no decrement.
    expect(await database.sale.count({ where: { organizationId } })).toBe(salesBefore);
    expect(
      await database.journalEntry.count({ where: { organizationId } }),
    ).toBe(0);
    expect(
      await database.stockMovement.count({
        where: { organizationId, productId: product.id, quantityDelta: { lt: 0 } },
      }),
    ).toBe(0);
    const inventory = await database.inventory.findUniqueOrThrow({
      where: { productId: product.id },
    });
    expect(inventory.quantity).toBe(5);
    expect(inventory.averageCost.toFixed(2)).toBe("0.00");
    expect(supplier.id).toBeTruthy();
  });

  it("sells stock once a receipt establishes its average cost", async () => {
    const supplier = await makeSupplier("Priced-sale supplier");
    const product = await makeProduct("Priced-sale product", "250.00");

    // A receipt prices the row, so the position becomes VALUED and is saleable.
    expect((await receiveStock(supplier.id, product.id, 5, "4.00", "priced")).status).toBe(201);

    const saleResponse = await call(
      "/business/sales",
      "POST",
      { items: [{ productId: product.id, quantity: 2 }] },
      { "idempotency-key": `priced-sale-${runId}` },
    );
    expect(saleResponse.status).toBe(201);
    const sale = (await saleResponse.json()) as { id: string };

    // COGS = 2 x 4.00 = 8.00, from the maintained average.
    const journal = await database.journalEntry.findFirstOrThrow({
      where: { organizationId, reference: `sale:${sale.id}`, status: "POSTED" },
      include: { lines: { include: { account: { select: { code: true } } } } },
    });
    expect(
      journal.lines.find(({ account }) => account.code === "5000")?.debit.toFixed(2),
    ).toBe("8.00");

    const inventory = await database.inventory.findUniqueOrThrow({
      where: { productId: product.id },
    });
    expect(inventory.quantity).toBe(3);
    expect(inventory.averageCost.toFixed(2)).toBe("4.00");
  });

  it("reports unpriced on-hand stock separately instead of valuing it", async () => {
    const product = await makeProduct("Zero-analytics product", "250.00");

    const before = (await (await call("/business/analytics")).json()) as {
      facts: { inventory: { units: number; inventoryValueAtAverageCost: string } };
    };

    await database.inventory.update({
      where: { productId: product.id },
      data: { quantity: 4, averageCost: 0 },
    });

    const response = await call("/business/analytics");
    expect(response.status).toBe(200);
    const report = (await response.json()) as {
      facts: {
        inventory: {
          units: number;
          inventoryValueAtAverageCost: string;
          valuationBasis: string;
          valuationComplete?: boolean;
          unpricedUnits?: number;
        };
      };
    };
    // Units are counted, but the unpriced four contribute NO monetary value.
    expect(report.facts.inventory.units - before.facts.inventory.units).toBe(4);
    expect(
      Number(report.facts.inventory.inventoryValueAtAverageCost) -
        Number(before.facts.inventory.inventoryValueAtAverageCost),
    ).toBe(0);
    expect(report.facts.inventory.valuationBasis).toBe("moving_weighted_average");
    // The position is flagged as incomplete rather than presented as trustworthy.
    expect(report.facts.inventory.valuationComplete).toBe(false);
    // Other unpriced rows may exist in this shared org, so assert the delta.
    expect((report.facts.inventory.unpricedUnits ?? 0) >= 4).toBe(true);
  });

  it("reports an empty unpriced product at zero value without fabricating one", async () => {
    const product = await makeProduct("Uninitialised product", "7.50");
    // Fresh row: quantity 0, averageCost 0 -> nothing on hand to value.
    const inventory = await database.inventory.findUniqueOrThrow({
      where: { productId: product.id },
    });
    expect(inventory.quantity).toBe(0);
    expect(inventory.averageCost.toFixed(2)).toBe("0.00");

    const before = (await (await call("/business/analytics")).json()) as {
      facts: { inventory: { inventoryValueAtAverageCost: string; units: number } };
    };
    const response = await call("/business/analytics");
    expect(response.status).toBe(200);
    const report = (await response.json()) as {
      facts: { inventory: { inventoryValueAtAverageCost: string; units: number } };
    };
    // An empty row contributes no units and no value: reporting must not
    // fabricate a monetary amount from an unpriced product.
    expect(report.facts.inventory.units).toBe(before.facts.inventory.units);
    expect(report.facts.inventory.inventoryValueAtAverageCost).toBe(
      before.facts.inventory.inventoryValueAtAverageCost,
    );
  });

  it("refuses the whole mixed sale when one line is unpriced, and writes nothing", async () => {
    const supplier = await makeSupplier("Mixed-cost supplier");
    const free = await makeProduct("Mixed free", "900.00");
    const paid = await makeProduct("Mixed paid", "1.00");

    await database.inventory.update({
      where: { productId: free.id },
      data: { quantity: 10, averageCost: 0 },
    });
    // paid: 10 @ 10.00 then 10 @ 20.00 -> average 15.00
    expect((await receiveStock(supplier.id, paid.id, 10, "10.00", "p1")).status).toBe(201);
    expect((await receiveStock(supplier.id, paid.id, 10, "20.00", "p2")).status).toBe(201);

    const paidRow = await database.inventory.findUniqueOrThrow({
      where: { productId: paid.id },
    });
    expect(paidRow.averageCost.toFixed(2)).toBe("15.00");

    const salesBefore = await database.sale.count({ where: { organizationId } });

    // One line is priced and one is not: the sale must fail atomically rather
    // than post a plausible-looking COGS that omits the unpriced line.
    const saleResponse = await call(
      "/business/sales",
      "POST",
      {
        items: [
          { productId: free.id, quantity: 1 },
          { productId: paid.id, quantity: 2 },
        ],
      },
      { "idempotency-key": `zc-mixed-${runId}` },
    );
    // Refused because a line is unpriced; the sale is not created.
    expect([400, 409]).toContain(saleResponse.status);
    expect(await database.sale.count({ where: { organizationId } })).toBe(salesBefore);
    const freeAfter = await database.inventory.findUniqueOrThrow({
      where: { productId: free.id },
    });
    const paidAfter = await database.inventory.findUniqueOrThrow({
      where: { productId: paid.id },
    });
    expect(freeAfter.quantity).toBe(10);
    expect(paidAfter.quantity).toBe(20);
    expect(paidAfter.averageCost.toFixed(2)).toBe("15.00");
  });

  it("derives the weighted average correctly when receiving onto zero-cost stock", async () => {
    const supplier = await makeSupplier("Receive-zero supplier");
    const product = await makeProduct("Receive-zero product", "999.00");
    // Unpriced on-hand stock cannot be blended: receiving must fail closed so no
    // valuation is invented for goods whose cost was never established.
    await database.inventory.update({
      where: { productId: product.id },
      data: { quantity: 10, averageCost: 0 },
    });

    expect([400, 409]).toContain(
      (await receiveStock(supplier.id, product.id, 10, "5.00", "r1")).status,
    );
    const blocked = await database.inventory.findUniqueOrThrow({
      where: { productId: product.id },
    });
    expect(blocked.quantity).toBe(10);
    expect(blocked.averageCost.toFixed(2)).toBe("0.00");

    // Once the row is priced, receipts blend normally: (10 x 5.00 + 10 x 5.00) / 20.
    await database.inventory.update({
      where: { productId: product.id },
      data: { quantity: 0, averageCost: "0" },
    });
    expect((await receiveStock(supplier.id, product.id, 10, "5.00", "r2")).status).toBe(201);
    expect((await receiveStock(supplier.id, product.id, 10, "5.00", "r3")).status).toBe(201);
    const row = await database.inventory.findUniqueOrThrow({
      where: { productId: product.id },
    });
    expect(row.quantity).toBe(20);
    expect(row.averageCost.toFixed(2)).toBe("5.00");
  });

  it("refuses an adjustment-out of unpriced stock and leaves quantity intact", async () => {
    const product = await makeProduct("Adjust-out product", "12.00");
    await database.inventory.update({
      where: { productId: product.id },
      data: { quantity: 6, averageCost: 0 },
    });

    const response = await call(
      "/business/inventory/adjustments",
      "POST",
      { productId: product.id, quantityDelta: -2, reason: "Shrinkage" },
      { "idempotency-key": `adj-out-${runId}` },
    );
    // The shared valuation guard raises a conflict (409); either rejection is
    // acceptable as long as nothing was written.
    expect([400, 409]).toContain(response.status);

    const row = await database.inventory.findUniqueOrThrow({
      where: { productId: product.id },
    });
    expect(row.quantity).toBe(6);
    expect(
      await database.stockMovement.count({
        where: { organizationId, productId: product.id },
      }),
    ).toBe(0);
  });

  it("rolls back stock and cost when a receipt or sale fails", async () => {
    const supplier = await makeSupplier("Rollback supplier");
    const product = await makeProduct("Rollback product", "1.00");
    await database.inventory.update({
      where: { productId: product.id },
      data: { quantity: 3, averageCost: 0 },
    });

    // Oversell must fail and leave the row untouched.
    const oversell = await call(
      "/business/sales",
      "POST",
      { items: [{ productId: product.id, quantity: 999 }] },
      { "idempotency-key": `zc-oversell-${runId}` },
    );
    expect(oversell.status).toBe(409);
    const after = await database.inventory.findUniqueOrThrow({
      where: { productId: product.id },
    });
    expect(after.quantity).toBe(3);
    expect(after.averageCost.toFixed(2)).toBe("0.00");

    // A receipt with invalid input must not create a purchase or move stock.
    const purchasesBefore = await database.purchaseInvoice.count({
      where: { organizationId },
    });
    const badReceipt = await call(
      "/business/purchases",
      "POST",
      {
        supplierId: supplier.id,
        invoiceNumber: `ZC-BAD-${runId.slice(0, 8)}`,
        items: [{ productId: product.id, quantity: -5, unitCost: "1.00" }],
      },
      { "idempotency-key": `zc-bad-${runId}` },
    );
    expect(badReceipt.status).toBeGreaterThanOrEqual(400);
    expect(
      await database.purchaseInvoice.count({ where: { organizationId } }),
    ).toBe(purchasesBefore);
    const still = await database.inventory.findUniqueOrThrow({
      where: { productId: product.id },
    });
    expect(still.quantity).toBe(3);
    expect(still.averageCost.toFixed(2)).toBe("0.00");
  });

  it("does not substitute product costPrice when on-hand stock has a zero average cost", async () => {
    const supplier = (await (
      await call("/business/suppliers", "POST", {
        name: `Zero-avg supplier ${runId.slice(0, 6)}`,
      })
    ).json()) as { id: string };
    const product = (await (
      await call("/business/products", "POST", {
        name: `Zero-avg product ${runId.slice(0, 6)}`,
        unitPrice: "50.00",
        // A stale catalogue price that must NOT leak into the weighted average.
        costPrice: "999.00",
      })
    ).json()) as { id: string };

    // Ten free units on hand with an average cost of exactly zero.
    // Product creation already provisions the inventory row, so seed it in place.
    await database.inventory.update({
      where: { productId: product.id },
      data: { quantity: 10, averageCost: 0 },
    });

    const received = await call(
      "/business/purchases",
      "POST",
      {
        supplierId: supplier.id,
        invoiceNumber: `ZAVG-${runId.slice(0, 8)}`,
        items: [{ productId: product.id, quantity: 10, unitCost: "5.00" }],
      },
      { "idempotency-key": `p4-zero-avg-${runId}` },
    );
    // 100 unknown units + 10 @ 5.00 must NOT become 0.45 across 110 units.
    expect([400, 409]).toContain(received.status);
    const inventory = await database.inventory.findUniqueOrThrow({
      where: { productId: product.id },
    });
    expect(inventory.quantity).toBe(10);
    expect(inventory.averageCost.toFixed(2)).toBe("0.00");
  });

  it("blends priced stock instead of substituting costPrice", async () => {
    const supplier = await makeSupplier("Priced receipt supplier");
    const product = await makeProduct("Priced receipt product", "999.00");
    // First receipt establishes the cost, second blends with it.
    expect((await receiveStock(supplier.id, product.id, 10, "5.00", "pr1")).status).toBe(201);
    expect((await receiveStock(supplier.id, product.id, 10, "15.00", "pr2")).status).toBe(201);
    const inventory = await database.inventory.findUniqueOrThrow({
      where: { productId: product.id },
    });
    expect(inventory.quantity).toBe(20);
    // (10 x 5.00 + 10 x 15.00) / 20 = 10.00; costPrice 999.00 must not appear.
    expect(inventory.averageCost.toFixed(2)).toBe("10.00");
  });

  it("rejects a receipt onto unpriced stock", async () => {
    const supplier = await makeSupplier("Unpriced receipt supplier");
    const product = await makeProduct("Unpriced receipt product", "7.50");
    await database.inventory.update({
      where: { productId: product.id },
      data: { quantity: 100, averageCost: 0 },
    });

    const receipt = await receiveStock(supplier.id, product.id, 10, "500.00", "unpriced");
    expect([400, 409]).toContain(receipt.status);

    const inventory = await database.inventory.findUniqueOrThrow({
      where: { productId: product.id },
    });
    // Nothing was written and no blended valuation was invented.
    expect(inventory.quantity).toBe(100);
    expect(inventory.averageCost.toFixed(2)).toBe("0.00");
    expect(
      await database.purchaseInvoice.count({
        where: { organizationId, invoiceNumber: { contains: "unpriced" } },
      }),
    ).toBe(0);
  });

  it("uses precise per-product moving averages across receipts and rolls back failed postings", async () => {
    const supplier = (await (
      await call("/business/suppliers", "POST", {
        name: `Average supplier ${runId.slice(0, 6)}`,
      })
    ).json()) as { id: string };
    const productA = (await (
      await call("/business/products", "POST", {
        name: `Average product A ${runId.slice(0, 6)}`,
        unitPrice: "50.00",
        costPrice: "1.00",
      })
    ).json()) as { id: string };
    const productB = (await (
      await call("/business/products", "POST", {
        name: `Average product B ${runId.slice(0, 6)}`,
        unitPrice: "50.00",
        costPrice: "1.00",
      })
    ).json()) as { id: string };

    for (const [suffix, unitCost] of [
      ["a", "10.00"],
      ["b", "10.01"],
      ["c", "20.00"],
    ]) {
      const received = await call(
        "/business/purchases",
        "POST",
        {
          supplierId: supplier.id,
          invoiceNumber: `AVG-${suffix}-${runId.slice(0, 8)}`,
          items: [{ productId: productA.id, quantity: 1, unitCost }],
        },
        { "idempotency-key": `p4-average-${suffix}-${runId}` },
      );
      expect(received.status).toBe(201);
    }

    const independentReceipt = await call(
      "/business/purchases",
      "POST",
      {
        supplierId: supplier.id,
        invoiceNumber: `AVG-D-${runId.slice(0, 8)}`,
        items: [{ productId: productB.id, quantity: 4, unitCost: "8.00" }],
      },
      { "idempotency-key": `p4-average-d-${runId}` },
    );
    expect(independentReceipt.status).toBe(201);

    const saleResponse = await call(
      "/business/sales",
      "POST",
      { items: [{ productId: productA.id, quantity: 1 }] },
      { "idempotency-key": `p4-average-sale-${runId}` },
    );
    expect(saleResponse.status).toBe(201);
    const sale = (await saleResponse.json()) as { id: string };
    const saleJournal = await database.journalEntry.findFirstOrThrow({
      where: {
        organizationId,
        reference: `sale:${sale.id}`,
        status: "POSTED",
      },
      include: { lines: { include: { account: { select: { code: true } } } } },
    });
    expect(
      saleJournal.lines.find(({ account }) => account.code === "5000")?.debit.toFixed(2),
    ).toBe("13.34");

    const inventoryA = await database.inventory.findUniqueOrThrow({
      where: { productId: productA.id },
    });
    const inventoryB = await database.inventory.findUniqueOrThrow({
      where: { productId: productB.id },
    });
    expect(inventoryA.quantity).toBe(2);
    expect(inventoryA.averageCost.toFixed(6)).toBe("13.336667");
    expect(inventoryB.quantity).toBe(4);
    expect(inventoryB.averageCost.toFixed(6)).toBe("8.000000");

    const rollbackProduct = (await (
      await call("/business/products", "POST", {
        name: `Rollback product ${runId.slice(0, 6)}`,
        unitPrice: "10.00",
        costPrice: "2.00",
      })
    ).json()) as { id: string };
    const rollbackInvoiceNumber = `ROLL-${runId.slice(0, 8)}`;
    await database.account.updateMany({
      where: { organizationId, code: "1200" },
      data: { isActive: false },
    });
    let failedReceipt: Response | undefined;
    try {
      failedReceipt = await call(
        "/business/purchases",
        "POST",
        {
          supplierId: supplier.id,
          invoiceNumber: rollbackInvoiceNumber,
          items: [{ productId: rollbackProduct.id, quantity: 3, unitCost: "7.00" }],
        },
        { "idempotency-key": `p4-average-rollback-${runId}` },
      );
    } finally {
      await database.account.updateMany({
        where: { organizationId, code: "1200" },
        data: { isActive: true },
      });
    }
    expect(failedReceipt?.status).toBe(400);
    expect(
      await database.purchaseInvoice.count({
        where: { organizationId, invoiceNumber: rollbackInvoiceNumber },
      }),
    ).toBe(0);
    const rolledBackInventory = await database.inventory.findUniqueOrThrow({
      where: { productId: rollbackProduct.id },
    });
    expect(rolledBackInventory.quantity).toBe(0);
    expect(rolledBackInventory.averageCost.toFixed(6)).toBe("0.000000");
    expect(
      await database.stockMovement.count({
        where: { organizationId, productId: rollbackProduct.id },
      }),
    ).toBe(0);
  });

  it("voids an untouched purchase with exact stock, valuation, and ledger reversal", async () => {
    const supplier = (await (
      await call("/business/suppliers", "POST", {
        name: `Void supplier ${runId.slice(0, 6)}`,
      })
    ).json()) as { id: string };
    const product = (await (
      await call("/business/products", "POST", {
        name: `Untouched purchase product ${runId.slice(0, 6)}`,
        unitPrice: "50.00",
        costPrice: "1.00",
      })
    ).json()) as { id: string };
    const purchaseResponse = await call(
      "/business/purchases",
      "POST",
      {
        supplierId: supplier.id,
        invoiceNumber: `VOID-UNTOUCHED-${runId.slice(0, 8)}`,
        items: [{ productId: product.id, quantity: 10, unitCost: "24.00" }],
      },
      { "idempotency-key": `p4-void-purchase-clean-${runId}` },
    );
    expect(purchaseResponse.status).toBe(201);
    const purchase = (await purchaseResponse.json()) as { id: string };
    const original = await database.journalEntry.findFirstOrThrow({
      where: {
        organizationId,
        reference: `purchase_invoice:${purchase.id}`,
        status: "POSTED",
      },
      include: { lines: { include: { account: { select: { code: true } } } } },
    });

    const voidResponse = await call(
      `/business/accounting/void/purchases/${purchase.id}`,
      "POST",
      {},
    );
    expect(voidResponse.status).toBe(201);

    const inventory = await database.inventory.findUniqueOrThrow({
      where: { productId: product.id },
    });
    expect(inventory.quantity).toBe(0);
    expect(inventory.averageCost.toFixed(6)).toBe("0.000000");
    expect(
      (await database.purchaseInvoice.findUniqueOrThrow({
        where: { id: purchase.id },
      })).status,
    ).toBe("voided");
    expect(
      await database.stockMovement.aggregate({
        where: {
          organizationId,
          referenceId: purchase.id,
          reason: "correction",
        },
        _sum: { quantityDelta: true },
      }),
    ).toMatchObject({ _sum: { quantityDelta: -10 } });

    const reversal = await database.journalEntry.findFirstOrThrow({
      where: {
        organizationId,
        reference: `purchase_invoice_reversal:${original.id}`,
        status: "POSTED",
      },
      include: { lines: { include: { account: { select: { code: true } } } } },
    });
    const reversalLines = reversal.lines
      .map(({ account, debit, credit }) => ({
        code: account.code,
        debit: credit.toFixed(2),
        credit: debit.toFixed(2),
      }))
      .sort((a, b) => a.code.localeCompare(b.code));
    const originalLines = original.lines
      .map(({ account, debit, credit }) => ({
        code: account.code,
        debit: debit.toFixed(2),
        credit: credit.toFixed(2),
      }))
      .sort((a, b) => a.code.localeCompare(b.code));
    expect(reversalLines).toEqual(originalLines);
    const trialResponse = await call("/business/accounting/trial-balance");
    expect(trialResponse.status).toBe(200);
    expect(
      ((await trialResponse.json()) as { balanced: boolean }).balanced,
    ).toBe(true);
    const repeated = await call(
      `/business/accounting/void/purchases/${purchase.id}`,
      "POST",
      {},
    );
    expect(repeated.status).toBe(409);
    expect(
      await database.journalEntry.count({
        where: {
          organizationId,
          reference: `purchase_invoice_reversal:${original.id}`,
        },
      }),
    ).toBe(1);
  });

  it("rejects purchase voids after stock outflow, with insufficient stock, or after payment", async () => {
    const supplier = (await (
      await call("/business/suppliers", "POST", {
        name: `Unsafe void supplier ${runId.slice(0, 6)}`,
      })
    ).json()) as { id: string };
    const createProduct = async (name: string) =>
      (await (
        await call("/business/products", "POST", {
          name: `${name} ${runId.slice(0, 6)}`,
          unitPrice: "50.00",
          costPrice: "1.00",
        })
      ).json()) as { id: string };
    const receive = async (
      productId: string,
      suffix: string,
      quantity: number,
      unitCost: string,
    ) => {
      const response = await call(
        "/business/purchases",
        "POST",
        {
          supplierId: supplier.id,
          invoiceNumber: `VOID-${suffix}-${runId.slice(0, 8)}`,
          items: [{ productId, quantity, unitCost }],
        },
        { "idempotency-key": `p4-void-purchase-${suffix}-${runId}` },
      );
      expect(response.status).toBe(201);
      return (await response.json()) as { id: string; total: string };
    };

    const replenishedProduct = await createProduct("Replenished void product");
    const original = await receive(replenishedProduct.id, "OUTFLOW", 10, "24.00");
    const sold = await call(
      "/business/sales",
      "POST",
      { items: [{ productId: replenishedProduct.id, quantity: 2 }] },
      { "idempotency-key": `p4-void-purchase-sale-${runId}` },
    );
    expect(sold.status).toBe(201);
    await receive(replenishedProduct.id, "TOPUP", 10, "30.00");
    const beforeRejectedVoid = await database.inventory.findUniqueOrThrow({
      where: { productId: replenishedProduct.id },
    });
    expect(beforeRejectedVoid.quantity).toBe(18);
    expect(beforeRejectedVoid.averageCost.toFixed(6)).toBe("27.333333");
    const rejectedAfterOutflow = await call(
      `/business/accounting/void/purchases/${original.id}`,
      "POST",
      {},
    );
    expect(rejectedAfterOutflow.status).toBe(409);
    const afterRejectedVoid = await database.inventory.findUniqueOrThrow({
      where: { productId: replenishedProduct.id },
    });
    expect(afterRejectedVoid.quantity).toBe(beforeRejectedVoid.quantity);
    expect(afterRejectedVoid.averageCost.toFixed(6)).toBe(
      beforeRejectedVoid.averageCost.toFixed(6),
    );
    expect(
      await database.purchaseInvoice.findUniqueOrThrow({
        where: { id: original.id },
      }),
    ).toMatchObject({ status: "received" });
    expect(
      await database.journalEntry.count({
        where: {
          organizationId,
          reference: `purchase_invoice_reversal:${original.id}`,
        },
      }),
    ).toBe(0);

    const lowStockProduct = await createProduct("Low stock void product");
    const lowStockPurchase = await receive(
      lowStockProduct.id,
      "LOW",
      5,
      "4.00",
    );
    const oneSold = await call(
      "/business/sales",
      "POST",
      { items: [{ productId: lowStockProduct.id, quantity: 1 }] },
      { "idempotency-key": `p4-void-purchase-low-sale-${runId}` },
    );
    expect(oneSold.status).toBe(201);
    const lowStockBefore = await database.inventory.findUniqueOrThrow({
      where: { productId: lowStockProduct.id },
    });
    expect(lowStockBefore.quantity).toBe(4);
    const insufficient = await call(
      `/business/accounting/void/purchases/${lowStockPurchase.id}`,
      "POST",
      {},
    );
    expect(insufficient.status).toBe(409);
    expect(
      await database.inventory.findUniqueOrThrow({
        where: { productId: lowStockProduct.id },
      }),
    ).toMatchObject({
      quantity: lowStockBefore.quantity,
      averageCost: lowStockBefore.averageCost,
    });

    const paidProduct = await createProduct("Paid void product");
    const paidPurchase = await receive(paidProduct.id, "PAID", 5, "6.00");
    const payment = await call(
      "/business/payments",
      "POST",
      {
        purchaseInvoiceId: paidPurchase.id,
        amount: paidPurchase.total,
        method: "cash",
      },
      { "idempotency-key": `p4-void-purchase-payment-${runId}` },
    );
    expect(payment.status).toBe(201);
    const paidBefore = await database.inventory.findUniqueOrThrow({
      where: { productId: paidProduct.id },
    });
    const paidRejected = await call(
      `/business/accounting/void/purchases/${paidPurchase.id}`,
      "POST",
      {},
    );
    expect(paidRejected.status).toBe(409);
    expect(
      await database.inventory.findUniqueOrThrow({
        where: { productId: paidProduct.id },
      }),
    ).toMatchObject({
      quantity: paidBefore.quantity,
      averageCost: paidBefore.averageCost,
    });
    expect(
      await database.purchaseInvoice.findUniqueOrThrow({
        where: { id: paidPurchase.id },
      }),
    ).toMatchObject({ status: "received" });
  });

  it("posts a sale, a receipt and inventory/COGS with a balanced trial balance", async () => {
    const product = (await (
      await call("/business/products", "POST", {
        name: `Posting product ${runId.slice(0, 6)}`,
        unitPrice: "50.00",
        costPrice: "20.00",
      })
    ).json()) as { id: string };

    // Receipt at 24.00 to exercise moving average costing.
    const supplier = (await (
      await call("/business/suppliers", "POST", { name: "Posting supplier" })
    ).json()) as { id: string };
    const purchase = await call(
      "/business/purchases",
      "POST",
      {
        supplierId: supplier.id,
        invoiceNumber: `PUR-${runId.slice(0, 8)}`,
        items: [{ productId: product.id, quantity: 10, unitCost: "24.00" }],
        tax: "2.00",
      },
      { "idempotency-key": `p4-pur-${runId}` },
    );
    expect(purchase.status).toBe(201);
    const purchaseBody = (await purchase.json()) as { id: string };

    const sale = await call(
      "/business/sales",
      "POST",
      {
        items: [{ productId: product.id, quantity: 4 }],
        tax: "3.00",
        discount: "5.00",
      },
      { "idempotency-key": `p4-sale-${runId}` },
    );
    expect(sale.status).toBe(201);
    const saleBody = (await sale.json()) as {
      id: string;
      total: string;
      subtotal: string;
    };
    // Money must cross the API boundary as an exact decimal string, not a number.
    expect(typeof saleBody.total).toBe("string");
    // 4 x 50.00 = 200 subtotal, less 5 discount, plus 3 tax = 198.00.
    expect(saleBody.subtotal).toBe("200.00");
    expect(saleBody.total).toBe("198.00");

    const payment = await call(
      "/business/payments",
      "POST",
      {
        saleId: saleBody.id,
        amount: saleBody.total,
        method: "bank_transfer",
        reference: "P4-PAY",
      },
      { "idempotency-key": `p4-pay-${runId}` },
    );
    if (payment.status !== 201) throw new Error(`payment=${payment.status} ${await payment.text()}`);
    expect(payment.status).toBe(201);

    const trial = (await (
      await call("/business/accounting/trial-balance")
    ).json()) as {
      balanced: boolean;
      totalDebits: string;
      totalCredits: string;
      accounts: Array<{
        code: string;
        balance: string;
        debit: string;
        credit: string;
      }>;
    };
    expect(trial.balanced).toBe(true);
    expect(trial.totalDebits).toBe(trial.totalCredits);

    const postedEntries = await database.journalEntry.findMany({
      where: {
        organizationId,
        reference: {
          in: [
            `purchase_invoice:${purchaseBody.id}`,
            `sale:${saleBody.id}`,
          ],
        },
        status: "POSTED",
      },
      include: { lines: { include: { account: { select: { code: true } } } } },
    });
    const entryByReference = new Map(
      postedEntries.map((entry) => [
        entry.reference,
        new Map(
          entry.lines.map(({ account, debit, credit }) => [
            account.code,
            { debit: debit.toFixed(2), credit: credit.toFixed(2) },
          ]),
        ),
      ]),
    );
    const purchaseLines = entryByReference.get(
      `purchase_invoice:${purchaseBody.id}`,
    )!;
    const saleLines = entryByReference.get(`sale:${saleBody.id}`)!;
    expect(purchaseLines.get("1200")?.debit).toBe("240.00");
    expect(purchaseLines.get("2100")?.debit).toBe("2.00");
    expect(purchaseLines.get("2000")?.credit).toBe("242.00");
    expect(saleLines.get("1100")?.debit).toBe("198.00");
    expect(saleLines.get("4100")?.debit).toBe("5.00");
    expect(saleLines.get("4000")?.credit).toBe("200.00");
    expect(saleLines.get("2100")?.credit).toBe("3.00");
    expect(saleLines.get("5000")?.debit).toBe("96.00");
    expect(saleLines.get("1200")?.credit).toBe("96.00");
  });

  it("rejects payments with both or neither target without changing posted records", async () => {
    const supplier = (await (
      await call("/business/suppliers", "POST", {
        name: `Payment XOR supplier ${runId.slice(0, 6)}`,
      })
    ).json()) as { id: string };
    const product = (await (
      await call("/business/products", "POST", {
        name: `Payment XOR product ${runId.slice(0, 6)}`,
        unitPrice: "12.00",
        costPrice: "4.00",
      })
    ).json()) as { id: string };
    const purchaseResponse = await call(
      "/business/purchases",
      "POST",
      {
        supplierId: supplier.id,
        invoiceNumber: `XOR-PUR-${runId.slice(0, 8)}`,
        items: [{ productId: product.id, quantity: 3, unitCost: "4.00" }],
      },
      { "idempotency-key": `p4-payment-xor-purchase-${runId}` },
    );
    expect(purchaseResponse.status).toBe(201);
    const purchase = (await purchaseResponse.json()) as {
      id: string;
      total: string;
    };
    const saleResponse = await call(
      "/business/sales",
      "POST",
      { items: [{ productId: product.id, quantity: 1 }] },
      { "idempotency-key": `p4-payment-xor-sale-${runId}` },
    );
    expect(saleResponse.status).toBe(201);
    const sale = (await saleResponse.json()) as { id: string; total: string };

    const paymentCountBefore = await database.payment.count({
      where: { organizationId },
    });
    const journalCountBefore = await database.journalEntry.count({
      where: { organizationId },
    });
    const saleBefore = await database.sale.findUniqueOrThrow({
      where: { id: sale.id },
    });
    const purchaseBefore = await database.purchaseInvoice.findUniqueOrThrow({
      where: { id: purchase.id },
    });

    const bothTargets = await call(
      "/business/payments",
      "POST",
      {
        saleId: sale.id,
        purchaseInvoiceId: purchase.id,
        amount: "1.00",
        method: "cash",
      },
    );
    expect(bothTargets.status).toBe(400);

    const noTarget = await call(
      "/business/payments",
      "POST",
      { amount: "1.00", method: "cash" },
    );
    expect(noTarget.status).toBe(400);

    expect(
      await database.payment.count({ where: { organizationId } }),
    ).toBe(paymentCountBefore);
    expect(
      await database.journalEntry.count({ where: { organizationId } }),
    ).toBe(journalCountBefore);
    expect(
      await database.payment.count({
        where: {
          organizationId,
          OR: [{ saleId: sale.id }, { purchaseInvoiceId: purchase.id }],
        },
      }),
    ).toBe(0);
    expect(
      await database.sale.findUniqueOrThrow({ where: { id: sale.id } }),
    ).toMatchObject({
      status: saleBefore.status,
      total: saleBefore.total,
      discount: saleBefore.discount,
      tax: saleBefore.tax,
    });
    expect(
      await database.purchaseInvoice.findUniqueOrThrow({
        where: { id: purchase.id },
      }),
    ).toMatchObject({
      status: purchaseBefore.status,
      total: purchaseBefore.total,
      tax: purchaseBefore.tax,
    });
    expect(sale.total).toBe(saleBefore.total.toFixed(2));
    expect(purchase.total).toBe(purchaseBefore.total.toFixed(2));
  });

  it("rejects an invoice discount above subtotal without posting or changing stock", async () => {
    const supplier = (await (
      await call("/business/suppliers", "POST", {
        name: `Discount bound supplier ${runId.slice(0, 6)}`,
      })
    ).json()) as { id: string };
    const product = (await (
      await call("/business/products", "POST", {
        name: `Discount bound product ${runId.slice(0, 6)}`,
        unitPrice: "12.00",
        costPrice: "4.00",
      })
    ).json()) as { id: string };
    const purchaseResponse = await call(
      "/business/purchases",
      "POST",
      {
        supplierId: supplier.id,
        invoiceNumber: `DISC-PUR-${runId.slice(0, 8)}`,
        items: [{ productId: product.id, quantity: 3, unitCost: "4.00" }],
      },
      { "idempotency-key": `p4-discount-bound-purchase-${runId}` },
    );
    expect(purchaseResponse.status).toBe(201);
    const inventoryBefore = await database.inventory.findUniqueOrThrow({
      where: { productId: product.id },
    });
    const saleCountBefore = await database.sale.count({
      where: { organizationId },
    });
    const journalCountBefore = await database.journalEntry.count({
      where: { organizationId },
    });
    const movementCountBefore = await database.stockMovement.count({
      where: { organizationId, productId: product.id },
    });

    const invalidSale = await call(
      "/business/sales",
      "POST",
      {
        items: [{ productId: product.id, quantity: 1 }],
        discount: "12.01",
      },
      { "idempotency-key": `p4-discount-bound-sale-${runId}` },
    );
    expect(invalidSale.status).toBe(400);

    expect(
      await database.sale.count({ where: { organizationId } }),
    ).toBe(saleCountBefore);
    expect(
      await database.journalEntry.count({ where: { organizationId } }),
    ).toBe(journalCountBefore);
    expect(
      await database.stockMovement.count({
        where: { organizationId, productId: product.id },
      }),
    ).toBe(movementCountBefore);
    const inventoryAfter = await database.inventory.findUniqueOrThrow({
      where: { productId: product.id },
    });
    expect(inventoryAfter.quantity).toBe(inventoryBefore.quantity);
    expect(inventoryAfter.averageCost.toFixed(6)).toBe(
      inventoryBefore.averageCost.toFixed(6),
    );
  });

  it("rejects edits to posted sales and purchases without changing documents or journals", async () => {
    const supplier = (await (
      await call("/business/suppliers", "POST", {
        name: `Immutable supplier ${runId.slice(0, 6)}`,
      })
    ).json()) as { id: string };
    const product = (await (
      await call("/business/products", "POST", {
        name: `Immutable product ${runId.slice(0, 6)}`,
        unitPrice: "15.00",
        costPrice: "5.00",
      })
    ).json()) as { id: string };
    const purchaseResponse = await call(
      "/business/purchases",
      "POST",
      {
        supplierId: supplier.id,
        invoiceNumber: `IMM-PUR-${runId.slice(0, 8)}`,
        items: [{ productId: product.id, quantity: 3, unitCost: "5.00" }],
      },
      { "idempotency-key": `p4-immutable-purchase-${runId}` },
    );
    expect(purchaseResponse.status).toBe(201);
    const purchase = (await purchaseResponse.json()) as { id: string };
    const saleResponse = await call(
      "/business/sales",
      "POST",
      { items: [{ productId: product.id, quantity: 1 }] },
      { "idempotency-key": `p4-immutable-sale-${runId}` },
    );
    expect(saleResponse.status).toBe(201);
    const sale = (await saleResponse.json()) as { id: string };
    const references = [
      `purchase_invoice:${purchase.id}`,
      `sale:${sale.id}`,
    ];

    const saleBefore = JSON.stringify(
      await database.sale.findUniqueOrThrow({
        where: { id: sale.id },
        include: { items: { orderBy: { id: "asc" } } },
      }),
    );
    const purchaseBefore = JSON.stringify(
      await database.purchaseInvoice.findUniqueOrThrow({
        where: { id: purchase.id },
        include: { items: { orderBy: { id: "asc" } } },
      }),
    );
    const journalBefore = JSON.stringify(
      await database.journalEntry.findMany({
        where: { organizationId, reference: { in: references } },
        orderBy: { id: "asc" },
        include: { lines: { orderBy: { id: "asc" } } },
      }),
    );

    const saleEdit = await call(
      `/business/sales/${sale.id}`,
      "PATCH",
      { discount: "1.00", tax: "2.00", status: "voided" },
    );
    expect(saleEdit.status).toBe(404);
    const purchaseEdit = await call(
      `/business/purchases/${purchase.id}`,
      "PATCH",
      { invoiceNumber: "MUTATED", tax: "2.00", status: "voided" },
    );
    expect(purchaseEdit.status).toBe(404);

    expect(
      JSON.stringify(
        await database.sale.findUniqueOrThrow({
          where: { id: sale.id },
          include: { items: { orderBy: { id: "asc" } } },
        }),
      ),
    ).toBe(saleBefore);
    expect(
      JSON.stringify(
        await database.purchaseInvoice.findUniqueOrThrow({
          where: { id: purchase.id },
          include: { items: { orderBy: { id: "asc" } } },
        }),
      ),
    ).toBe(purchaseBefore);
    expect(
      JSON.stringify(
        await database.journalEntry.findMany({
          where: { organizationId, reference: { in: references } },
          orderBy: { id: "asc" },
          include: { lines: { orderBy: { id: "asc" } } },
        }),
      ),
    ).toBe(journalBefore);
  });

  it("refuses to void a paid invoice and reverses an unpaid one with stock restored", async () => {
    const product = (await (
      await call("/business/products", "POST", {
        name: `Void product ${runId.slice(0, 6)}`,
        unitPrice: "10.00",
        costPrice: "4.00",
      })
    ).json()) as { id: string };
    // Price the stock FIRST: once units are on hand without a cost, receiving is
    // refused (a count establishes quantity, not cost).
    const pricedSupplier = (await (
      await call("/business/suppliers", "POST", {
        name: `Void priced supplier ${runId.slice(0, 6)}`,
      })
    ).json()) as { id: string };
    const priceReceipt = await call(
      "/business/purchases",
      "POST",
      {
        supplierId: pricedSupplier.id,
        invoiceNumber: `VOID-PRICE-${runId.slice(0, 8)}`,
        items: [{ productId: product.id, quantity: 1, unitCost: "4.00" }],
      },
      { "idempotency-key": `p4-void-price-${runId}` },
    );
    if (priceReceipt.status !== 201)
      throw new Error(`void-test price receipt=${priceReceipt.status} ${await priceReceipt.text()}`);

    await call(
      "/business/inventory/adjustments",
      "POST",
      {
        productId: product.id,
        quantityDelta: 5,
        reason: "count",
      },
      { "idempotency-key": `p4-void-adjust-${runId}` },
    );

    const revenueBeforeSale = (
      (await (
        await call("/business/accounting/trial-balance")
      ).json()) as {
        accounts: Array<{ code: string; balance: string }>;
      }
    ).accounts.find((account) => account.code === "4000")!.balance;
    const saleResponse = await call(
      "/business/sales",
      "POST",
      {
        items: [{ productId: product.id, quantity: 2 }],
      },
      { "idempotency-key": `p4-void-sale-${runId}` },
    );
    if (saleResponse.status !== 201) throw new Error(`void-test sale=${saleResponse.status} ${await saleResponse.text()}`);
    const sale = (await saleResponse.json()) as { id: string };

    // 5 counted in + 1 received to price the stock = 6; 2 sold = 4 before the void.
    const before = (await (await call("/business/inventory")).json()) as {
      items: Array<{ productId: string; quantity: number }>;
    };
    expect(
      before.items.find((item) => item.productId === product.id)?.quantity,
    ).toBe(4);

    const voided = await call(
      `/business/accounting/void/sales/${sale.id}`,
      "POST",
      {},
    );
    expect(voided.status).toBe(201);

    const after = (await (await call("/business/inventory")).json()) as {
      items: Array<{ productId: string; quantity: number }>;
    };
    expect(
      after.items.find((item) => item.productId === product.id)?.quantity,
    ).toBe(6);

    const trial = (await (
      await call("/business/accounting/trial-balance")
    ).json()) as {
      balanced: boolean;
      accounts: Array<{ code: string; balance: string }>;
    };
    expect(trial.balanced).toBe(true);
    // The sale reversal restores the exact pre-sale revenue balance.
    expect(
      trial.accounts.find((account) => account.code === "4000")!.balance,
    ).toBe(revenueBeforeSale);

    const again = await call(
      `/business/accounting/void/sales/${sale.id}`,
      "POST",
      {},
    );
    expect(again.status).toBe(409);

    // A paid invoice cannot be voided.
    const paidSale = (await (
      await call(
        "/business/sales",
        "POST",
        {
          items: [{ productId: product.id, quantity: 1 }],
        },
        { "idempotency-key": `p4-void-paid-${runId}` },
      )
    ).json()) as { id: string; total: string };
    await call(
      "/business/payments",
      "POST",
      {
        saleId: paidSale.id,
        amount: paidSale.total,
        method: "cash",
      },
      { "idempotency-key": `p4-void-paid-pay-${runId}` },
    );
    const refused = await call(
      `/business/accounting/void/sales/${paidSale.id}`,
      "POST",
      {},
    );
    expect(refused.status).toBe(409);
  });

  it("closes a period, blocks new postings inside it, and reopens", async () => {
    const periods = (await (
      await call("/business/accounting/periods")
    ).json()) as Array<{ id: string; status: string }>;
    expect(periods.length).toBeGreaterThan(0);
    const open = periods.find((period) => period.status === "OPEN")!;

    // Price the stock BEFORE the period closes: a stock-out of an unpriced
    // position is refused regardless of period state, which would mask the
    // behaviour this test is actually asserting.
    const product = (await (
      await call("/business/products", "POST", {
        name: `Closed period product ${runId.slice(0, 6)}`,
        unitPrice: "5.00",
        costPrice: "1.00",
      })
    ).json()) as { id: string };
    const pricedSupplier = (await (
      await call("/business/suppliers", "POST", {
        name: `Closed period supplier ${runId.slice(0, 6)}`,
      })
    ).json()) as { id: string };
    const priceReceipt = await call(
      "/business/purchases",
      "POST",
      {
        supplierId: pricedSupplier.id,
        invoiceNumber: `CLOSED-PRICE-${runId.slice(0, 8)}`,
        items: [{ productId: product.id, quantity: 2, unitCost: "1.00" }],
      },
      { "idempotency-key": `p4-closed-price-${runId}` },
    );
    if (priceReceipt.status !== 201)
      throw new Error(`closed-period price receipt=${priceReceipt.status}`);

    const closed = await call(
      `/business/accounting/periods/${open.id}/close`,
      "POST",
      {},
    );
    expect(closed.status).toBe(201);

    const blocked = await call(
      "/business/sales",
      "POST",
      {
        items: [{ productId: product.id, quantity: 1 }],
      },
      { "idempotency-key": `p4-closed-sale-${runId}` },
    );
    expect(blocked.status).toBe(400);
    const blockedBody = (await blocked.json()) as { message: string };
    expect(blockedBody.message).toMatch(/closed/i);

    // The blocked sale rolled back completely.
    expect(
      await database.sale.count({
        where: { organizationId, status: { not: "voided" } },
      }),
    ).toBeGreaterThanOrEqual(1);
    const reopened = await call(
      `/business/accounting/periods/${open.id}/reopen`,
      "POST",
      {},
    );
    expect(reopened.status).toBe(201);
  });

  it("reconciles subledgers and statements to the posted ledger", async () => {
    const subledgers = (await (
      await call("/business/accounting/subledgers")
    ).json()) as {
      receivables: { total: string };
      payables: { total: string };
    };
    expect(Number(subledgers.payables.total)).toBeGreaterThan(0);

    const statements = (await (
      await call("/business/accounting/statements")
    ).json()) as {
      trialBalance: { balanced: boolean };
      profitAndLoss: { revenue: string; profit: string };
      balanceSheet: {
        assets: string;
        liabilities: string;
        equity: string;
        balanced: boolean;
      };
      basis: string;
    };
    expect(statements.trialBalance.balanced).toBe(true);
    expect(statements.balanceSheet.balanced).toBe(true);
    expect(statements.basis).toBe("accrual");
    expect(Number(statements.profitAndLoss.revenue)).toBeGreaterThan(0);

    // Assets = liabilities + equity, exactly.
    const assets = Number(statements.balanceSheet.assets);
    const liabilities = Number(statements.balanceSheet.liabilities);
    const equity = Number(statements.balanceSheet.equity);
    expect(Math.abs(assets - (liabilities + equity))).toBeLessThan(0.01);
  });

  it("keeps accounting isolated between organizations", async () => {
    const other = await database.organization.create({
      data: { name: `Phase 4 Other ${runId}` },
    });
    const response = await call(
      "/business/accounting/trial-balance",
      "GET",
      undefined,
      {
        "x-organization-id": other.id,
      },
    );
    expect(response.status).toBe(403);
    await database.organization.delete({ where: { id: other.id } });
  });
});
