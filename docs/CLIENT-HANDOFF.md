# UBOS Client Handoff

Evidence captured on 2026-12-07 from branch `ci/github-actions`, HEAD
`bb61bde041ff969fc8fbf83d15412524bfcaf687`. This is a local engineering
handoff, not production approval. OPS-08 and the database schema were not
changed in this closure.

## Current release-closure verification (2026-12-07)

| Check | Command/context | Result |
|---|---|---|
| Database package build | `npm run build` in an isolated monorepo-shaped copy; generated files stayed in that copy | Exit 0. |
| API TypeScript | `npm exec -- tsc --noEmit -p tsconfig.build.json` from `apps/api`, build metadata redirected to temp | Exit 0. |
| API production build | `npm exec -- nest build` in an isolated API copy | Exit 0; `dist/main.js` produced in the copy. |
| API unit/security tests | `npm test --prefix apps/api` from the real repository | Exit 0; 15 suites, 85/85 tests. |
| Web TypeScript | `npm exec -- tsc --noEmit -p tsconfig.json` from `apps/web`, build metadata redirected to temp | Exit 0. |
| Next.js production build | `npm run build` in an isolated web copy, configured for API port 4001 | Exit 0; Next.js 15.5.29. |
| Prisma validation/status | `npm exec -- prisma validate --schema prisma/schema.prisma`; `npm exec -- prisma migrate status --schema prisma/schema.prisma` from `packages/database` | Both exit 0; schema valid and all 15 migrations applied to the configured local `ubos_development`. |
| CI workflow and backup/restore guards | PyYAML parse plus exact `phase9-script-guards` shell steps from `.github/workflows/ci.yml` via Git Bash | Exit 0; manual trigger and four jobs parsed, all six guard steps passed. |
| API integration tests, HTTP security suite, Playwright | Not run in this phase | BLOCKED: no approved isolated test database is available; the existing API process's database identity cannot be proven. Running fixture-writing suites against the configured development database could alter data. |
| Hosted GitHub Actions | `gh workflow list --repo faizanawaan700-maker/univesle-os --limit 20` | Exit 0 with no workflows listed; no hosted run is verified. |

Earlier integration, HTTP security, and Playwright results below are historical
evidence from the prior closure, not reruns from this phase.

## Local setup

Requirements: Node.js 20.19+, 22.12+, or 24+; npm; PostgreSQL 14+.

1. Start a local PostgreSQL service and use a dedicated local database named
   `ubos_development`.
2. Copy `packages/database/.env.example` to `packages/database/.env` and set
   `DATABASE_URL`. The Prisma CLI reads this file. The API runtime separately
   reads `apps/api/.env`; set the same `DATABASE_URL` there, or export it in
   the API process. Keep both files private and untracked.
3. Install and build:

   ```powershell
   npm install --prefix packages/database
   npm run build --prefix packages/database
   npm install --prefix apps/api --install-links
   npm install --prefix apps/web
   npm run build --prefix apps/api
   npm run build --prefix apps/web
   ```

4. Apply committed migrations to the intended local database:

   ```powershell
   npm run migrate:deploy --prefix packages/database
   ```

   The local database checked for this handoff reported all 15 migrations
   applied. Production migration execution was not performed.
5. In separate terminals, start the API and web client:

   ```powershell
   $env:FRONTEND_ORIGIN = 'http://127.0.0.1:3000'
   npm run dev:api
   ```

   ```powershell
   $env:NEXT_PUBLIC_API_URL = 'http://127.0.0.1:4000'
   npm run dev:web
   ```

   The API defaults to `127.0.0.1:4000`; Next.js defaults to port `3000`.
   The configured frontend origin must match the browser origin.

### Environment variable names

Never put values or secrets in source control or handoff reports.

- Production API required: `DATABASE_URL`, `FRONTEND_ORIGIN`,
  `NEXT_PUBLIC_API_URL`, `WEBHOOK_SECRET_ENCRYPTION_KEY`, `NODE_ENV`.
- Runtime/network options: `API_HOST`, `API_PORT`, `COOKIE_DOMAIN`,
  `COOKIE_SAME_SITE`, `TRUST_PROXY_HOPS`.
