# UBOS — Release Handover (14 December 2026)

Scope: a **controlled pilot / restricted demonstration**. Not a production deployment.
Every claim below was produced by executing the stated command in this working tree.

---

## 1. What was changed in this release candidate

| File                                                          | Change                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api/src/operations/inventory-cost.ts`                   | **Corrected valuation rule**: a zero average cost with on-hand stock is now `VALUATION_UNKNOWN`, not "verified zero". Adds `inventoryValuationStatus()`, a fail-closed `resolveInventoryUnitCost()`, and a non-throwing `resolveInventoryReportingCost()`. |
| `apps/api/src/operations/operations.service.ts`               | `averageUnitCost()` passes the product name and no longer substitutes `Product.costPrice` for unknown cost. **Adjustment-out** now fails closed on unpriced stock.                                                                                         |
| `apps/api/src/operations/analytics.service.ts`                | Inventory valuation reports unpriced stock separately (`valuationComplete`, `unpricedUnits`) instead of presenting a fabricated amount.                                                                                                                    |
| `apps/api/src/phase4.integration.spec.ts`, `phase1`, `phase9` | Tests updated to the safe rule; new coverage for sale rejection, adjustment-out rejection, atomic rollback, and analytics treatment.                                                                                                                       |

### The rule, in plain terms

- **Cost known** → the moving weighted average is used. Sales post COGS normally.
- **Stock on hand but no cost ever established** → the position is _unpriced_. Sales and stock reductions are **refused** (HTTP 409) and nothing is written.
- **Nothing on hand** → nothing to value; a sale cannot occur.
- **`Product.costPrice` is never used to price an issue.** It mirrors the last receipt price and would silently misstate COGS.

> **A purchase receipt no longer silently absorbs unpriced stock.** If 100 units
> are on hand with no established cost and 10 more are received at 500.00, the
> receipt is **refused (409)**. Blending would have produced 45.45 across all 110
> units — a fabricated valuation for goods whose cost was never known. The
> unpriced balance must be resolved before it can be added to.

---

## 2. Verified results (executed in this tree)

| Check                            | Command                                          | Result                      | Exit  |
| -------------------------------- | ------------------------------------------------ | --------------------------- | ----- |
| API typecheck                    | `npx tsc -p tsconfig.json --noEmit`              | clean                       | **0** |
| DB package build                 | `npm run build --prefix packages/database`       | ok                          | **0** |
| API build                        | `npm run build --prefix apps/api`                | ok                          | **0** |
| API unit                         | `npm test --prefix apps/api`                     | **89 / 89**                 | **0** |
| API integration                  | `npm run test:integration --prefix apps/api`     | **68 / 68** (10 suites)     | **0** |
| Security (live HTTP)             | `node .github/scripts/verify-security-suite.cjs` | **9 / 9**                   | **0** |
| Web typecheck                    | `npx tsc --noEmit`                               | clean                       | **0** |
| Web build                        | `npm run build`                                  | compiled                    | **0** |
| Isolated E2E build               | `NEXT_DIST_DIR=.next-e2e npm run build`          | compiled                    | **0** |
| Built artifact contains new rule | `dist/operations/inventory-cost.js`              | `VALUATION_UNKNOWN` present | —     |
| Playwright E2E                   | `playwright.cmd test` (3001/4001)                | see §8                      | —     |

Database used for integration tests: `ubos_verify_5ca8250138b7` (identity confirmed via `SELECT current_database()`).

---

## 3. Required runtime configuration

Copy `.env.example` to `.env` and set:

| Variable                        | Required          | Notes                                                    |
| ------------------------------- | ----------------- | -------------------------------------------------------- |
| `DATABASE_URL`                  | Yes               | PostgreSQL. Never commit it.                             |
| `FRONTEND_ORIGIN`               | Yes               | e.g. `http://localhost:3000`                             |
| `NEXT_PUBLIC_API_URL`           | Yes (build time)  | Inlined into the web bundle — **rebuild after changing** |
| `WEBHOOK_SECRET_ENCRYPTION_KEY` | Yes in production | 32 random bytes, base64                                  |
| `API_PORT`                      | No (default 4000) |                                                          |
| `SESSION_TTL_DAYS`              | No (default 7)    | 1–30                                                     |

