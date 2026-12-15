# UBOS Final Release Report

Date: 2026-12-12
Branch: `ci/github-actions` @ `bb61bde` (unchanged — nothing committed or pushed)

> **POST-CLOSURE CORRECTION (read-only integrity check, 2026-12-12).**
> Two statements in the original version of this report were wrong and are
> corrected below: (1) the working tree is far larger than reported — **111
> tracked files modified, 5 staged, ~80 non-generated untracked files**; and
> (2) **three applied migrations and the `averageCost` schema field exist only
> on disk, not in HEAD**. See §J. Nothing was modified to produce this
> correction.

---

## A. Executive verdict

### READY WITH DOCUMENTED LIMITATIONS

The application builds, migrates, tests and runs correctly locally, with
database isolation proven at runtime and a real backup/restore drill completed
against production-shaped data. Three categories remain genuinely open and are
**not** engineering defects that could be closed unilaterally:

1. **Hosted CI is NOT VERIFIED** — the workflow does not exist on the remote.
2. **Branch architecture is BLOCKED on owner decisions** that change financial
   results.
3. **Backup encryption / RPO / RTO are OWNER DECISIONS.**

It is not called READY because #1–#3 are material and none has been satisfied.

---

## B. Repository integrity

|        | Initial                     | Final               |
| ------ | --------------------------- | ------------------- |
| Branch | `ci/github-actions`         | `ci/github-actions` |
| HEAD   | `bb61bde`                   | `bb61bde`           |
| Remote | `origin/master` = `bb61bde` | unchanged           |

**Note:** the brief's stated baseline (`master` @ `5ca8250`) does **not** exist in
this checkout. `git rev-parse 5ca8250` fails, and this branch has a single
commit. The report describes the repository actually present.

### Created

| File                                                  | Purpose                                                |
| ----------------------------------------------------- | ------------------------------------------------------ |
| `docs/BRANCH-ARCHITECTURE.md`                         | Hybrid model spec + ownership matrix + owner decisions |
| `docs/BACKUP-RESTORE-POLICY.md`                       | Backup policy, drill evidence, owner decisions         |
| `docs/FINAL-RELEASE-REPORT.md`                        | This report                                            |
| `apps/api/src/ai-audit-integrity.integration.spec.ts` | Append-only audit regression test                      |
| `apps/web/e2e/accessibility.spec.ts`                  | Keyboard/focus/ARIA acceptance                         |
| `apps/web/e2e/assistant-module.spec.ts`               | AI module acceptance                                   |
| `apps/web/e2e/run-isolated-e2e.ps1`                   | Isolated E2E runner                                    |
| `apps/web/e2e/start-isolated-e2e.ps1`                 | Isolated server starter                                |

### Modified

| File                                                 | Change                                                                                                                              |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api/src/ai/ai.service.ts`                      | Approval no longer mutates the creation audit record; status derived from events; `inventory_value` uses locked moving-average cost |
| `apps/api/src/operations/operations.service.ts`      | 6 writes now tenant-scoped atomically (`where: { id, organizationId }`)                                                             |
| `apps/api/src/operations/operations.service.spec.ts` | Assertion strengthened to require tenant predicate                                                                                  |
| `apps/api/src/phase1.integration.spec.ts`            | Added cross-tenant update denial test for 4 resources                                                                               |
| `apps/web/src/app/advanced-business-modules.tsx`     | AI assistant panel                                                                                                                  |
| `apps/web/src/app/business-operations.tsx`           | Assistant tab wiring                                                                                                                |
| `apps/web/src/app/globals.css`                       | Assistant styles; `align-items: end` → `flex-end`                                                                                   |
| `apps/web/src/components/SpatialAppShell.tsx`        | Removed dangling `aria-labelledby`                                                                                                  |
| `apps/web/src/components/WorkspaceHeader.tsx`        | Removed dead navigation button                                                                                                      |
| `apps/web/next.config.ts`                            | Env-controlled `distDir` for isolated builds                                                                                        |
| `apps/web/e2e/auth-test.spec.ts`                     | Now genuinely tests invalid-credential login                                                                                        |
| `apps/web/package.json`                              | `test:e2e:isolated` script                                                                                                          |
| `packages/database/prisma/schema.prisma`             | _(pre-existing working-tree change, preserved)_                                                                                     |
| `scripts/pg-restore-verify-phase9.ps1`               | Verification now **fails** on empty/broken restore                                                                                  |
| `.gitignore`                                         | Added `*.log`, `.next-e2e/`, test-results, backups                                                                                  |
| `docs/CLIENT-HANDOFF.md`                             | Reconciled branch + backup/restore + AI status                                                                                      |

### Removed

| File      | Reason                                                            |
| --------- | ----------------------------------------------------------------- |
| `api.log` | Contained a full database connection string (credential exposure) |

No user work was deleted. `git reset` / `git clean` were never used.

---

## C. Security and secrets

### Credential exposure investigation

- **Found:** `api.log` (untracked) contained a full `postgresql://user:pass@host/db` string.
- **Not committed:** `git ls-files --error-unmatch api.log` failed ⇒ never in history.
- **Action:** file deleted; `*.log` added to `.gitignore` so a future `git add .` cannot commit it.
- **Residual risk:** the credential existed in plaintext on local disk. If that
  database user is shared or reused outside localhost, **rotation is advisable**
  (owner action). It cannot be ruled out from the repository alone.
