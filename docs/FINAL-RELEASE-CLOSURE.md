# UBOS — Final Release Closure (RC handover)

Date: 2026-12-17 · Release candidate committed and pushed as `d5b9fe8`, then
fast-forwarded `master` to the release branch (`9fcaeb2`). Hosted CI passed on
both `ci/github-actions` (run 50149181957) and `master` (run 50152487124).
No production deployment performed. Feature freeze maintained.

## 1. Clean snapshot build (fresh, isolated)

`scripts/release-snapshot-verify-v3.ps1 -Dst %TEMP%\ubos-rc-snapshot-20261215`
copies HEAD + working-tree sources to a new directory (no `node_modules`, no
`dist`, no `.next`) and runs the dependency-ordered build:

| Step             | Command (in package dir)                                          | Exit |
| ---------------- | ----------------------------------------------------------------- | ---- |
| install_database | `npm ci --no-audit --no-fund` (packages/database)                 | 0    |
| generate_prisma  | `npm run generate`                                                | 0    |
| build_database   | `npm run build`                                                   | 0    |
| install_api      | `npm ci --no-audit --no-fund` (apps/api)                          | 0    |
| build_api        | `npm run build`                                                   | 0    |
| install_web      | `npm ci --no-audit --no-fund` (apps/web)                          | 0    |
| build_web        | `npm run build` (NEXT_PUBLIC_API_URL=https://api.invalid.example) | 0    |

`SNAPSHOT_OK`. Artifacts present: `packages/database/dist/index.js`,
`packages/database/src/generated/client/client.ts`, `apps/api/dist/main.js`,
`apps/web/.next/BUILD_ID`.

## 2. Tests against the clean snapshot (fresh isolated databases)

| Suite           | Command                                                                                    | Result                         |
| --------------- | ------------------------------------------------------------------------------------------ | ------------------------------ |
| API unit        | `npm test` (apps/api, snapshot)                                                            | 238 passed / 10 suites, exit 0 |
| API integration | `npm run test:integration` (apps/api, snapshot, fresh DB `ubos_verify_rc_20261215_142529`) | 68 passed / 10 suites, exit 0  |
| Playwright      | `playwright test` (apps/web, snapshot `.next-e2e`, fresh DB `ubos_verify_rc_e2e_143431`)   | 36 passed (5.3m), exit 0       |

Migrations applied to both fresh DBs before tests with `npm run migrate:deploy`.

## 3. Encrypted backup & recovery (isolated `ubos_verify_rc_20261215_142529` only)

| Drill                                        | Result                                                                                                                                                            |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No key configured                            | fail-closed, refused, 0 files created                                                                                                                             |
| Encrypted backup                             | `backup_ubos_verify_rc_20261215_142529_*.backup.gpg`, AES256 (OpenPGP symmetric, SHA512 S2K), 109326 bytes, plaintext never written to disk (piped pg_dump → gpg) |
| Wrong key                                    | decryption rejected (gpg exit 2) → PASS                                                                                                                           |
| Tampered archive                             | rejected (gpg exit 2) → PASS                                                                                                                                      |
| Full restore to `ubos_rc_restore_711d0d0ac7` | PASS; integrity 11 tables match, 8 rows reconciled → PASS                                                                                                         |

Defect fixed: Windows PowerShell 5.1 `Set-Content -Encoding UTF8` added a BOM to
the temp passphrase file, so gpg encrypted with a BOM-prefixed passphrase while
restore used the BOM-less key file → "Bad session key". Both scripts now
normalise to a BOM-less ASCII temp file. Production database untouched.

## 4. Financial & onboarding restrictions

- OPS-08 Hybrid Option C preserved; no historical financial records modified.
- `ubos_development` was NOT used for onboarding and was not modified.
- Fresh isolated onboarding DB `ubos_onboarding_verify` (created + `migrate:deploy`).
- `scripts/verify-customer-onboarding.mjs` against the snapshot API: **13/13 PASS**:
  - sale before any stock refused (409/400)
  - quantity-only `count` adjustment creates UNPRICED (VALUATION_UNKNOWN) stock — explicitly NOT an opening-stock workflow
  - priced receipt onto UNPRICED stock fails closed (409)
  - purchase-first: supplier → purchase (10 @ 20.00) → inventory qty 10 / avg cost 20.00
  - sale of 4 succeeds → inventory qty 6
  - branch directory reachable; branch inventory remains restricted/not implemented
- Opening-stock valuation and branch inventory remain restricted until approved.

## 5. Production preparation

- Local executable checks verified: dev-DB refusal, missing key refusal, weak
  key refusal, healthy start with HTTPS origins (`/health/live` 200,
  `/health/ready` 200, `/auth/me` 401, CORS origin = FRONTEND_ORIGIN).
- Procedure: `docs/PRODUCTION-DEPLOYMENT-PROCEDURE.md`.
- Hosted CI: **EXECUTED and PASSED** on commit `d5b9fe8` — run
  https://github.com/faizanawaan700-maker/univesle-os/actions/runs/50149181957
  (Build and unit tests, PostgreSQL integration + security tests, Phase 9
  script guards, Browser acceptance Chromium E2E: all success).
- HTTPS production smoke tests: **prepared, not executed** (no production
deployment has been authorized).

## 6. Changeset

See `docs/RELEASE-MANIFEST.md` for the exact reconciled file list and proposed
`git add` command. Summary: 20 tracked modified + 46 untracked non-skill
release files (excl. 176 `.agents/skills` docs) + 2 new docs this session.

## 7. Verdict

**GO (release candidate)** for owner approval to commit, push and run hosted CI.
Production deploy remains **NO-GO** until hosted CI and HTTPS production smoke
tests pass.