**Production fails closed.** With `NODE_ENV=production` the API refuses to start if any required variable is missing, or if `DATABASE_URL` contains `ubos_development`. Both paths were executed and returned exit 1.

---

## 4. Build and startup

```powershell
npm install --prefix packages/database
npm install --prefix apps/api --install-links
npm install --prefix apps/web

npm run build --prefix packages/database
npm run build --prefix apps/api
npm run build --prefix apps/web

npm run start --prefix apps/api     # 127.0.0.1:4000
npm run start --prefix apps/web -- -H 127.0.0.1 -p 3000
```

### Production checks executed in this tree

| Check | Result |
|---|---|\n| Fails closed with no `WEBHOOK_SECRET_ENCRYPTION_KEY` | **exit 1**, `Missing required production environment variable` |
| Fails closed with a development `DATABASE_URL` | **exit 1**, `must not point to ubos_development` |
| Migration status | **15/15 applied**, up to date |
| Backup | created and verified |
| Isolated restore | **exit 0** — 33 tables, 45,372 rows, 15 migrations |
| Plain-HTTP cookie | `secure` is **false** outside production; production must run HTTPS (see below) |
| Health | `/auth/me` returns 401 when signed out — a liveness probe, not a data probe |

**HTTPS:** `COOKIE_SAME_SITE=none` throws unless `NODE_ENV=production` (secure cookie). A production deployment **must** terminate TLS; this has not been exercised here and is **NOT VERIFIED**.

---

## 5. Authentication and organization setup

1. Open the web app → **Create your workspace**.
2. Enter name, organization, email, password (**min 12 characters**). The first user becomes **Owner** with all permissions.
3. Add people via **Team and Permissions → Invite a team member**. The one-time link is shown **once**.
4. Sessions: HttpOnly cookie `ubos_session`; signing out deletes the server-side session immediately.

---

## 6. Migrations

**Schema is current in this working tree**: 15 migrations applied, `prisma migrate status` reports up to date, and `migrate diff` reports **no drift**.

> **Important:** three migration directories and the matching `schema.prisma` changes exist **only in the working tree**, not in HEAD. A clean clone of HEAD cannot reproduce this schema. See §9.

---

## 7. Backup and restore

```powershell
powershell -NoProfile -File scripts/pg-backup-phase9.ps1
$env:DATABASE_URL="postgresql://user:pass@127.0.0.1:5432/ubos_development"
powershell -NoProfile -File scripts/pg-restore-verify-phase9.ps1 -ArchivePath backups\<file>.backup
```

Guards: local host only, source must be exactly `ubos_development`, restore always targets a fresh `ubos_verify_*` database, protected names refused, and the script **fails** when the restored table/row/migration count is zero or unreadable.

**Plaintext pipeline archives (`*.backup`) are NOT encrypted** — NTFS ACLs only. Do not treat them as safe for off-host storage.

**Encrypted pipeline (verified 2026-12-15):** `scripts/pg-backup-encrypted.ps1` → `scripts/pg-restore-encrypted.ps1` produces an OpenPGP AES-256 symmetric archive (`backups\backup_ubos_development_<ts>_<guid>.backup.gpg`) with no plaintext dump ever on disk. The full drill passed against `ubos_development`: fresh isolated restore (`ubos_restore_*`), 11 integrity tables / 5,980 rows reconciled, 6 Inventory columns → **PASS**; wrong key rejected → **PASS**; tampered archive rejected → **PASS**. Four PowerShell 5.1 defects that had prevented the encrypted scripts from running at all were fixed (see `docs/BACKUP-RESTORE-POLICY.md`). Off-host destination, key custody, retention and RPO/RTO remain owner decisions (B-1…B-7).

---

## 8. Known limitations

1. **Zero-average inventory is now blocked from sale.** This is intentional and safe, but it means any product stocked only by a count adjustment must receive a purchase receipt before it can be sold. Expect this to surface immediately in a demo on pre-existing data.
2. **Branch-level inventory is not implemented.** Stock is pooled per `(organization, product)`. Option C is approved as direction but has **no schema support**: no `branchId` on inventory/sales/purchases/movements, no transfer model, no branch authorisation.
3. **No FX support.** `currencyCode` is display-only; there is no functional-currency field, so IAS 21 cannot be met for foreign-currency inventory.
4. **Lower of cost and NRV is not implemented** (IAS 2.9).
5. **Historical COGS**: 26 sales on unpriced stock were costed at `Product.costPrice` (5.00/unit) by an earlier build. Those journals are posted and **must not be edited**. Reconciliation is required; restatement is an **OWNER DECISION**.
6. **Hosted CI has never run.** `.github/workflows/ci.yml` is staged locally; the remote has no workflow.
7. Accounting UI is read-only; no period close, manual journal, or bank reconciliation.