- **Scan after cleanup:** no connection strings remain in any untracked file
  except synthetic fixtures in `assert-integration-database.spec.ts`
  (`postgres:secret@` test literals) and documented local placeholders in
  `.env.example` / CI service blocks.

### Fixes implemented

1. **Append-only audit violation (High).** AI approval rewrote the original
   `ai.proposal_created` audit row. This was the _only_ `auditLog.update` in the
   codebase; every other audit path is create-only. Approval is now a new
   `ai.proposal_approved` event and current status is derived on read.
   Proven by `ai-audit-integrity.integration.spec.ts`, which asserts the
   creation row is **byte-identical** before and after approval.
2. **Tenant predicate hardening (Medium).** Six `update({ where: { id } })`
   writes relied on a prior read for isolation (TOCTOU-shaped). They now carry
   `organizationId` in the write itself.

### Tests executed

| Check                                    | Result                   |
| ---------------------------------------- | ------------------------ |
| Live HTTP security suite (9 checks)      | **9/9 passed, exit 0**   |
| Cross-tenant update denial (4 resources) | **passed**               |
| AI audit append-only integrity           | **passed**               |
| `npm test` (root)                        | **89/89 passed, exit 0** |

---

## D. Branch architecture

**Owner direction: Option C (Hybrid) — approved. Implementation: BLOCKED.**

| Finding                                                                            | Evidence                      |
| ---------------------------------------------------------------------------------- | ----------------------------- |
| Only `branchId` in schema is on `BranchAccess`                                     | schema scan                   |
| No `branchId` on Inventory/StockMovement/Sale/PurchaseInvoice/Payment/JournalEntry | schema scan                   |
| Inventory pooled: one row per product per org                                      | `Inventory.productId @unique` |
| No stock-transfer model                                                            | schema scan                   |

Branch ownership cannot be implemented without changing financial results, so
**no migration was created** — adding nullable `branchId` columns with no
approved backfill policy would be unverifiable drift.

**Owner decisions required:** O-1 pooled average-cost split · O-2 retroactive
attribution · O-3 transfer valuation · O-4 branch P&L · O-5 journal attribution
· O-6 payment attribution · O-7 branch-manager permissions.
Full matrix in `docs/BRANCH-ARCHITECTURE.md`.

OPS-08 remains intact: 2100 tax, 4100 discount, immutability, VOIDED+reversal,
XOR payment target, moving weighted-average, accrual basis.

---

## E. Backup and restore

**Local drill: COMPLETED and VERIFIED.** Details in `docs/BACKUP-RESTORE-POLICY.md`.

| Measurement      | Value                                        |
| ---------------- | -------------------------------------------- |
| Backup           | 1.8 s · 1,314,048 bytes · `pg_restore -l` OK |
| Restore          | 3.3 s (drill 1) · 2.8 s (drill 2, hardened)  |
| Restored         | 33 tables · 45,372 rows · 15 migrations      |
| Counts vs source | 1761/1477/135 — exact                        |
| Data fingerprint | `2d1d4256…` — identical before/after         |
| Source untouched | verified                                     |

**Encryption: NOT IMPLEMENTED** (NTFS ACL only). **RPO/RTO: not agreed**
(measured ~3 s is not a commitment). Off-host destination, retention, monitoring
and encryption key custody are **owner decisions B-1…B-7**.

---

## F. Testing evidence

