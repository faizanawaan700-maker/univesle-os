# Requirements: UBOS

**Core value:** Every business record and financial/stock effect must be correctly scoped, traceable, and safe to retry.

## Active requirements

### Data safety
- [x] **DATA-01**: Replaying a supported write with the same idempotency key and payload produces one business effect and returns a stable result.
- [x] **DATA-02**: Reusing an idempotency key with a different payload is rejected without mutation.
- [x] **DATA-03**: Update routes use their path ID as the only entity identifier.
- [x] **DATA-04**: PATCH distinguishes omitted values from explicit clearing of nullable fields.
- [x] **DATA-05**: Organization-owned relationships and payment target invariants are protected by both application checks and appropriate DB constraints.

### Core operations
- [x] **OPS-01**: Sales and purchase forms support multi-line invoices whose server-calculated totals reconcile to persisted lines.
- [x] **OPS-02**: Users can inspect invoice details and payment history within their organization.
- [x] **OPS-03**: Customers and suppliers can be edited from the UI with clear-field semantics.
- [x] **OPS-04**: Stock changes and their ledger/audit records commit or roll back together and cannot violate approved negative-stock policy.
- [x] **OPS-05**: Growing lists support bounded cursor pagination, filtering, and stable ordering without silent truncation.
- [x] **OPS-06**: Authorized users can inspect organization-scoped audit history.
- [x] **OPS-07**: Reports reconcile to source invoices/payments and disclose unresolved costing/accounting limitations.

### Accounting and enterprise foundations
- [x] **FIN-01**: Accounting journals are balanced, source-linked, reversible, and period-aware after policy approval.
- [x] **ORG-01**: Membership/role and later branch/warehouse boundaries are explicit, least-privilege, and tested.
- [x] **OPS-08**: Invoice cancellation, correction, refund, and reversal behavior is implemented only after policy approval.

Phase 2 verification evidence and its remaining Playwright prerequisite are recorded in [02-VERIFICATION.md](phases/02-complete-core-business-workflows/02-VERIFICATION.md). OPS-08 remains policy-gated.
- [~] **PLAT-01**: Deployment images, compose stack, CI, structured logs, health probes, verified backup/restore drill and a measured load baseline exist. Not yet verified: a live deployment, the monitoring stack running against real traffic, and an agreed RPO/RTO.

### Future capabilities
- **FUT-01**: BI, forecasting, CRM automation, notifications, integrations, localization, multi-currency, voice/document intelligence, and AI actions follow stable core data and permission boundaries.
- **FUT-02**: AI cannot silently perform high-impact financial or stock actions; proposals require authorization and explicit approval.

## Out of scope until decisions are approved

| Decision | Blocks |
|---|---|
| FIFO vs moving weighted average vs other costing | Accounting-grade inventory value |
| Cash vs accrual basis and chart of accounts | General ledger and statements |
| Tax jurisdictions, rates, inclusive/exclusive treatment | Tax compliance and automated tax calculations |
| Refund, credit note, void and period-close policy | Posted document correction flows |
| Payment allocations/unapplied credits | Multi-invoice settlement |
| Branch vs warehouse hierarchy | Location-scoped inventory and access |

## Traceability

Detailed module requirements are in `UBOS_PRODUCT_REQUIREMENTS.md`; phase mapping is in `ROADMAP.md` and `UBOS_IMPLEMENTATION_PHASES.md`.
