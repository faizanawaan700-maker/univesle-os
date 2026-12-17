---
phase: 02-complete-core-business-workflows
verified: 2026-11-07T05:44:08Z
status: gaps_found
score: 2/6 must-haves verified
behavior_unverified: 4
covered_files:
  - .planning/REQUIREMENTS.md
  - .planning/ROADMAP.md
  - .planning/UBOS_API_CONTRACT_PLAN.md
  - .planning/UBOS_DEFINITION_OF_DONE.md
  - .planning/UBOS_IMPLEMENTATION_PHASES.md
  - .planning/UBOS_TESTING_STRATEGY.md
  - .planning/phases/02-complete-core-business-workflows/02-01-PLAN.md
  - .planning/phases/02-complete-core-business-workflows/02-01-SUMMARY.md
  - apps/api/src/operations/operations.controller.spec.ts
  - apps/api/src/operations/operations.controller.ts
  - apps/api/src/operations/operations.dto.spec.ts
  - apps/api/src/operations/operations.dto.ts
  - apps/api/src/operations/operations.service.spec.ts
  - apps/api/src/operations/operations.service.ts
  - apps/api/src/phase1.integration.spec.ts
  - apps/web/package.json
  - apps/web/src/app/business-operations.tsx
covered_digest: "v4:sha256:be1485271024047c1dec3e9f432f73fb98f1981648fe6ae228a6bd0b940b93b7"
behavior_unverified_items:
  - truth: "A user can submit multi-line sale and purchase forms and see totals reconciled to saved line amounts and stock effects."
    test: "Run the guarded Phase 2 Playwright sales and purchase journey with two distinct product lines."
    expected: "The UI submits both lines; saved quantities, unit prices/costs, line totals, invoice totals, on-hand quantity and movements reconcile."
    why_human: "PostgreSQL integration now verifies both persisted multi-line documents and reconciles per-product on-hand quantities and movement totals. The user-facing form journey still has no browser evidence because Playwright could not be provisioned after registry DNS ENOTFOUND."
  - truth: "Invoice detail UI displays saved lines and same-organization payment history."
    test: "Open the details for a sale and purchase in the guarded browser journey, including a document with a payment reference."
    expected: "The displayed lines and payments match the scoped API records."
    why_human: "The API and component wiring exist, but no browser interaction verified rendering or user-visible behavior."
  - truth: "A user can edit customer and supplier contacts and explicitly clear nullable values."
    test: "Edit a customer and supplier in the browser; clear email, phone and notes; save and reload."
    expected: "Both contact forms send explicit nulls and display the cleared values after reload."
    why_human: "PostgreSQL integration now verifies both customer and supplier nullable-field clearing. Rendered editing flows still lack browser coverage because the Playwright runtime could not be provisioned."
  - truth: "Payment references are entered and shown, and paid invoices are removed from UI payment choices."
    test: "Record referenced payments for sales and purchases, then inspect selectors after an invoice is fully paid."
    expected: "Saved references appear in invoice details and fully settled invoices are absent from payment selectors."
    why_human: "Reference persistence is verified through the API, but the selector and rendered UI behavior have not been exercised in a browser."
gaps:
  - truth: "A repeatable, guarded Playwright browser test covers the changed Phase 2 workflows."
    status: failed
    reason: "The required browser test files/runtime are absent. Installing @playwright/test failed with ENOTFOUND resolving registry.npmjs.org, so `npm run test:e2e --prefix apps/web` was not runnable. The plan explicitly requires this journey and says the phase remains incomplete when the runtime cannot be provisioned."
    artifacts:
      - path: "apps/web/playwright.config.ts"
        issue: "Missing; no Playwright test configuration exists."
      - path: "apps/web/e2e/phase2-workflows.spec.ts"
        issue: "Missing; no guarded browser workflow test exists."
      - path: "apps/web/package.json"
        issue: "No Playwright dependency or test:e2e script."
    missing:
      - "Provision Playwright when registry/DNS is available."
      - "Run the complete guarded browser journey and capture passing results."
  - truth: "OPS-08 policy approval authorizes correction, cancellation, refund, credit-note, reversal, and period-close behavior."
    status: human_needed
    reason: "No product/accounting policy approval is recorded. The implementation correctly leaves these actions unavailable; a policy decision is still required before OPS-08 can be satisfied."
    missing:
      - "Record explicit product/accounting approval and define lifecycle behavior before implementing any correction action."
---

# Phase 2: Complete core business workflows — Verification Report