| Area                       | Command                                          | Result                                         | Exit | Status           |
| -------------------------- | ------------------------------------------------ | ---------------------------------------------- | ---- | ---------------- |
| DB package build           | `npm run build --prefix packages/database`       | ok                                             | 0    | VERIFIED         |
| API build                  | `npm run build --prefix apps/api`                | ok                                             | 0    | VERIFIED         |
| API typecheck              | `npx tsc -p tsconfig.json --noEmit`              | ok                                             | 0    | VERIFIED         |
| API unit                   | `npm test --prefix apps/api`                     | 89/89                                          | 0    | VERIFIED         |
| API integration            | `npm run test:integration --prefix apps/api`     | 51/51 (8 suites)                               | 0    | VERIFIED         |
| Root test                  | `npm test`                                       | 89/89 (16 suites)                              | 0    | VERIFIED         |
| Security (live HTTP)       | `node .github/scripts/verify-security-suite.cjs` | 9/9                                            | 0    | VERIFIED         |
| Prisma validate            | `npx prisma validate`                            | valid                                          | 0    | VERIFIED         |
| Web typecheck              | `npx tsc --noEmit`                               | ok                                             | 0    | VERIFIED         |
| Web build (4000)           | `npm run build`                                  | compiled, 0 warnings                           | 0    | VERIFIED         |
| Web build (isolated, 4001) | `NEXT_DIST_DIR=.next-e2e npm run build`          | compiled                                       | 0    | VERIFIED         |
| Playwright E2E             | `playwright.cmd test` (3001/4001)                | 36 passed, 0 failed, 0 skipped                 | 0    | VERIFIED         |
| DB isolation               | `SELECT current_database()` via `@ubos/database` | `ubos_verify_5ca8250138b7`                     | —    | VERIFIED         |
| Bundle API URL             | grep `.next-e2e` chunks                          | `:4001`×4, `:4000`×0                           | —    | VERIFIED         |
| Migrations                 | `prisma migrate status`                          | 15/15, no drift                                | —    | VERIFIED         |
| Hosted CI                  | GitHub Actions                                   | `.github/` absent on `origin/master` (0 files) | —    | **NOT VERIFIED** |
| Restore drill              | `pg-restore-verify-phase9.ps1`                   | two successful drills                          | 0    | VERIFIED (local) |

---

## G. Remaining blockers

| ID      | Blocker                                                                                                                                          | Severity           | Why open                                                                               | Action required                               | Owner approval | Blocks release             |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------ | -------------------------------------------------------------------------------------- | --------------------------------------------- | -------------- | -------------------------- |
| **R-1** | Hosted CI never executed                                                                                                                         | High               | `.github/workflows/ci.yml` is untracked; remote `master` has no `.github`              | Commit + push the workflow, then inspect runs | **Yes**        | **Yes**                    |
| **R-2** | Branch architecture unimplemented                                                                                                                | Medium             | Requires financial/historical policy (O-1…O-7)                                         | Answer O-1…O-7                                | **Yes**        | No (documented limitation) |
| **R-3** | Backup not encrypted; no off-host copy; no RPO/RTO                                                                                               | High (operational) | Key custody + objectives undefined (B-1…B-7)                                           | Decide B-1…B-7                                | **Yes**        | **Yes** for production DR  |
| **R-4** | Database credential appeared in local `api.log`                                                                                                  | Medium             | Cannot determine if user is shared from repo alone                                     | Rotate if shared; confirm scope               | **Yes**        | No, but review             |
| **R-5** | Debug/scratch artifacts at repo root (`verify-db.js`, `test-api.js`, stray `'      if (input.categoryId…` file, `*.bat` runners, `*.mjs` probes) | Low                | Not created by this task; deleting untracked user files is prohibited without approval | Owner confirms which are disposable           | **Yes**        | No                         |

---

## H. Final classification

**IMPLEMENTED** — audit append-only fix, event-derived status, tenant-scoped
writes, AI assistant panel, accessibility fixes, restore verification hardening,
`distDir` isolation, `.gitignore` hardening, `BRANCH-ARCHITECTURE.md`,
`BACKUP-RESTORE-POLICY.md`.

**VERIFIED** — 89 unit, 51 integration, 9 security, 36 Playwright, both builds,
both typechecks, Prisma validate, migration consistency, runtime DB identity,
bundle URL isolation, two restore drills.

**BLOCKED** — hosted CI (no workflow on remote; push unapproved); branch schema
migration (owner financial policy).

**OWNER DECISION REQUIRED** — R-1 (approve push), R-2 (O-1…O-7), R-3 (B-1…B-7),
R-4 (credential rotation scope), R-5 (delete approval).

**NOT VERIFIED** — hosted GitHub Actions execution; production deployment;
encrypted-backup recovery; multi-branch financial reporting.

---

## I. Final recommendation

**Safely usable now:** the application can be run and demonstrated locally on
3000/4000 against `ubos_development`, with isolated testing on 3001/4001 against
`ubos_verify_*`. All automated suites pass.

**Must remain disabled:** branch-scoped financial or inventory reporting (no
model exists); any workflow that assumes encrypted or off-host backups; any
claim that hosted CI is green.

**Before production release, in order:**