- Optional lifetimes: `SESSION_TTL_DAYS`, `INVITATION_TTL_DAYS`.
- Optional same-origin web proxy: `API_PROXY_TARGET`,
  `NEXT_PUBLIC_API_SAME_ORIGIN`.
- Test-runner only: `API_BASE_URL`, `PLAYWRIGHT_BASE_URL`,
  `PLAYWRIGHT_OUTPUT_DIR`, `PLAYWRIGHT_OUTPUT_DIR_PREFLIGHTED`.

The webhook encryption key must be configured using the format required by the
API validator. Do not copy a test key into a deployed environment.

## Authentication and organizations

- Registration creates a user, an organization, an owner role and permissions,
  an initial membership, and a session.
- The organization selector can create and switch organizations. API requests
  use `X-Organization-Id`; server-side membership checks remain authoritative.
- Team invitations expose an acceptance link in the UI. Acceptance requires
  the invitee to set a password and sign in. Email delivery is not implemented.
- `SameSite=Lax` is the default session-cookie policy. Cross-site
  `SameSite=None` requires production HTTPS.

## Module acceptance matrix

These are actual UI/API slices and selected browser checks, not a declaration
that every workflow in each module is complete. All modules below remain
**PARTIAL**.

| Module | Implemented UI/API and verified journey | Remaining gap |
|---|---|---|
| Overview | Authenticated dashboard uses the persisted summary API; registration/login and dashboard landing are covered. | Limited drill-down and operational alert workflows. |
| Products | Catalog UI and API support listing, create/update, archive/restore; browser create/list and pagination checks pass. | Browser acceptance does not cover the full edit/archive/restore lifecycle. |
| Inventory | Persisted inventory, stock adjustment and movement history; browser checks adjustment, sales/purchases movements and pagination. | No warehouse or branch ownership model. |
| Customers | Create/list/update UI and API; browser creates and edits a customer. | Full lifecycle and edge-case acceptance is incomplete. |
| Suppliers | Create/list/update UI and API; browser purchase journey uses supplier data. | Independent supplier-management lifecycle is not fully browser-verified. |
| Sales | Invoice creation/details, stock movements and payments; browser multi-line sale and invoice reconciliation pass. | UI correction/void/reversal journey is not fully covered. |
| Purchases | Purchase receiving/details and supplier selection; browser multi-line purchase journey passes. | UI void/restock correction journey is not fully covered. |
| Payments | Persisted payment listing and creation; browser records referenced sale and supplier payments; API enforces the single-target rule. | Broader reconciliation and payment lifecycle acceptance remains incomplete. |
| Analytics | Read-only UI consumes persisted organization metrics; browser reconciles sales and inventory to created records. | Not a complete analytics suite or profit-and-loss report. |
| Audit History | Read-only UI shows persisted organization audit events and filters; browser verifies product history and tenant-scoped filters. | No audit mutation workflow (by design); broader acceptance remains limited. |
| Branches | Branch directory UI/API supports create and rename; browser journey passes. | Branches do not own sales, inventory, payments or accounting records. |
| Accounting | UI displays posted journals and a balanced accrual-basis trial balance; API provides additional accounting endpoints. | UI is read-only; posting/period-management workflows are not complete in the browser. |
| Team and Permissions | UI creates a limited role and invitation; acceptance and denied member mutation are browser-tested. | Full member/role lifecycle and permission-management acceptance is incomplete. |

Organization creation/switching and invitation acceptance have selected browser
coverage. The AI assistant now has a user-facing panel (read-only answers plus
draft proposals) with browser acceptance in `e2e/assistant-module.spec.ts`;
proposal approval is audited and never executes a financial write.

## Branch ownership: HYBRID DIRECTION APPROVED, IMPLEMENTATION BLOCKED

**Updated 2026-12-12.** The owner selected **Option C (Hybrid)**: branch-owned
inventory and branch-attributed operations, with a consolidated organization
ledger. The approved direction and the full data-ownership matrix are in
`docs/BRANCH-ARCHITECTURE.md`.

Verified current state: `Branch` and `BranchAccess` exist, but the **only**
`branchId` in the schema is on `BranchAccess`. `Sale`, `PurchaseInvoice`,
`Inventory`, `StockMovement`, `Payment`, and `JournalEntry` still have no
`branchId`, inventory is one pooled row per product per organization
(`Inventory.productId @unique`), and no stock-transfer model exists.

