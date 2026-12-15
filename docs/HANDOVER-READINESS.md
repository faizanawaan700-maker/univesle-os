# UBOS — Handover Readiness & Final Verdict

Date: 2026-12-12 · Branch `ci/github-actions` · HEAD `bb61bde` (unmodified)

## VERDICT

## READY FOR CONTROLLED HANDOVER WITH DOCUMENTED LIMITATIONS

The application builds, migrates, starts, is functionally exercised in a real
browser, enforces financial rules and tenant isolation, and has a proven
backup/restore path. It is **not** "production ready" because three material
items remain outside engineering control.

---

## 1. Defects found and fixed in this pass

| #   | Defect                                                                                                                                                 | Severity | File                                            | Fix                                                                                                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 1   | Moving-average costing substituted `product.costPrice` whenever the stored average was zero **while stock existed**, silently corrupting cost and COGS | **High** | `apps/api/src/operations/operations.service.ts` | Basis is the prior on-hand value; the incoming unit cost is used only when on-hand quantity is zero |
| 2   | Purchase receipt updated `product` with `where: { id }` (no tenant predicate)                                                                          | Medium   | same file                                       | `where: { id, organizationId }`                                                                     |
| 3   | `prisma.config.ts` had no `shadowDatabaseUrl`, so `migrate diff`/`migrate dev` could not verify drift                                                  | Medium   | `packages/database/prisma.config.ts`            | Optional `SHADOW_DATABASE_URL` defaulting to a disposable `ubos_verify_shadow`                      |
| 4   | `.env.example` omitted `NEXT_PUBLIC_API_URL`, a production-required variable                                                                           | Medium   | `.env.example`                                  | Added, with build-time and fail-closed notes                                                        |

### Proof the costing fix is real (not just applied)

A regression test seeds 10 units at average cost **0.00** with a stale
`costPrice` of **999.00**, then receives 10 units at 5.00 and asserts the
average is **2.50**.

- With the fix → `2.50` (pass)
- With the old code temporarily restored → **`502.00`** (fail)

So the test genuinely detects the defect rather than merely describing it.

---

## 2. Verification evidence (all commands executed)

| Area                       | Command                                                         | Result                                                                            | Exit  |
| -------------------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------- | ----- |
| Prisma drift               | `prisma migrate diff --from-migrations --to-schema --exit-code` | **No difference detected**                                                        | 0     |
| Migration status           | `prisma migrate status`                                         | 15/15 applied, **up to date**                                                     | 0     |
| API typecheck              | `npx tsc -p tsconfig.json --noEmit`                             | clean                                                                             | 0     |
| API build                  | `npm run build --prefix apps/api`                               | ok                                                                                | 0     |
| DB build                   | `npm run build --prefix packages/database`                      | ok                                                                                | 0     |
| API unit                   | `npm test --prefix apps/api`                                    | **89/89** (16 suites)                                                             | 0     |
| API integration            | `npm run test:integration --prefix apps/api`                    | **52/52** (8 suites)                                                              | 0     |
| Security (live HTTP)       | `node .github/scripts/verify-security-suite.cjs`                | **9/9**                                                                           | 0     |
| Web typecheck              | `npx tsc --noEmit`                                              | clean                                                                             | 0     |
| Web build                  | `npm run build`                                                 | compiled, 0 warnings                                                              | 0     |
| Playwright E2E (3001/4001) | `playwright.cmd test`                                           | **36 passed, 0 failed, 0 skipped**                                                | 0     |
| Backup                     | `scripts/pg-backup-phase9.ps1`                                  | 1,314,048 bytes, integrity OK                                                     | 0     |
| Restore drill              | `scripts/pg-restore-verify-phase9.ps1`                          | 33 tables, 45,372 rows, 15 migrations                                             | 0     |
| Restore integrity          | row counts restored vs source                                   | **1761/1477/135/15 = 1761/1477/135/15**                                           | 0     |
| Prod fails closed (no key) | `NODE_ENV=production node dist/main.js`                         | `Missing required production environment variable: WEBHOOK_SECRET_ENCRYPTION_KEY` | **1** |
| Prod fails closed (dev DB) | same, with `ubos_development`                                   | `DATABASE_URL must not point to ubos_development`                                 | **1** |
| Runtime DB identity        | `SELECT current_database()` via `@ubos/database`                | `ubos_verify_5ca8250138b7`                                                        | —     |

Isolation: during E2E only **4001/3001** were bound; 3000/4000 stayed free.
Normal ports and the normal `.next` build were never touched.

