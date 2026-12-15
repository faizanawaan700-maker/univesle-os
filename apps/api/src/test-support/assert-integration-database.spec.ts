import { assertIntegrationDatabase } from "./assert-integration-database";

describe("assertIntegrationDatabase", () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;

  afterEach(() => {
    if (originalDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDatabaseUrl;
    }
  });

  it("allows a loopback ubos_verify database", () => {
    process.env.DATABASE_URL =
      "postgresql://test:test@127.0.0.1:5432/ubos_verify_test_123";

    expect(assertIntegrationDatabase()).toBe("ubos_verify_test_123");
  });

  it("rejects ubos_development", () => {
    process.env.DATABASE_URL =
      "postgresql://test:test@127.0.0.1:5432/ubos_development";

    expect(() => assertIntegrationDatabase()).toThrow(/ubos_development is not permitted/);
  });

  it("rejects non-local databases", () => {
    process.env.DATABASE_URL =
      "postgresql://test:test@db.example.com:5432/ubos_verify_test";

    expect(() => assertIntegrationDatabase()).toThrow(/local ubos_verify_/);
  });

  it("rejects an empty verification suffix", () => {
    process.env.DATABASE_URL =
      "postgresql://test:test@127.0.0.1:5432/ubos_verify_";

    expect(() => assertIntegrationDatabase()).toThrow(/local ubos_verify_/);
  });
});