---

## 9. Unresolved owner decisions

| ID            | Decision                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------ |
| **D-1**       | Multiple physical locations per branch? (branch-only vs branch+warehouse)                  |
| **D-2**       | How existing pooled inventory is adopted into branches (needs an approved opening balance) |
| **D-3**       | Classify the 44 existing zero-cost rows — they are now **blocked from sale**               |
| **D-4**       | Restate or accept the 26 historical sales costed at 5.00                                   |
| **OD-1**      | Opening valuation counterpart account                                                      |
| **OD-2/OD-3** | Finance Owner role and approval threshold                                                  |
| **OD-4**      | Mandatory physical count                                                                   |
| **OD-5/OD-6** | FX and fractional-quantity scope                                                           |
| **OD-7**      | Overwriting a non-zero average cost                                                        |

**OPS-08 and Hybrid Option C were not reopened or modified.**

---

## 10. What is safe to demonstrate

- Registration, sign-in, sign-out, session handling.
- Organizations and switching.
- Products create/edit/archive; inventory adjustments and movement history.
- Customers, suppliers.
- **Purchase → receipt → weighted average → sale → COGS → payment** (the core financial journey).
- Accounting trial balance and posted journals.
- Audit history, team/invitations, branches (directory only), analytics.

## 11. What must NOT be advertised

- Branch-level stock, transfers, or branch P&L — **not implemented**.
- Multi-currency inventory.
- **Off-site**, **scheduled** or **key-managed** backups — the encrypted GPG pipeline is locally verified only (off-host destination, key custody and RPO/RTO are still owner decisions B-1…B-7).
- Green hosted CI.
- Any claim of IFRS/statutory compliance.
- Production deployment readiness.

---

## 12. Verdict

**READY WITH RESTRICTIONS** — for a controlled pilot whose scope is §10.

Two conditions remain for any pilot:

1. Pre-existing zero-cost inventory will reject sales **and receipts** until priced. If the demo uses existing data, price it first or use fresh products.
2. Financial figures for the 26 historical sales are known-imprecise (D-4).

**Condition 3 closed (2026-12-15):** the release file set in `docs/RELEASE-MANIFEST.md` is now **committed** (`88829d7`, follow-ups `2ed3f44` and the handover-verdict commit) — a clean clone of HEAD reproduces the schema (three migrations + `Inventory.averageCost` + `WebhookSecret` `@db.Text`) and the unpriced-inventory rule. Post-commit checks executed in this tree: `prisma migrate diff` → no difference (exit 0), database build → exit 0, API build → exit 0, API unit tests **16 suites / 89 tests passed**, API integration tests **10 suites / 68 tests passed** (against the isolated `ubos_verify_*` database), web typecheck → exit 0. Not pushed to the remote — that is an owner action (H-2).

Not verified: production deployment, hosted CI, branch inventory, HTTPS cookie behaviour.

**Isolated-snapshot build (verified 2026-12-15):** the previously unverified clean-snapshot build was completed by running `scripts/release-snapshot-verify-v3.ps1` steps manually (the earlier failure was a tool timeout, not a project defect). All three packages installed from lockfiles and built cleanly from a copy outside the source tree: `npm ci` + `prisma generate` + `tsc` (database), `npm ci` + `nest build` (API), `npm ci` + `next build` (web) — all exit 0. The verifier script itself had one defect, now fixed: its `prisma_client` artifact check pointed at `packages/database/node_modules/.prisma/client/index.js`, but this schema generates to `src/generated/client` (`output = "../src/generated/client"`), so a successful build would have failed the check. The check now targets `packages/database/src/generated/client/client.ts`; all four artifacts (database dist, generated Prisma client, API dist, web `.next/BUILD_ID`) are present in the snapshot.
