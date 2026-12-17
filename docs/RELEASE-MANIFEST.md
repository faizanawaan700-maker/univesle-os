# UBOS — Release File Manifest (reconciled against HEAD)

Machine-derived from `git diff HEAD` + `git ls-files -o --exclude-standard` on
2026-12-17. Nothing has been staged, committed or pushed.

- HEAD: `88829d7` (release branch)
- Tracked files modified in the working tree: **20**
- Untracked files outside `.agents/skills`: **46**
- Untracked files under `.agents/skills/`: **176** (agent skill docs — NOT part
  of the release commit; leave untracked)
- `git status --porcelain=v1 -uall` lines: **242**

Reconciliation of the previously reported numbers:

| Reported | Actual | Explanation |
| --- | --- | --- |
| 35 vs 41 deletions | **0 deletions** in the working tree | No tracked file is deleted (`git ls-files -d` is empty). The 35/41 figures were diff-line counts, not file deletions. |
| 204 status lines vs 257 untracked | **242 status lines** = 20 modified + 222 untracked (46 non-skill + 176 `.agents/skills`) | `git status -uall` expands untracked directories into individual files while plain `git status --porcelain` collapses whole untracked directories (204 lines). Both describe the same tree. |
| 5 staged changes | **0 staged** in index now | The five files (`scripts/_qa-step{1,2,3}.mjs`, `scripts/pg-backup-encrypted.ps1`, `scripts/pg-restore-encrypted.ps1`) were previously staged; the index was reset by the PowerShell session restart. Their working-tree content is intact and they appear below as modified. |

---

## 1. Tracked files modified (20) — must be committed

| Path | Change in this release |
| --- | --- |
| `.github/workflows/ci.yml` | Dependency-ordered clean build (db install → prisma generate → db build → api install/build → web install/build); no `npm install`; `npm ci` + `--prefix` |
| `.planning/REQUIREMENTS.md` | OPS-08 Hybrid Option C requirement state |
| `.planning/ROADMAP.md` | Release gate tracking |
| `.planning/STATE.md` | Release state |
| `.planning/UBOS_API_CONTRACT_PLAN.md` | Contract notes |
| `.planning/UBOS_DATABASE_EVOLUTION_PLAN.md` | Schema evolution notes |
| `.planning/UBOS_TESTING_STRATEGY.md` | Test strategy |
| `.planning/codebase/ARCHITECTURE.md` | Architecture notes |
| `.planning/state.json` | Machine state |
| `scripts/pg-backup-encrypted.ps1` | **Fix**: BOM-less passphrase temp file (round-trip defect on Windows PowerShell 5.1) |
| `scripts/pg-restore-encrypted.ps1` | **Fix**: normalise any key file to a BOM-less temp passphrase; fail-closed on missing/empty key |
| `scripts/release-build.ps1` | Documented dependency order; build-time `NEXT_PUBLIC_API_URL` default; telemetry off |
| `scripts/release-snapshot-verify-v3.ps1` | **Fix**: native-command stderr no longer aborts (`Process` capture; exit-code only), fulfilling Windows PowerShell 5.1 |
| `scripts/_qa-step1.mjs`, `_qa-step2.mjs`, `_qa-step3.mjs`, `_qa-create-net.mjs`, `_qa-products-ui.mjs` | QA helper scripts (were the 5 formerly staged) |
| `apps/web/test-results/.last-run.json`, `test-results/.last-run.json` | Playwright last-run artifacts (generated) |

## 2. Untracked files that ARE part of the release (13)