**Phase Goal:** Users can complete and inspect the core sales and purchasing workflow with reliable multi-line documents, contact editing, payment references, and stock movement history.
**Verified:** 2026-11-07T05:44:08Z
**Status:** gaps_found

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | Sales and purchase forms support multiple lines, with saved detail totals reconciling to persisted source lines. | ⚠️ PRESENT_BEHAVIOR_UNVERIFIED | Latest PostgreSQL integration passes and checks both distinct products, quantities, line totals, and per-product on-hand/movement reconciliation after sale and purchase. UI interaction remains unverified because the required browser E2E could not run. |
| 2 | Invoice details show same-tenant lines and payment history. | ⚠️ PRESENT_BEHAVIOR_UNVERIFIED | Scoped list services include items and payments; integration checks nested product IDs and saved payment references. The React `<details>` view is wired but has not been exercised in a browser. |
| 3 | Customer and supplier fields can be edited and nullable fields explicitly cleared. | ⚠️ PRESENT_BEHAVIOR_UNVERIFIED | Latest PostgreSQL integration verifies customer and supplier PATCH clears for email, phone and notes. The user-facing edit flows still lack browser coverage. |
| 4 | Stock movement history is reviewable and scope-safe. | ⚠️ PRESENT_BEHAVIOR_UNVERIFIED | API reads remain organization-scoped. Integration now reconciles each product's post-sale/purchase on-hand quantity to its movement total; changed UI rendering remains untested in a browser. |
| 5 | Payment references persist; payment options include only invoices with positive outstanding balances. | ⚠️ PRESENT_BEHAVIOR_UNVERIFIED | Integration verifies sale/purchase payment references in API responses and nested history; the UI filters positive balances in code. Selector rendering and fully-settled behavior were not exercised in a browser. |
| 6 | Correction, refund, void, reversal, and period-close behavior is not added before policy approval. | ✓ VERIFIED | Phase 2 plan and API contract documentation retain the policy gate. Targeted search found no correction/refund/void/reversal endpoint or UI action in the changed operations files; existing Cancel buttons only close edit forms. |

**Score:** 2/6 truths verified (4 present, behavior-unverified)

## Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `apps/web/src/app/business-operations.tsx` | Multi-line forms, invoice details, contact editing, references and outstanding-only payment selectors | ✓ EXISTS + SUBSTANTIVE | Forms and rendering are implemented and wired to existing API paths. Runtime UI behavior has no browser evidence. |
| `apps/api/src/phase1.integration.spec.ts` | PostgreSQL regression evidence for Phase 2 data flows | ✓ EXISTS + SUBSTANTIVE | Passing integration assertions verify persisted multi-line quantities and line totals, server totals, per-product inventory/movement reconciliation, and customer/supplier nullable-field clearing. |
| `apps/web/playwright.config.ts` | Guarded Playwright E2E configuration | ✗ MISSING | Not created because Playwright could not be provisioned after registry DNS `ENOTFOUND`. |
| `apps/web/e2e/phase2-workflows.spec.ts` | Browser coverage for the changed journeys | ✗ MISSING | No browser workflow test exists or ran. |
| `apps/web/package.json` | `@playwright/test` dependency and `test:e2e` script | ✗ MISSING | Package has only `dev`, `build`, and `start` scripts; no Playwright dependency. |

**Artifacts:** 2/5 verified; 3 missing (Playwright config, browser spec, and package dependency/script)

## Key Link Verification

| From | To | Via | Status | Details |
|------|----|----|--------|---------|
| Sales form | `/business/sales` | Per-row `FormData` is serialized into `items[]` and sent through `onSubmit` | ✓ WIRED | The handler includes product and quantity for each visible row; one to 100 rows are supported in code. No browser run validates actual interactions. |
| Purchase form | `/business/purchases` | Per-row product, quantity and unit cost are serialized into `items[]` | ✓ WIRED | API integration sends and accepts two product lines; UI interaction is untested. |
| Contact editor | `/business/customers/:id` and `/business/suppliers/:id` | Existing route-ID PATCH handlers; empty nullable inputs map to null | ✓ WIRED | API controller/service scope by organization. PostgreSQL integration verifies null clears for both customers and suppliers; browser UI remains untested. |
| Invoice list API | database | organization-scoped `findMany` with nested items/payments | ✓ WIRED | `listSales` and `listPurchases` include saved items and payments with organization filters. |
| Payment forms | `/business/payments` | saleId/purchaseInvoiceId plus amount, method, reference | ✓ WIRED | Integration verifies persisted references; outstanding filtering is present in UI code but not browser-tested. |

**Wiring:** 5/5 links verified at code/API level; user-visible behavior remains unverified for the interactive flows above.

## Requirements Coverage

