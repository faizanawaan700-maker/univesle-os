import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const PREFIX = "enc:v1:";
const IV_BYTES = 12;
const KEY_BYTES = 32;

function encryptionKey(): Buffer {
  const raw = process.env.WEBHOOK_SECRET_ENCRYPTION_KEY?.trim();
  if (!raw) throw new Error("WEBHOOK_SECRET_ENCRYPTION_KEY is not configured.");
  if (
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
      raw,
    )
  ) {
    throw new Error(
      "WEBHOOK_SECRET_ENCRYPTION_KEY must be valid base64 encoding.",
    );
  }
  const key = Buffer.from(raw, "base64");
  if (key.length !== KEY_BYTES || key.toString("base64") !== raw) {
    throw new Error("WEBHOOK_SECRET_ENCRYPTION_KEY must be 32 bytes, base64 encoded.");
  }
  return key;
}

export function validateProductionWebhookSecretEncryptionKey(): void {
  if (process.env.NODE_ENV !== "production") return;
  encryptionKey();
}

export function encryptWebhookSecret(plaintext: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString("base64url")}.${tag.toString("base64url")}.${ciphertext.toString("base64url")}`;
}

/** Returns undefined for legacy or malformed values so verification fails closed. */
export function decryptWebhookSecret(stored: string): string | undefined {
  if (!stored.startsWith(PREFIX)) return undefined;
  const [ivPart, tagPart, dataPart] = stored.slice(PREFIX.length).split(".");
  if (!ivPart || !tagPart || !dataPart) return undefined;
  try {
    const decipher = createDecipheriv(ALGORITHM, encryptionKey(), Buffer.from(ivPart, "base64url"));
    decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(dataPart, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return undefined;
  }
}
