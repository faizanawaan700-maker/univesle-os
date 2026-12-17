# UBOS Engineering Takeover — Repository Baseline

**Captured:** 2026-12-06 (local working tree; before takeover implementation changes)  
**Branch:** `ci/github-actions`  
**HEAD:** `bb61bde041ff969fc8fbf83d15412524bfcaf687` — `Initial commit: UBOS project files` (2026-11-15T22:56:51+05:00)

## Preservation statement

The repository was already substantially modified before this takeover. The baseline working tree had 88 `git status --porcelain` entries: staged additions/changes, unstaged modifications, 17 tracked deletions, and 27 untracked paths (status categories can overlap for partially staged files). Existing modifications, staged content, deletions, untracked files, generated Prisma artifacts, backups, and planning documents are owner work and are being preserved. No reset, clean, restore, deletion, database operation, or push was performed as part of baseline discovery.

Notable pre-existing material includes edits to API and web code, Prisma schemas/generated client, package manifests/locks, Docker configuration, QA scripts, planning documents; staged CI/security files; untracked security and integration test/code, an additive migration, phase plans, backup files, and design reference material. Several probe/diagnostic scripts and E2E diagnostic files are already marked deleted. Their intent is unknown; none were restored or removed. The untracked backup files were not opened.

A root `.env` file exists. Its contents and all credential-bearing files were deliberately not read or printed. No secret values are included in this report.

## Runtime and project layout discovered

- Node.js `v24.20.0`; npm `11.19.0`.
- Root, API, web, and database `node_modules` directories were present at discovery.
- Existing package layout is independent npm packages, not npm workspaces: Next.js/React web app (`apps/web`), NestJS API (`apps/api`), shared Prisma 7 database package (`packages/database`). PostgreSQL is the persistence layer.
- The API registers global origin, throttling, and authentication guards; organization scope and permissions guards are separately available. Existing domain areas include auth, organizations/team/invitations, products, business operations (sales/purchases/payments), analytics, AI, integrations/webhooks, and accounting/ledger/voiding.
- Prisma contains 13 migration directories, including a pre-existing untracked webhook-secret-encryption migration; the Prisma schema and generated client were modified before takeover.
- Existing tests include API unit specs, DB-backed integration specs, security specs, and Playwright specs/scripts. Existing GitHub Actions workflow and documentation are already staged as local work. No actual GitHub Actions run was established during baseline discovery.
- Existing `.planning/OPS-08-policy-decision.md` is an untracked owner document; its policy details conflict with the locked financial rules provided in the takeover request. The request's locked rules take precedence; the owner document is not changed here without a narrowly scoped correction.

## Initial verification state

No test/build command had been run at the instant this baseline was captured. This document records the initial state, not a claim that the application or CI passes. Actual verification results and subsequent changes must be recorded separately.

## Scope and safety

This report is an additive, local working-tree file created to preserve a clear takeover snapshot. It does not claim the project is production-ready. No production system or database was accessed. No database was reset, migrated, dropped, or written during discovery.
