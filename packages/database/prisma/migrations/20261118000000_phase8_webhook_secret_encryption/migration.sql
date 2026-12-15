-- Phase 8 security fix: webhook secrets are stored encrypted (AES-256-GCM,
-- prefix "enc:v1:"), which is longer than the previous VARCHAR(128).
-- Forward-only. Rows still holding plaintext cannot be decrypted, so they are
-- deactivated; the organization must rotate its secret to resume ingestion.

-- AlterTable
ALTER TABLE "WebhookEndpoint" ALTER COLUMN "secret" TYPE TEXT;

-- Deactivate legacy plaintext secrets so they fail closed.
UPDATE "WebhookEndpoint"
SET "isActive" = false
WHERE "secret" NOT LIKE 'enc:v1:%';
