-- Add additive maintained moving-weighted-average cost per inventory row.
ALTER TABLE "Inventory"
ADD COLUMN "averageCost" DECIMAL(14,2) NOT NULL DEFAULT 0;

-- Backfill existing stock with the product's recorded cost. This is an explicit
-- opening-cost approximation for pre-policy records; no historical data is
-- rewritten beyond the new additive field.
UPDATE "Inventory" AS i
SET "averageCost" = p."costPrice"
FROM "Product" AS p
WHERE i."productId" = p."id";
