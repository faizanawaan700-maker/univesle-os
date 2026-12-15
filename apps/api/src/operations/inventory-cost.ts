import { ConflictException } from "@nestjs/common";
import { Prisma } from "@ubos/database";

/**
 * Authoritative inventory unit-cost resolution (OPS-08 costing policy).
 *
 * The only cost of record is the maintained moving weighted average
 * (`Inventory.averageCost`). No approved valuation-status field exists, so the
 * state is derived from the two values that actually do exist.
 *
 *  1. `averageCost` non-zero            -> `VALUED` (the average is the cost)
 *  2. `quantity > 0` and `averageCost = 0` -> `VALUATION_UNKNOWN`
 *     Positive quantity does NOT prove the stock was free. It means no receipt
 *     has ever priced this row (for example a quantity-only adjustment), so the
 *     cost is unknown and a stock-out must fail closed.
 *  3. `quantity = 0` and `averageCost = 0` -> `EMPTY` (nothing on hand)
 *
 * `Product.costPrice` is never substituted for an unknown average: it mirrors
 * the last receipt price and is only meaningful when there is no stock at all.
 */
export type InventoryValuationStatus = "VALUED" | "VALUATION_UNKNOWN" | "EMPTY";

export function inventoryValuationStatus(input: {
  quantity: number;
  averageCost: Prisma.Decimal | string | number;
}): InventoryValuationStatus {
  const storedAverage = new Prisma.Decimal(input.averageCost);
  if (!storedAverage.isZero()) return "VALUED";
  return input.quantity > 0 ? "VALUATION_UNKNOWN" : "EMPTY";
}

/**
 * Unit cost for an inventory OUTFLOW (sale issue, adjustment-out, transfer-out).
 *
 * Throws when on-hand stock has no established cost, so a stock-out can never
 * silently recognise zero or substituted COGS. Callers run inside a
transaction,
 * so the throw rolls back every document, journal and quantity write.
 */
export function resolveInventoryUnitCost(input: {
  quantity: number;
  averageCost: Prisma.Decimal | string | number;
  productCostPrice: Prisma.Decimal | string | number;
  productName?: string;
}): Prisma.Decimal {
  const status = inventoryValuationStatus(input);
  if (status === "VALUATION_UNKNOWN") {
    const label = input.productName ? ` for ${input.productName}` : "";
    throw new ConflictException(
      `Inventory valuation is outstanding${label}: on-hand stock has no established average cost. ` +
        "Record a purchase receipt that prices this stock before issuing it.",
    );
  }
  if (status === "VALUED") {
    return new Prisma.Decimal(input.averageCost);
  }
  return new Prisma.Decimal(input.productCostPrice);
}

/**
 * Unit cost for a VALUATION read (never throws). Returns `null` when stock is on
 * hand but unpriced, so reports can show it as outstanding rather than present
 * a fabricated amount.
 */
export function resolveInventoryReportingCost(input: {
  quantity: number;
  averageCost: Prisma.Decimal | string | number;
}): Prisma.Decimal | null {
  if (inventoryValuationStatus(input) === "VALUED") {
    return new Prisma.Decimal(input.averageCost);
  }
  return input.quantity === 0 ? new Prisma.Decimal(0) : null;
}

/** Basis label reported to callers, so a valuation can never be mislabelled. */
export const INVENTORY_VALUATION_BASIS = "moving_weighted_average" as const;
