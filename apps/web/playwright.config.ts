import { defineConfig, devices } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

function getPlaywrightOutputDir(): string {
  const configuredDir = process.env.PLAYWRIGHT_OUTPUT_DIR;
  const outputDir = configuredDir
    ? resolve(configuredDir)
    : mkdtempSync(join(tmpdir(), "ubos-playwright-"));
  const repositoryRoot = resolve(__dirname, "..", "..");
  const relativePath = relative(repositoryRoot, outputDir);
  const isInsideRepository =
    relativePath === "" ||
    (relativePath !== ".." &&
      !relativePath.startsWith(`..${sep}`) &&
      !isAbsolute(relativePath));

  if (isInsideRepository) {
    throw new Error("PLAYWRIGHT_OUTPUT_DIR must be outside the repository.");
  }

  if (
    configuredDir &&
    process.env.PLAYWRIGHT_OUTPUT_DIR_PREFLIGHTED !== "true"
  ) {
    throw new Error(
      "Check PLAYWRIGHT_OUTPUT_DIR is unused before starting Playwright.",
    );
  }
  if (!configuredDir) {
    process.env.PLAYWRIGHT_OUTPUT_DIR = outputDir;
    process.env.PLAYWRIGHT_OUTPUT_DIR_PREFLIGHTED = "true";
  }

  return outputDir;
}

const outputDir = getPlaywrightOutputDir();

/**
 * Browser E2E configuration.
 *
 * Run through `npm run test:e2e` (see `e2e/run-e2e.ps1`), which starts the API on
 * 127.0.0.1:4000 and the web client on 127.0.0.1:3000 and rebuilds the web bundle
 * with `NEXT_PUBLIC_API_URL=http://127.0.0.1:4000`.
 *
 * Both origins use the same hostname, so the API session cookie (SameSite=Lax)
 * is first-party (same site) for the web page.
 */
export default defineConfig({
  testDir: "./e2e",
  outputDir,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3000",
    trace: "retain-on-failure",
    viewport: { width: 1280, height: 900 },
  },
  projects: [{ name: "Chromium", use: { ...devices["Desktop Chrome"] } }],
});