| Requirement | Status | Blocking Issue |
|-------------|--------|----------------|
| OPS-01: Multi-line invoices with server-calculated totals reconciled to persisted lines. | ? NEEDS HUMAN | Passing PostgreSQL integration proves persisted multi-line details and stock/movement reconciliation; required browser workflow remains unverified. |
| OPS-02: Invoice details and payment history scoped to the organization. | ? NEEDS HUMAN | API scope and nested data are verified; browser detail rendering is untested. |
| OPS-03: Customer/supplier editing and clear-field semantics. | ? NEEDS HUMAN | PostgreSQL integration verifies customer and supplier null clearing; browser editing journeys remain unverified. |
| OPS-04: Stock changes and movement/audit effects are transactional and respect negative-stock policy. | ? NEEDS HUMAN | Existing rollback and multi-line inventory/movement reconciliation pass; browser workflow remains unverified. |
| OPS-08: Correction/cancellation/refund/reversal only after policy approval. | ? NEEDS HUMAN | No policy approval is recorded. No such behavior was added. Keep this feature gated; do not invent a policy. |

**Coverage:** OPS-01..OPS-04 are not fully satisfied; OPS-08 remains intentionally policy-gated.

## Verification Evidence

- `npm test -- --runInBand` from `apps/api` — 11 suites, 54 tests passed.
- `npm run test:integration -- --runInBand` from `apps/api` — 1 suite, 5 tests passed against guarded local `ubos_development`.
- `npm run build` from `apps/api` — passed.
- `npm run build` from `apps/web` — passed, including Next.js type validation and static generation.
- No Prisma schema change was made in Phase 2, so no migration or database package build was required by this plan.
- Playwright was not present in `apps/web/package.json`, no `playwright.config.ts` or E2E spec exists, and there is no `test:e2e` script. The recorded `npm install --save-dev @playwright/test` attempt failed with `ENOTFOUND` resolving `registry.npmjs.org`; no browser E2E journey ran.
- OPS-08 remains gated because refund/credit/void/reversal/period-close policy has not been approved. Targeted source search found no such action added.

## Test Quality Audit

| Test File | Linked Req | Active | Skipped | Circular | Assertion Level | Verdict |
|-----------|-----------|--------|---------|----------|-----------------|---------|
| `apps/api/src/phase1.integration.spec.ts` | OPS-01..OPS-04 | 5 integration cases in one suite | 0 found | 0 found | Behavioral HTTP + PostgreSQL assertions; includes multi-line persisted-value and stock/movement reconciliation plus customer/supplier clear assertions | Pass for covered API/data behavior |
| `apps/api/src/operations/operations.controller.spec.ts` | OPS-03 | Active unit tests | 0 found | 0 found | Value/argument assertions | Pass for controller wiring |
| `apps/api/src/operations/operations.dto.spec.ts` | OPS-03 | Active unit tests | 0 found | 0 found | Validation assertions | Pass for DTO null rules |
| `apps/web/e2e/phase2-workflows.spec.ts` | OPS-01..OPS-04 | Missing | N/A | N/A | No browser assertions available | Blocked |

**Disabled tests on requirements:** 0 found. **Circular tests:** 0 found. **Remaining assertion gap:** browser interactions and rendered UI behavior are not covered.

## Human Verification Required

Phase 2 is user-facing. The planned browser journey remains required; do not substitute this section for the missing E2E run.

### 1. Provision and run guarded Phase 2 browser journey

**Test:** When npm registry DNS is available, install the Playwright runtime and run `npm run test:e2e --prefix apps/web` against the guarded local environment.
**Expected:** Registration/login, multi-line sales/purchases, invoice details, customer/supplier editing and clears, payment references, outstanding-only selectors, and visible success/error states all pass.
**Why human:** Browser runtime provisioning is blocked by `ENOTFOUND`; the UI interactions cannot be inferred from a production build or API test.

### 2. Approve OPS-08 policy before any correction workflow

**Test:** Product/accounting owner explicitly records refund, credit note, void, reversal and period-close policy.
**Expected:** Until approval exists, no correction action is offered or accepted.
**Why human:** The required accounting/product policy is an unresolved business decision.

## Gaps Summary

### Critical Gaps (Block Progress)

1. **Guarded Playwright E2E is absent.** The required config, spec, dependency and script are missing because registry DNS resolution failed. The plan explicitly requires a passing browser journey to close Phase 2.
2. **OPS-08 policy approval is pending.** No correction feature was added; keep OPS-08 gated until explicit product/accounting approval is recorded.

## Verification Metadata

**Verification approach:** Goal-backward against Phase 2 roadmap success criteria and PLAN must-haves.
**Must-haves source:** `.planning/ROADMAP.md` Phase 2 success criteria and `.planning/phases/02-complete-core-business-workflows/02-01-PLAN.md`.
**Automated checks:** API unit (11 suites/54 tests), guarded PostgreSQL integration (5/5 tests), API build and web build passed. Latest integration evidence includes multi-line line-value and stock/movement reconciliation plus customer and supplier clear semantics. Browser gate remains blocked by registry DNS ENOTFOUND.
**Human checks required:** Browser journey and OPS-08 policy approval.
**Total verification time:** Approximately 10 min.

---
*Verified: 2026-11-07T05:44:08Z*
*Verifier: GSD Phase Verifier*
