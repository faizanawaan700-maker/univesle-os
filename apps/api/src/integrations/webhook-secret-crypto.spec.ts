import { randomBytes } from "node:crypto";
import {
  decryptWebhookSecret,
  encryptWebhookSecret,
  validateProductionWebhookSecretEncryptionKey,
} from "./webhook-secret-crypto";

describe("webhook secret encryption", () => {
  const originalKey = process.env.WEBHOOK_SECRET_ENCRYPTION_KEY;
  const originalNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    process.env.NODE_ENV = "production";
    process.env.WEBHOOK_SECRET_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  });

  afterAll(() => {
    if (originalKey === undefined) delete process.env.WEBHOOK_SECRET_ENCRYPTION_KEY;
    else process.env.WEBHOOK_SECRET_ENCRYPTION_KEY = originalKey;
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  });

  it("round-trips a secret and never stores it in plaintext", () => {
    const secret = "whsec-plain-value";
    const stored = encryptWebhookSecret(secret);
    expect(stored).not.toContain(secret);
    expect(stored.startsWith("enc:v1:")).toBe(true);
    expect(decryptWebhookSecret(stored)).toBe(secret);
  });

  it("uses a fresh IV so identical secrets produce different ciphertexts", () => {
    expect(encryptWebhookSecret("same")).not.toBe(encryptWebhookSecret("same"));
  });

  it("rejects tampered ciphertext", () => {
    const stored = encryptWebhookSecret("secret-value");
    const [prefixAndIv, tag, data] = stored.split(".");
    const flipped = data.slice(0, -2) + (data.slice(-2) === "AA" ? "BB" : "AA");
    expect(decryptWebhookSecret(`${prefixAndIv}.${tag}.${flipped}`)).toBeUndefined();
  });

  it("fails closed on legacy plaintext values", () => {
    expect(decryptWebhookSecret("legacy-plaintext-secret")).toBeUndefined();
  });

  it("rejects a missing production encryption key", () => {
    delete process.env.WEBHOOK_SECRET_ENCRYPTION_KEY;
    expect(() => validateProductionWebhookSecretEncryptionKey()).toThrow(
      "WEBHOOK_SECRET_ENCRYPTION_KEY is not configured.",
    );
  });

  it("rejects malformed production encryption key encoding", () => {
    process.env.WEBHOOK_SECRET_ENCRYPTION_KEY = "not-a-base64-key!";
    expect(() => validateProductionWebhookSecretEncryptionKey()).toThrow(
      "must be valid base64 encoding",
    );
  });

  it("rejects a wrong-length production encryption key", () => {
    process.env.WEBHOOK_SECRET_ENCRYPTION_KEY = randomBytes(16).toString("base64");
    expect(() => validateProductionWebhookSecretEncryptionKey()).toThrow(
      "must be 32 bytes",
    );
  });

  it("accepts a valid production encryption key", () => {
    process.env.WEBHOOK_SECRET_ENCRYPTION_KEY = randomBytes(32).toString(
      "base64",
    );
    expect(() => validateProductionWebhookSecretEncryptionKey()).not.toThrow();
  });
});
