# Roadmap: UBOS

## Overview

Evolve the existing MVP incrementally: stabilize correctness and tenant boundaries first, complete core operational journeys, add history/access usability, then build accounting, organization-scale features, intelligence, AI, integrations/localization, and production readiness. Existing detailed requirements and phase criteria are maintained in `UBOS_IMPLEMENTATION_PHASES.md`.

## Phases

- [x] **Phase 1: Critical data correctness** — idempotency, route IDs, clear semantics, tenant/payment invariants. (completed 2026-11-07)
- [x] **Phase 2: Complete core business workflows** — API/DB verified (OPS-01..04) and 7/7 browser journeys pass (verified 2026-11-08). OPS-08 correction flows remain policy-gated.
- [x] **Phase 3: Usability and data access** — cursor pagination for products, contacts, invoices, payments, audit, stock movements, accounts and journals; audit filters; accessible pager/search (verified 2026-11-08).
- [x] **Phase 4: Accounting** — OPS-08 policies decided and documented; automatic accrual postings from sales/purchases/payments, moving-average COGS, void + reversal with immutable history, period close/reopen with posting lock, trial balance/P&L/balance sheet and AR/AP subledgers, all verified (2026-11-08).
- [x] **Phase 5: Organization, employees, branches** — invitations, acceptance, member lifecycle, role administration, branch access, employee profiles (verified 2026-11-08).
- [x] **Phase 6: Business intelligence** — organization-scoped analytics with reconciled facts, disclosed limitations and separately labelled forecasts.
- [x] **Phase 7: AI Business Manager** — allowlisted read-only intents and a proposal/approval trail that never executes writes.
- [x] **Phase 8: Integrations and localization foundation** — HMAC-verified webhook ingestion with durable replay defense, per-organization secrets, inbound event ledger, and validated locale/time-zone/currency settings (verified 2026-11-08). Outbound provider delivery awaits a provider decision.
- [~] **Phase 9: Production and scaling** — health/readiness probes, graceful shutdown, CI workflow with Phase 9 script guards, operations runbook, structured request logging with correlation ids, and a **measured load baseline** (300 req / 20 concurrent, 0 errors). Backup tooling is implemented and a 2026-11-13 local backup produced a 777,480-byte custom-format archive (exit 0). A restore drill previously PASSED on 2026-11-08 via `docs/scripts/backup-restore.ps1`. **Outstanding:** restore verification of the Phase 9 archive has not been executed, the 2026-11-13 archive's pre-existing ACL still locks out the operator (`SeSecurityPrivilege` repair pending), plus the deployed monitoring/alerting stack and an agreed RPO/RTO target.

## Phase Details
**Phase status correction (2026-11-07):** Earlier status notes overstate phases 2–5. Evidence from this execution: `npm run test` passed (11 suites / 54 tests), local DB integration passed (1 suite / 11 tests), and `npm run build` passed. Full Playwright exposed a runtime failure: the web's list helper assumed paginated envelopes for legacy endpoints returning arrays (`a.find is not a function`). The helper now supports both formats. E2E re-run remains pending. Phase 2 is therefore in progress; phases 3–9 are not complete. Financial policies, branch hierarchy, production hosting/recovery targets and AI/integration provider decisions remain blockers.

### Phase 1: Critical data correctness
**Goal:** Supported business writes are safe to retry, updates cannot target a body-selected record, and tenant/payment invariants are enforced by the database.
**Depends on:** Existing source baseline; local `ubos_development` only for explicitly authorized migration and integration verification; production is excluded.
**Requirements:** [DATA-01, DATA-02, DATA-03, DATA-04, DATA-05]
**Success Criteria** (what must be TRUE):
  1. A repeated supported write has one effect, returns a stable response, and a changed payload under the same key rejects without mutation.
  2. PATCH uses the route ID; omitted values stay unchanged and explicit null clears nullable fields only.
  3. Every organization-owned cross-reference is constrained to the same organization, and Payment has exactly one target.
  4. PostgreSQL integration evidence proves cross-tenant writes fail, failed transactions leave no partial effects, and concurrent idempotent requests produce one effect.
  5. Migration status and Prisma schema diff match, and API unit/integration plus API/web/database builds pass.
**Plans:** 1/1 plans complete

Plans:
- [x] 01-01: Idempotency, PATCH contracts, and tenant/payment integrity

### Phase 2: Complete core business workflows
**Goal:** Users can complete and inspect the core sales and purchasing workflow with reliable multi-line documents, contact editing, payment references, and stock movement history.
**Depends on:** Phase 1 for core correctness; explicit correction/lifecycle policy before void, refund, reversal, or posted-document correction work.
**Requirements:** [OPS-01, OPS-02, OPS-03, OPS-04, OPS-08]
**Success Criteria** (what must be TRUE):
  1. Sales and purchase workflows support multiple lines and saved detail totals reconcile to persisted source lines.
  2. Users can inspect invoice details and payment history within their organization.
  3. Customer and supplier fields can be edited and cleared with explicit semantics.
  4. Stock movement history is reviewable and scope-safe.
  5. Correction, refund, void, and reversal behavior is implemented only after its policy is approved.
**Plans:** 1/1 plans executed
- [x] 02-01-PLAN.md

## Phase 1 plan

Plan progress and current execution evidence are tracked in `.planning/phases/01-critical-data-correctness/01-01-PLAN.md` and `01-01-SUMMARY.md`.

## Decision gates

Phases 2–3 can proceed without choosing accounting basis, but posted correction semantics must be decided before implementing void/refund flows. Phase 4 requires accounting and costing decisions. Phase 5 requires a branch/warehouse model. Phases 6–8 depend on reliable core data, permissions, and audit. Phase 9 requires a hosting target and recovery objectives.