1. Owner approves committing and pushing `.github/` so hosted CI can run, then a
   green hosted run is inspected (**R-1**).
2. Owner decides backup encryption, off-host destination, retention and RPO/RTO,
   then an encrypted restore drill is repeated (**R-3**).
3. Owner answers O-1…O-7 before any branch schema migration (**R-2**).
4. Confirm whether the exposed DB credential is shared; rotate if so (**R-4**).
5. Owner confirms disposable scratch files for cleanup (**R-5**).

Nothing in this report is a substitute for those five decisions.

---

## J. Post-closure integrity check (2026-12-12, read-only)

### J.1 Exact final Git state

| Item | Value |
|---|---|
| Branch | `ci/github-actions` |
| HEAD | `bb61bde041ff969fc8fbf83d15412524bfcaf687` |
| `origin/master` | `bb61bde…` (identical — nothing pushed) |
| Reflog | 2 entries only: initial commit + branch checkout. **No commits by this task.** |
| `git diff --shortstat` | **111 files changed, 16,063 insertions(+), 2,588 deletions(−)** |
| `git diff --cached --shortstat` | **5 files changed, 513 insertions(+)** |
| Staged files | `.github/scripts/verify-security-suite.cjs`, `.github/workflows/ci.yml`, `apps/api/src/common/setup-integration-database.ts`, `apps/api/src/operations/security.controller.spec.ts`, `docs/GITHUB-ACTIONS-CI.md` |
| Deletions staged | probe scripts (`diag-server.js`, `probe-*.js`, `*-probe.mjs`, `e2e/*debug*.mjs`, Playwright traces) — pre-existing, not performed by this task |

**Correction:** the original report described the working tree as a short list.
It is actually **111 modified + 5 staged + ~80 non-generated untracked files**.
No files were deleted or staged by this verification.

### J.2 Material discrepancy — uncommitted schema and migrations

| Finding | Evidence | Impact |
|---|---|---|
| **15 migrations on disk, 12 in HEAD** | 3 dirs untracked | A fresh clone cannot reproduce the schema |
| `20261118000000_phase8_webhook_secret_encryption` | untracked | Webhook secret encryption is runtime-only |
| `20261206000000_inventory_moving_average` | untracked | OPS-08 moving-average cost has no committed migration |
| `20261207000000_inventory_average_cost_precision` | untracked | Precision fix is runtime-only |
| `Inventory.averageCost` **absent from HEAD** schema | `git show HEAD:...schema.prisma` | OPS-08 §7 is implemented only in the working tree |

These are **pre-existing untracked user work** (dated 2026-11-18 … 2026-12-07),
preserved untouched. They must be committed before any release tag, or a deploy
from HEAD will ship a database the application cannot use.

### J.3 Claims re-verified against captured logs

| Claim | Verdict | Basis |
|---|---|---|
| API unit 89/89 | **CONFIRMED (captured)** | `Tests: 89 passed` in `ci-unit.log` |
| API integration 51/51 | **CONFIRMED (captured)** | `Tests: 51 passed` in `ci-int.log` |
| Security HTTP 9/9 | **CONFIRMED (captured)** | `Results: 9 passed, 0 failed` in `ci-sec.log` |
| Playwright 36 passed | **CONFIRMED (captured)** | `36 passed` in `ci-pw.log` |
| Restore drills 2 successful | **CONFIRMED (captured)** | `restore-out.log`, `restore-out2.log` both `completed successfully` |
| `api.log` absent | **CONFIRMED** | `Test-Path api.log` → absent |
| Tracked logs free of credentials | **CONFIRMED** | 4 tracked `.log` files scanned: no connection string, no secret variable names |
| 4 migrations = no drift in isolated DB | **CONFIRMED** | runtime `current_database()` = `ubos_verify_…`; 15/15 applied |
| OPS-08 intact | **CONFIRMED** | `2100`/`4100` in ledger, `Payment_exactly_one_target_check`, `MOVING_AVERAGE` in migration |
| Hosted CI | **NOT VERIFIED** | `.github/workflows/ci.yml` is **staged, not committed**; `origin/master` has zero `.github` files |

### J.4 Confirmed statuses

- **Hybrid branch implementation: BLOCKED — OWNER POLICY DETAILS REQUIRED** (O-1…O-7).
- **Backup encryption and key custody: OWNER DECISION REQUIRED** (B-1…B-7).
- **Hosted GitHub Actions: NOT VERIFIED.**
- **Production release: NOT APPROVED.**

### J.5 Read-only guarantee

No source file was modified for this check beyond this report's own correction
section. No file was deleted, staged, committed, pushed or deployed. No database
was written, migrated or dropped; only `SELECT`/listing queries were issued and
the drill databases were already removed before this check.
