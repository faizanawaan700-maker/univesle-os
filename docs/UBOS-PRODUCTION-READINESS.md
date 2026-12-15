# UBOS Production Readiness Report

**Report date:** 2026-12-06

## Status Summary

- Database package build: **VERIFIED**
- API production build: **VERIFIED**
- API unit tests: **VERIFIED** - 15 suites, 82 tests
- API integration tests: **VERIFIED** - 7 suites, 41 tests
- Web TypeScript check: **VERIFIED**
- Next.js production build: **VERIFIED**
- Playwright E2E: **VERIFIED** - 23 tests
- Local additive database migration: **VERIFIED**
- GitHub Actions actual run: **BLOCKED** - no owner-approved remote run or push
- Production deployment: **OWNER DECISION** - not performed

## Implemented Corrections

- Fixed the web dialog focus trap and typed focusable element handling.
- Fixed the API security metadata test's database isolation and route target typing.
- Fixed the product controller service import.
- Added a maintained `Inventory.averageCost` value and an additive migration.
- Replaced 500-row purchase-history cost approximation with maintained moving weighted average costing.
- Added inventory-cost recalculation for purchase receipts and purchase voids.
- Fixed last-owner demotion/removal lifecycle handling.
- Validated role permissions before role creation and update.
- Added a real user sign-out menu in the workspace header.
- Corrected E2E selectors to match the implemented UI.
- Added webhook encryption key setup for local E2E and CI.
- Added PostgreSQL, migrations, API, and web startup to the CI browser job.

## Financial Integrity

The implementation preserves OPS-08:

- Sale-level tax posts to account 2100.
- One invoice-level sale discount posts to account 4100 and is bounded by subtotal.
- Posted documents remain immutable.
- Voids mark documents `voided` and post reversal entries.
- Paid documents cannot be voided; unpaid sale/purchase voids restore stock.
- Payments must contain exactly one sale or purchase target.
- Inventory uses maintained moving weighted average cost per product.
- Automatic postings use accrual basis with receivables/payables settlement.

## Verification Commands

```text
npm run build --prefix packages/database
npm run build --prefix apps/api
npm test --prefix apps/api
npm run test:integration --prefix apps/api
npx tsc --noEmit -p apps/web/tsconfig.json
npm run build --prefix apps/web
npm run test:e2e --prefix apps/web
npm run migrate:deploy --prefix packages/database
```

The local database migration was applied only to the dedicated local
`ubos_development` database. No database was reset, dropped, truncated, or
changed in production.

## CI/CD

The GitHub Actions workflow now includes:

- Database package, API, and web builds
- Unit tests
- Ephemeral PostgreSQL integration service
- Forward-only migration deployment
- Integration and security suites
- PostgreSQL-backed browser acceptance service
- Playwright Chromium tests
- Artifact upload on browser failure

GitHub Actions has not yet been run successfully by GitHub. Pushing and
triggering a remote run require explicit owner approval.

## Remaining Owner Decisions

1. Approve a branch/push and GitHub Actions run.
2. Supply production secrets, including `DATABASE_URL`,
   `FRONTEND_ORIGIN`, `NEXT_PUBLIC_API_URL`, and
   `WEBHOOK_SECRET_ENCRYPTION_KEY`.
3. Approve any production migration deployment.
4. Decide deployment infrastructure and release strategy.
