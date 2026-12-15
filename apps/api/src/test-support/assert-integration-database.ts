const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
const VERIFICATION_DATABASE_PATTERN = /^ubos_verify_[a-z0-9][a-z0-9_]*$/;
const MAX_DATABASE_NAME_LENGTH = 63;

export function assertIntegrationDatabase(): string {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("Set DATABASE_URL to a dedicated local ubos_verify_* PostgreSQL database.");
  }

  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error("DATABASE_URL must be a valid PostgreSQL connection URL.");
  }

  let databaseName: string;
  try {
    databaseName = decodeURIComponent(url.pathname.slice(1));
  } catch {
    throw new Error("DATABASE_URL must contain a valid database name.");
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !LOCAL_HOSTS.has(hostname) ||
    databaseName.length > MAX_DATABASE_NAME_LENGTH ||
    !VERIFICATION_DATABASE_PATTERN.test(databaseName)
  ) {
    throw new Error(
      "Integration tests require a local ubos_verify_* PostgreSQL database; ubos_development is not permitted.",
    );
  }

  return databaseName;
}