Implementing branch ownership is **blocked on owner decisions** that change
financial results or historical meaning: splitting the pooled weighted-average
cost (O-1), retroactive historical attribution (O-2), transfer valuation (O-3),
branch P&L definition (O-4), journal attribution (O-5) and payment attribution
(O-6). No migration has been created, because adding nullable `branchId` columns
without an approved backfill policy would introduce unverifiable schema drift.

## Branch ownership: owner decision required

`Branch` and `BranchAccess` exist. `Sale`, `PurchaseInvoice`, `Inventory`,
`StockMovement`, `Payment`, and `JournalEntry` have no `branchId`. Current
business queries and accounting are organization-scoped; branch membership
does not establish branch ownership of those records.

The owner must choose among:

1. **Organization-wide operations:** keep records and moving weighted-average
   cost pooled per product across the organization. This preserves current
   behavior but cannot support branch-specific stock or financial reporting.
2. **Branch-isolated operations:** assign operational records and inventory to
   branches and calculate weighted average per branch. This requires transfer
   rules, branch-aware authorization, accounting attribution, and a historical
   allocation policy.
3. **Hybrid:** branch-level inventory with a consolidated organization ledger
   and optional branch dimensions. This still requires transfer, allocation,
   authorization and reporting policies.

No historical branch allocation can be inferred safely from the current
records. A future migration must be additive, initially allow unresolved
ownership, and only enforce required branch assignment after the owner approves
the backfill policy. Do not introduce branch filters before that decision.

## Backup/restore: local drill COMPLETED, production policy still gated

**Updated 2026-12-12.** A real isolated restore drill was executed and passed.
See `docs/BACKUP-RESTORE-POLICY.md` for the full policy and evidence.

Measured: backup 1.8 s (1,314,048 bytes), restore 3.3 s (and 2.8 s with harder
checks) into a fresh `ubos_verify_*` database; 33 tables, 45,372 rows, 15 applied
migrations; restored user/org/sale counts and the data fingerprint matched the
source exactly, and the source was byte-identical before and after the drill.

The restore script was hardened: it now fails when the restored table count,
row count, or applied-migration count is empty or non-numeric, so a truncated
restore can no longer pass.

The archive is still **not encrypted** (NTFS ACL only), lives inside the
repository tree, and no RPO/RTO has been agreed. Encryption, an off-host
destination, retention and RPO/RTO remain **owner decisions**.

Before a drill, the owner must approve:

- An encrypted destination outside the database host and repository, the
  encryption mechanism, access list, and retention period. The current backup
  script must not be run as-is for this requirement.
- The local PostgreSQL instance and confirmation that the source is exactly
  `ubos_development`.
- The `ubos_verify_*` retention period and explicit cleanup authority.
- Recovery point/time objectives (RPO/RTO), currently unagreed.

After approval, the safe drill is: write an encrypted custom-format backup to
the approved destination; verify nonzero size, ACL, and `pg_restore -l`; restore
only into a newly generated, unused local `ubos_verify_*` database; validate
schema and that all foreign keys are validated; compare exact source/restored
counts for `Organization`, `Sale`, `Payment`, and `StockMovement`, sales totals,
and applied `_prisma_migrations` versions. Preserve the verification database
until separately approved cleanup targets that exact drill-created name. Do
not use production data or infrastructure.

The 2026-11-08 result used an older helper and is not proof of a Phase 9 drill.
The 2026-11-13 Phase 9 record met backup creation only; restore criteria remain
unverified.

## CI/CD status

`.github/workflows/ci.yml` defines `build-and-unit`, `integration`,
`phase9-script-guards`, and `browser`. It runs for pull requests and pushes to
`master`/`main` and supports manual runs through `workflow_dispatch` once the
workflow exists on the default branch. The current branch is not published to
GitHub, and hosted CI was **not verified**.

After owner approval, publish `ci/github-actions` and open a pull request to
`master` to trigger the existing pull-request workflow. No push or PR was made
for this handoff.

The Phase 9 CI guard shell assertions passed locally. This is static safeguard
verification only, not a backup/restore drill.

