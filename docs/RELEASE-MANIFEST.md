# UBOS — Release File Manifest

Exact, dependency-complete file set required to reproduce the verified
application state from a clean checkout. Nothing else is required; nothing here
may be omitted.

Generated: 2026-12-12 · base commit `bb61bde`

---

## 1. Must be committed (currently NOT in HEAD)

Without these, a clean clone produces a database the application cannot use.

### 1.1 Database migrations (3, untracked)

| Path                                                                                                | Why                                                              |
| --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `packages/database/prisma/migrations/20261118000000_phase8_webhook_secret_encryption/migration.sql` | Widens `WebhookEndpoint.secret` to `Text` for ciphertext storage |
| `packages/database/prisma/migrations/20261206000000_inventory_moving_average/migration.sql`         | Adds `Inventory.averageCost` (OPS-08 §7)                         |
| `packages/database/prisma/migrations/20261207000000_inventory_average_cost_precision/migration.sql` | Sets `averageCost` precision to `Decimal(18,6)`                  |

### 1.2 Schema and Prisma configuration (modified)

| Path                                     | Change in working tree                                                                               |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `packages/database/prisma/schema.prisma` | `Inventory.averageCost Decimal @default(0) @db.Decimal(18,6)`; `WebhookEndpoint.secret` → `@db.Text` |
| `packages/database/prisma.config.ts`     | Optional `shadowDatabaseUrl` for drift verification                                                  |

### 1.3 Generated Prisma client (tracked, must be regenerated after schema commit)

| Path                                                           | Note                                                                                         |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `packages/database/src/generated/client/**` (40 tracked files) | Regenerate with `npx prisma generate`; commit the result so a clone needs no generation step |

---

## 2. Must be committed (application code, currently modified)

| Path                                                  | Change                                                                                                     |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `apps/api/src/operations/operations.service.ts`       | Zero-cost semantics in `averageUnitCost`; tenant-scoped product write; purchase receipt average-cost basis |
| `apps/api/src/operations/analytics.service.ts`        | Valuation uses shared `resolveInventoryUnitCost`                                                           |
| `apps/api/src/operations/inventory-cost.ts`           | **New** shared cost-resolution rule                                                                        |
| `apps/api/src/ai/ai.service.ts`                       | Append-only approval; event-derived status; `inventory_value` on moving average                            |
| `apps/api/src/operations/operations.service.spec.ts`  | Tenant-predicate assertion                                                                                 |
| `apps/api/src/phase1.integration.spec.ts`             | Cross-tenant update denial                                                                                 |
| `apps/api/src/phase4.integration.spec.ts`             | Zero-cost, COGS, analytics, rollback, multi-product tests                                                  |
| `apps/api/src/ai-audit-integrity.integration.spec.ts` | **New** append-only audit proof                                                                            |
| `apps/api/src/unpriced-receipt.integration.spec.ts`   | **New (untracked)** — 100 unknown + 10 @ 500 must not blend to 45.45; guarded receipt                        |
| `apps/api/src/void-pending.integration.spec.ts`       | **New (untracked)** — void keeps valuation honest; concurrent stock-out race                               |
| `apps/api/src/phase9.integration.spec.ts`             | Priced-stock fixture for the outbox journey                                                                |

## 3. Must be committed (web)

| Path                                                          | Change                               |
| ------------------------------------------------------------- | ------------------------------------ |
| `apps/web/next.config.ts`                                     | Env-controlled `distDir`             |
| `apps/web/src/app/advanced-business-modules.tsx`              | AI assistant panel                   |
| `apps/web/src/app/business-operations.tsx`                    | Assistant tab                        |
| `apps/web/src/app/globals.css`                                | Assistant styles; `flex-end` fix     |
| `apps/web/src/components/SpatialAppShell.tsx`                 | Dangling `aria-labelledby` removed   |
| `apps/web/src/components/WorkspaceHeader.tsx`                 | Dead nav button removed              |
| `apps/web/e2e/*.spec.ts`                                      | auth, accessibility, assistant specs |
| `apps/web/e2e/business-modules.spec.ts`                       | **Untracked — required.** Module journeys incl. `priceStock` helper |
| `apps/web/e2e/phase2-workflows.spec.ts`, `phase3-server-side.spec.ts`, `regression.spec.ts` | `priceStock` helper; stale `valuationBasis` label corrected |
| `apps/web/e2e/run-isolated-e2e.ps1`, `start-isolated-e2e.ps1` | Isolated runner                      |
| `apps/web/package.json`                                       | `test:e2e:isolated`                  |

## 4. Must be committed (ops, docs, CI)

| Path                                                                                                                                                                                                                 | Change                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `.env.example`                                                                                                                                                                                                       | `NEXT_PUBLIC_API_URL` + production requirements |
| `tsconfig.base.json`                                                                                                                                                                                                 | **Required** — `packages/database/tsconfig.json` extends it; without it the DB package cannot build |
| `.gitignore`                                                                                                                                                                                                         | `*.log`, `.next-e2e/`, test-results, backups    |
| `scripts/pg-restore-verify-phase9.ps1`                                                                                                                                                                               | Restore verification hardening                  |
| `scripts/release-clean-check.ps1`                                                                                                                                                                                    | **New** clean-copy reproducibility check        |
| `.github/workflows/ci.yml`, `.github/scripts/verify-security-suite.cjs`                                                                                                                                              | CI (already staged)                             |
| `docs/BRANCH-ARCHITECTURE.md`, `docs/BACKUP-RESTORE-POLICY.md`, `docs/COMPANY-HANDOVER-GUIDE.md`, `docs/HANDOVER-READINESS.md`, `docs/FINAL-RELEASE-REPORT.md`, `docs/RELEASE-MANIFEST.md`, `docs/CLIENT-HANDOFF.md` | Handover documentation                          |

---

## 5. Explicitly NOT part of the release

| Category      | Examples                                                               | Reason                                       |
| ------------- | ---------------------------------------------------------------------- | -------------------------------------------- |
| Build output  | `apps/web/.next`, `.next-e2e`, `**/dist`                               | Generated                                    |
| Dependencies  | `**/node_modules`                                                      | Installed                                    |
| Logs          | `*.log`, `e2e-run*.log`                                                | May contain connection strings               |
| Backups       | `backups/*.backup`                                                     | Data, not code; git-ignored                  |
| Scratch/debug | `verify-db.js`, `test-api.js`, `probe-*.js`, `*.bat`, `diag-server.js` | Local debugging; owner must approve deletion |
| Secrets       | `.env`, `apps/*/.env`                                                  | Never committed                              |

---

## 6. Commit order (dependency-correct)

1. `packages/database/prisma/schema.prisma` + `prisma.config.ts`
2. The three migration directories
3. `npx prisma generate`, then commit `packages/database/src/generated/client/**`
4. `apps/api/src/operations/inventory-cost.ts` (new) — before its two importers
5. `operations.service.ts`, `analytics.service.ts`, `ai.service.ts`
6. Test files
7. Web files, scripts, docs, `.github`, `.env.example`, `.gitignore`

## 7. Verification after commit

```powershell
npx prisma migrate diff --from-migrations packages/database/prisma/migrations `
  --to-schema packages/database/prisma/schema.prisma --exit-code   # expect 0
npm run build --prefix packages/database
npm run build --prefix apps/api
npm test --prefix apps/api
npm run test:integration --prefix apps/api
```