| Path | Why |
| --- | --- |
| `.planning/ENGINEERING-BASELINE.md` | Engineering baseline record |
| `.planning/ENGINEERING-DEFECTS.md` | Known-defect register |
| `.planning/OPS-08-policy-decision.md` | OPS-08 Hybrid Option C owner decision |
| `.planning/phases/01-critical-data-correctness/01-01-SUMMARY.md` | Phase summary |
| `.planning/phases/01-critical-data-correctness/01-VERIFICATION.md` | Phase verification |
| `.planning/phases/02-complete-core-business-workflows/02-01-PLAN.md` | Phase plan |
| `.planning/phases/02-complete-core-business-workflows/02-01-SUMMARY.md` | Phase summary |
| `.planning/phases/02-complete-core-business-workflows/02-VERIFICATION.md` | Phase verification |
| `scripts/verify-customer-onboarding.mjs` | **New**: isolated customer-onboarding / purchase-first verification (this release) |
| `docs/PRODUCTION-DEPLOYMENT-PROCEDURE.md` | **New**: production configuration + deployment procedure (this release) |
| `.vscode/settings.json` | Editor settings (optional; owner decision) |
| `.workik/preview.json` | Tool metadata (optional; owner decision) |
| `apps/api/src/_probe.validation.integration.spec.ts`, `_probe2.validation.integration.spec.ts` | Probe specs (review before commit — decide keep or exclude) |

## 3. Untracked scratch / debug files — NOT part of the release (preserve, do not commit)

`'      if (input.categoryId !== undefined) {`, `=`, `.planning/STATE.md.bak`,
`.planning/STATE.md.new`, `build-web.bat`, `check-api.js`, `check-port.js`,
`check-port3000.js`, `fix_accessibility.py`, `run-auth-tests.bat`,
`run-playwright-auth.js`, `run-playwright-tests.js`, `set_vars.bat`,
`start-api.bat`, `start-api4001.bat`, `start-web.bat`, `test-api.js`,
`test-health.js`, `test-health2.js`, `test-request.js`, `test-request4000.js`,
`test-server.js`, `verify-api.js`, `verify-api2.js`, `verify-db.js`,
`verify-db.py`, `verify-web.js`, `test-results/apps-web-e2e-*/error-context.md`.

These are pre-existing local debug artifacts (several empty/junk). They are
**preserved**; the owner should approve deletion separately. They are not
staged.

## 4. Explicitly NOT committed

Build output (`**/dist`, `.next*`), `**/node_modules`, `*.log`, `backups/*`,
`.env` files (secrets), `.agents/skills/**` (176 agent-skill docs).

## 5. Commit order (dependency-correct)

1. `packages/database/*` (schema, migrations, prisma.config.ts, generated client)
2. `packages/database` build order is enforced by `scripts/release-build.ps1` + CI
3. `apps/api/*` (incl. `src/operations/inventory-cost.ts` before importers)
4. `apps/web/*`
5. `scripts/*`, `.github/workflows/ci.yml`, `docs/*`, `.planning/*`

## 6. Exact staged-changeset proposal

See the owner approval request in the handover message. Proposed:

```
git add -- .github/workflows/ci.yml \
  .planning/REQUIREMENTS.md .planning/ROADMAP.md .planning/STATE.md \
  .planning/UBOS_API_CONTRACT_PLAN.md .planning/UBOS_DATABASE_EVOLUTION_PLAN.md \
  .planning/UBOS_TESTING_STRATEGY.md .planning/codebase/ARCHITECTURE.md \
  .planning/state.json \
  scripts/release-build.ps1 scripts/release-snapshot-verify-v3.ps1 \
  scripts/pg-backup-encrypted.ps1 scripts/pg-restore-encrypted.ps1 \
  scripts/_qa-create-net.mjs scripts/_qa-products-ui.mjs \
  scripts/_qa-step1.mjs scripts/_qa-step2.mjs scripts/_qa-step3.mjs \
  scripts/verify-customer-onboarding.mjs \
  .planning/ENGINEERING-BASELINE.md .planning/ENGINEERING-DEFECTS.md \
  .planning/OPS-08-policy-decision.md \
  .planning/phases/01-critical-data-correctness/01-01-SUMMARY.md \
  .planning/phases/01-critical-data-correctness/01-VERIFICATION.md \
  .planning/phases/02-complete-core-business-workflows/02-01-PLAN.md \
  .planning/phases/02-complete-core-business-workflows/02-01-SUMMARY.md \
  .planning/phases/02-complete-core-business-workflows/02-VERIFICATION.md \
  docs/RELEASE-MANIFEST.md docs/PRODUCTION-DEPLOYMENT-PROCEDURE.md \
  docs/FINAL-RELEASE-CLOSURE.md
```
