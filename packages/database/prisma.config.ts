import { defineConfig } from "prisma/config";
import dotenv from "dotenv";
import { resolve } from "node:path";

const localEnv = dotenv.config({
  path: resolve(__dirname, ".env"),
  quiet: true,
});
if (localEnv.error && (localEnv.error as NodeJS.ErrnoException).code !== "ENOENT") {
  throw localEnv.error;
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: process.env.DATABASE_URL ?? "",
    // Used by `prisma migrate diff --from-migrations` and by `migrate dev`.
    // Point it at a disposable verification database; never at a real one.
    shadowDatabaseUrl:
      process.env.SHADOW_DATABASE_URL ??
      (process.env.DATABASE_URL
        ? process.env.DATABASE_URL.replace(/\/[^/]+$/, "/ubos_verify_shadow")
        : ""),
  },
});