## Verification evidence

All commands below were run locally against the current source or a fresh
isolated build copy. Isolated builds avoid overwriting existing generated
outputs in the worktree.

| Check | Command/context | Result |
|---|---|---|
| Database package build | `npm run build --prefix packages/database` in an isolated monorepo-shaped copy | Exit 0; Prisma Client 7.10.1 generated and TypeScript build passed. |
| API TypeScript | `npm exec -- tsc --noEmit -p tsconfig.build.json` from `apps/api` | Exit 0. |
| API production build | `npm exec -- nest build` in isolated API copy, without the temporary verification config | Exit 0; `dist/main.js` created. |
| API unit/security tests | `npm test` from `apps/api` | Exit 0; 15 suites, 85/85 tests. |
| API integration tests | `npm run test:integration -- --detectOpenHandles` from `apps/api` | Exit 0; 7 suites, 49/49 tests; no open-handle warning. |
| HTTP security suite | `node .github/scripts/verify-security-suite.cjs` against isolated API `127.0.0.1:4001` | Exit 0; 9/9 assertions. |
| Web TypeScript | `npm exec -- tsc --noEmit -p tsconfig.json` from `apps/web` | Exit 0. |
| Next.js production build | `npm run build` in isolated web copy, built for API `127.0.0.1:4001` | Exit 0; Next.js 15.5.29. |
| Playwright full suite | `playwright.cmd test` with `PLAYWRIGHT_BASE_URL=127.0.0.1:3001` and `API_BASE_URL=127.0.0.1:4001` | Exit 0; 30/30 tests, including 7/7 module journeys and responsive checks at 375, 390, 768, 1024 and 1440 px. |
| Phase 9 script guards | Exact workflow shell assertions via Git Bash | Exit 0. |
| Prisma validation/status | `npx prisma validate --schema prisma/schema.prisma`; `npx prisma migrate status --schema prisma/schema.prisma` from `packages/database` | Both exit 0; schema valid, 15 migrations applied. |

An initial database-package build in a package-only temporary directory exited 1
because that harness omitted the repository-level `tsconfig.base.json`. The
build was rerun in a monorepo-shaped isolated copy with that shared config and
passed; no application defect or worktree change resulted from the first
attempt.

The integration/security/browser tests create uniquely named local fixtures;
they were not removed by database reset or destructive cleanup. In particular,
the HTTP security suite added test records to the local development database.

### Default-port test incident requiring owner review

A preliminary Playwright process was launched without isolated URL overrides.
It contacted pre-existing listeners on `127.0.0.1:3000` (PID 38784) and
`127.0.0.1:4000` (PID 16044), which predated that process. The first two
registration tests passed and created synthetic users/organizations named
`Cookie E2E Workspace` and `Test Org`. The runner was then stopped; the default
services were not stopped or reconfigured; the registration requests changed
their application data. Their backing database was not inspected, so its
identity and whether it is an approved test database remain unknown. No cleanup
was attempted, and the stopped run has no final exit code. The owner must
identify the target database and review these generated fixtures before
authorizing any cleanup.

The latest read-only process inspection identified port 3000 as this workspace's
`next start -H 127.0.0.1` process. Port 4000 runs `node dist/main.js`, but its
parent process had exited and its working directory/runtime environment could
not be established. The API `.env` file points to local `ubos_development`,
but a process-level override cannot be ruled out; no established PostgreSQL
socket owned by these processes was observed. No HTTP requests or business
record queries were made during this inspection. The backing database identity
therefore remains unverified.

## Git preservation inventory

At handoff: branch `ci/github-actions`, HEAD
`bb61bde041ff969fc8fbf83d15412524bfcaf687`; 43 tracked deletions, 212 untracked
paths (including this handoff), 5 staged paths, 108 unstaged paths, and 65
modified-status rows. The pre-existing deletions, untracked paths, and staged
changes were preserved. The known task-created
`apps/api/tsconfig.verify.build.json` was removed only after a standard isolated
Nest build passed without it. The prior closure changed `README.md`; this
closure updated `.github/workflows/ci.yml`, `docs/GITHUB-ACTIONS-CI.md`, and
this handoff. No runtime source, schema, OPS-08 policy, commit, push, or
deployment was changed.
