---
phase: 01-critical-data-correctness
plan: 01
subsystem: api
tags: [nestjs, prisma, postgresql, tenancy, idempotency]
requires: []
provides:
  - Route-authoritative PATCH updates and explicit nullable-field clearing semantics
  - Durable request idempotency for sales, purchases, payments, and inventory adjustments
  - PostgreSQL tenant-aware foreign keys across organization-owned references
  - Database-enforced exactly-one Payment target
  - Integration evidence for tenant isolation, rollback, retries, concurrency, and delete behavior
affects: [02-complete-core-business-workflows, database, tenancy, operations]
actuals:
  tokens: 0
  tasks: 5
  commits: 0
tech-stack:
  added: []
  patterns:
    - "Scope organization-owned foreign keys by organizationId plus referenced id while retaining existing application guards."
    - "Keep idempotency records in the same transaction as each business write and its dependent effects."
key-files:
  created:
    - apps/api/scripts/phase1-data05-preflight.cjs
    - apps/api/scripts/phase1-data05-verify.cjs
    - packages/database/prisma/migrations/20261107110000_phase1_tenant_integrity/migration.sql
  modified:
    - packages/database/prisma/schema.prisma
    - apps/api/src/phase1.integration.spec.ts
    - .planning/REQUIREMENTS.md
    - .planning/UBOS_DATABASE_EVOLUTION_PLAN.md
key-decisions:
  - "Keep the existing single-column relations to preserve established Prisma behavior, and add named composite relations as the database tenant boundary."
  - "Keep nullable Product.categoryId and Sale.customerId single-column SET NULL relations; their composite tenant guards use NO ACTION, verified not to break SET NULL."
  - "Add BranchAccess.organizationId derived from its existing membership relationship so both the member and branch are constrained to the same tenant."
  - "Apply migrations only to local ubos_development after explicit preflight; production was not accessed."
patterns-established:
  - "Run and record relationship mismatch preflight before adding composite foreign keys."
  - "Test cross-tenant database constraints through Prisma writes and verify PostgreSQL constraint failures."
requirements-completed: [DATA-01, DATA-02, DATA-03, DATA-04, DATA-05]
coverage:
  - id: D1
    description: "Supported business writes are idempotent and serialize concurrent same-key requests."
    requirement: DATA-01
    verification:
      - kind: unit
        ref: "npm test -- --runInBand (apps/api): 11 suites, 54 tests passed"
        status: pass
      - kind: integration
        ref: "apps/api/src/phase1.integration.spec.ts: replay, mismatch, and concurrent payment scenarios"
        status: pass
    human_judgment: false
  - id: D1b
    description: "Reusing an idempotency key with a different payload returns conflict without a second effect."
    requirement: DATA-02
    verification:
      - kind: integration
        ref: "apps/api/src/phase1.integration.spec.ts: same key/different payload returns 409"
        status: pass
    human_judgment: false
  - id: D2
    description: "PATCH uses the route ID as the only target identifier."
    requirement: DATA-03
    verification:
      - kind: unit
        ref: "apps/api/src/operations/operations.controller.spec.ts and operations.dto.spec.ts: route IDs and null/omission cases"
        status: pass
    human_judgment: false
  - id: D2b
    description: "PATCH omission preserves nullable values while explicit null clears only nullable fields."
    requirement: DATA-04
    verification:
      - kind: unit
        ref: "apps/api/src/operations/operations.dto.spec.ts and operations.service.spec.ts: nullable PATCH behavior"
        status: pass
    human_judgment: false
  - id: D3
    description: "Organization-owned references and Payment targets are enforced by validated database constraints."
    requirement: DATA-05
    verification:
      - kind: integration
        ref: "apps/api/src/phase1.integration.spec.ts: cross-organization FK and Payment target constraint cases"
        status: pass
      - kind: other
        ref: "node apps/api/scripts/phase1-data05-verify.cjs: 15/15 FKs validated; zero tenant mismatches"
        status: pass
      - kind: other
        ref: "Prisma migrate status and schema diff against local ubos_development"
        status: pass
    human_judgment: false
  - id: D4
    description: "Failed idempotent transactions leave no record or business effect and allow a clean retry; nullable parent deletion retains SET NULL behavior."
    verification:
      - kind: integration
        ref: "apps/api/src/phase1.integration.spec.ts: rollback/same-key retry and category/customer SET NULL cases"
        status: pass
    human_judgment: false
