-- Widen maintained unit costs to preserve moving-average precision while
-- retaining the existing integer range. Existing values are preserved.
ALTER TABLE "Inventory"
ALTER COLUMN "averageCost" TYPE DECIMAL(18,6);