---

## 3. Financial integrity (OPS-08) — preserved and verified

| Rule                                        | Status                                                            |
| ------------------------------------------- | ----------------------------------------------------------------- |
| Tax → account 2100                          | VERIFIED (`ledger.service.ts`, passing integration tests)         |
| Discount → 4100, capped at subtotal         | VERIFIED                                                          |
| Posted documents immutable                  | VERIFIED                                                          |
| VOIDED + reversal                           | VERIFIED                                                          |
| Unpaid-only void, stock restored            | VERIFIED (void tests)                                             |
| Payment `saleId XOR purchaseInvoiceId`      | VERIFIED (DB CHECK constraint `Payment_exactly_one_target_check`) |
| Moving weighted average                     | VERIFIED, **and corrected** (defect #1)                           |
| Accrual: sale → receivable, payment settles | VERIFIED                                                          |

---

## 4. Backup / restore

Local drill passed twice; the script now fails on an empty or unreadable
restore and on zero applied migrations. Restored counts matched the source
exactly.

**Archives are plaintext** (NTFS ACL only). Encryption, off-host destination,
retention and RPO/RTO remain **OWNER DECISION REQUIRED (B-1…B-7)**.

---

## 5. Remaining blockers

| ID      | Item                                                                                                    | Severity   | Status                                      | Action                                                                                                                                         | Owner                     |
| ------- | ------------------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| **H-1** | Three migrations + `schema.prisma` changes are **untracked**. A clean clone cannot reproduce the schema | **High**   | OPEN                                        | Commit `phase8_webhook_secret_encryption`, `inventory_moving_average`, `inventory_average_cost_precision`, `schema.prisma`, `prisma.config.ts` | **Yes** (commit ≈ deploy) |
| **H-2** | Hosted GitHub Actions never executed; workflow is staged, remote has none                               | High       | **NOT VERIFIED**                            | Commit + push, then inspect runs                                                                                                               | **Yes** (push)            |
| **H-3** | Backup key custody, off-host destination, RPO/RTO (encryption mechanism is now implemented and locally verified — AES-256 GPG pipeline) | High (ops) | **OWNER DECISION REQUIRED**                 | Decide B-1, B-3…B-7 (B-2 encryption mechanism: GPG AES-256 implemented 2026-12-15; key custody still owner)                                    | **Yes**                   |
| **H-4** | Hybrid branch architecture (branch-owned stock, transfers, branch P&L)                                  | Medium     | **BLOCKED — OWNER POLICY DETAILS REQUIRED** | Answer O-1…O-7                                                                                                                                 | **Yes**                   |
| **H-5** | Database credential appeared in a local `api.log` (never committed; file deleted)                       | Medium     | OPEN                                        | Confirm whether that user is shared; rotate if so                                                                                              | **Yes**                   |
| **H-6** | ~80 non-generated debug/scratch files at repo root                                                      | Low        | OPEN                                        | Confirm disposable before deletion                                                                                                             | **Yes**                   |

H-1 is the single most important handover action: **without it, a deploy from a
clean checkout ships a database the application cannot use.**

---

## 6. Deliverables produced

| #   | Deliverable                                   | File                                  |
| --- | --------------------------------------------- | ------------------------------------- |
| 1   | Verified working application                  | this repo                             |
| 2   | Schema + migration package (needs H-1 commit) | `packages/database/prisma`            |
| 3   | Env template, no secrets                      | `.env.example`                        |
| 4   | Backup/restore instructions                   | `docs/BACKUP-RESTORE-POLICY.md`       |
| 5   | Deployment & startup instructions             | `docs/COMPANY-HANDOVER-GUIDE.md` §3–4 |
| 6   | Admin & user access instructions              | `docs/COMPANY-HANDOVER-GUIDE.md` §5   |
| 7   | Known limitations & owner decisions           | `docs/COMPANY-HANDOVER-GUIDE.md` §9   |
| 8   | Test evidence with commands and exit codes    | §2 of this document                   |
| 9   | Company handover guide                        | `docs/COMPANY-HANDOVER-GUIDE.md`      |
| 10  | Release readiness verdict                     | §VERDICT above                        |

---

## 7. What must not be claimed at handover

- That branch-level inventory, transfers or branch P&L exist — they do not.
- That backups are encrypted off-host or automated — the encrypted GPG pipeline is locally verified, but key custody, off-host storage and RPO/RTO are undecided.
- That CI is green — it has never run.
- That the system is multi-currency or has period close — it has neither.