duration: 23 min
completed: 2026-11-07
status: complete
---

# Phase 1 Plan 1: Critical data correctness summary

**PostgreSQL now rejects cross-organization references across UBOS business records while idempotent writes and existing nullable-delete behavior remain verified.**

## Performance

- **Duration:** Approximately 23 min for the resumed DATA-05 execution and verification.
- **Started:** 2026-11-07T04:21:24Z
- **Completed:** 2026-11-07T04:44:36Z
- **Tasks:** 5
- **Files modified:** 5 primary implementation/evidence files in this continuation, plus generated Prisma client artifacts.

## Accomplishments

- Added Prisma composite relations and the additive `20261107110000_phase1_tenant_integrity` migration for product/category, stock, customer/sale, sale lines, supplier/purchase, purchase lines, payment targets, membership/role, and branch access.
- Added a safely backfilled `BranchAccess.organizationId`; the preflight found zero rows to backfill and zero mismatches across all 13 relationship groups.
- Added real PostgreSQL integration assertions for 14 cross-tenant reference attempts, both invalid Payment target states, failed-transaction rollback with a successful same-key retry, and preserved `SET NULL` behavior.
- Confirmed all 15 new foreign keys are validated, no tenant mismatches remain, Prisma migration status is current, and Prisma schema diff is empty.
- Re-ran API unit/integration tests and API/web/database builds after schema and test changes.

## Task Commits

No commits were created during this execution; repository commit policy is disabled in GSD config.

## Files Created/Modified

- `packages/database/prisma/schema.prisma` — compound uniqueness and tenant-aware Prisma relations.
- `packages/database/prisma/migrations/20261107110000_phase1_tenant_integrity/migration.sql` — additive organization-scoped FK migration with safe new-column backfill.
- `apps/api/src/phase1.integration.spec.ts` — tenant FK, Payment target, rollback, retry, and nullable-delete integration coverage.
- `apps/api/scripts/phase1-data05-preflight.cjs` — local-database guard plus all-row tenant mismatch preflight.
- `apps/api/scripts/phase1-data05-verify.cjs` — read-only FK metadata and mismatch verification.

## Decisions Made

- Existing single-column relations remain in place to preserve current Prisma relation behavior. Additional composite relations enforce organization equality.
- Composite guards for nullable category/customer references use `NO ACTION` alongside the original `SET NULL` relation; actual parent deletion tests confirm the child reference becomes null.
- `BranchAccess.organizationId` is sourced from its existing member relationship, with composite FKs to both member and branch to bind them to the same organization.
- Only local `ubos_development` was migrated. No reset, drop, truncate, data deletion, or production access occurred.

## Deviations from Plan

- The original plan required no database connection or migration. The user subsequently explicitly authorized local `ubos_development` migrations and integration tests with non-destructive conditions. That later authorization superseded the initial gate for local development only.
- BranchAccess required an additive tenant column because the existing join model had no organization field; its preflight count was zero, and migration still includes a deterministic member-based backfill for future non-empty deployments.
- The earlier failed Phase 2 migration's historical checksum discrepancy remains documented in the existing verification checkpoint; no unrelated migration-history repair was attempted here.

**Total deviations:** 3, all necessary to fulfill the newly authorized DATA-05 and accurately preserve migration history.
**Impact on plan:** Required local evidence was obtained without altering existing business rows or expanding tenant/RBAC policy.

## Issues Encountered

- The first preflight invocation was blocked by sandbox loopback access; the same read-only script then ran under the approved local database access boundary and verified `ubos_development` before querying.
- Initial generated API package copy was stale; refreshing its package contents resolved the resulting TypeScript type mismatch.
- Initial test fixtures triggered unrelated unique/email issues; fixtures were isolated and assertions now specifically require FK constraint failures. Final integration suite passed.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

Phase 2 is dependency-ready for multi-line workflows, invoice details, contact editing, payment references, and movement history. Posted correction, void, and reversal flows remain gated on explicit lifecycle/accounting decisions and must not be implemented until those are recorded.

---
*Phase: 01-critical-data-correctness*
*Completed: 2026-11-07*
