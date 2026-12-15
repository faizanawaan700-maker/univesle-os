# UBOS GitHub Actions CI

## Overview

This repository uses GitHub Actions for continuous integration. The workflow is defined in `.github/workflows/ci.yml` and consists of four independently visible jobs:

The workflow runs for pull requests and pushes to `master` or `main` (the current GitHub default branch is `master`). It also supports manual runs through `workflow_dispatch`; the workflow must first exist on the default branch. Hosted execution remains unverified.

## Jobs

### 1. Build and Unit Tests (`build-and-unit`)

- **Runs on**: Ubuntu latest with Node.js 24
- **Purpose**: Compile and run unit tests for the API, database package, and web client
- **Steps**:
  - Checkout code
  - Setup Node.js 24
  - Install dependencies for all packages
  - Prisma validate and generate
  - Build database, API, and web
  - Run unit tests (`npm test`)

### 2. PostgreSQL Integration + Security Tests (`integration`)

- **Runs on**: Ubuntu latest with Node.js 24
- **Provides**: Ephemeral PostgreSQL service container (`postgres:16`)
- **Database**: Creates a fresh `ubos_development` database with `ci-only-password`
- **Never touches** the developer's local `ubos_development` database
- **Steps**:
  - Checkout code
  - Setup Node.js 24
  - Install dependencies
  - Apply committed migrations via `prisma migrate deploy`
  - Run integration tests: `npm run test:integration --prefix apps/api`
  - Run security test suite: `node .github/scripts/verify-security-suite.cjs`

### 3. Phase 9 Script Guards (`phase9-script-guards`)

- **Runs on**: Ubuntu latest
- **Purpose**: Statically verify backup/restore script safeguards without connecting to a database or running database utilities

### 4. Browser Acceptance (Chromium E2E) (`browser`)

- **Runs on**: Ubuntu latest
- **Depends on**: `build-and-unit` job
- **Purpose**: Run Playwright Chromium E2E tests against the running API and web servers
- **Steps**:
  - Checkout code
  - Setup Node.js 24
  - Install dependencies
  - Install Playwright Chromium browser
  - Build API and web clients
  - Verify the dedicated Playwright output directory is unused
  - Run E2E tests: `npx playwright test` from `apps/web`
  - Upload failure artifacts on failure

The CI step checks the output path is unused before Playwright starts. Playwright writes output to a fresh directory under the runner's temporary directory, not the tracked `apps/web/test-results` path. The local PowerShell runner similarly selects and checks a fresh operating-system temporary directory.

## Security Tests

The HTTP smoke script (`verify-security-suite.cjs`) registers authenticated tenants and checks organization-header rejection, an existing foreign-tenant product IDOR while confirming the owner can still read it, owner access, logout revocation, mass assignment, unauthenticated invitation creation, a payment request without organization scope, and generic error leakage. It does not by itself prove non-owner RBAC denial, branch-data isolation, or session expiry. Authenticated API integration tests cover additional denial scenarios, including viewer-denied financial mutations with unchanged payment state, existing foreign-tenant objects, permission denial, branch-access mutation, and expired sessions.

## Database Integration

- Uses an ephemeral PostgreSQL service with `POSTGRES_PASSWORD: ci-only-password`
- Database name: `ubos_development`
- Applies committed migrations via `prisma migrate deploy`
- Preserves:
  - Payment exactly-one-target CHECK constraint
  - All six approved OPS-08 accounting policies
  - Tenant isolation and accounting invariants

## Artifacts

- Playwright test results, traces, and screenshots are saved on failure
- CI uploads from `$RUNNER_TEMP/ubos-playwright-artifacts` with 7-day retention; this avoids Playwright cleanup in tracked paths

## Current Verification Status

No successful GitHub-hosted run has been recorded. The local Phase 9 script guards now check the implemented safety properties directly rather than using file length as a proxy: local-only database targeting, custom-format backups, exclusive archive creation, ACL protection, archive listing, randomized restore targets, and protection of known databases. Local static checks do not prove a real backup/restore drill or hosted CI success.