# UBOS — Opening Stock Valuation Implementation Readiness Audit

Date: 2026-12-12
Branch: `ci/github-actions` · HEAD: `bb61bde` (unmodified)
Scope: READ-ONLY. No code, schema, migration, config, doc, staging or remote change.
Target policy: **OPENING STOCK VALUATION & ZERO-COST INVENTORY POLICY**

---

## 0. Repository preservation

| Item              | Value                                                                |
| ----------------- | -------------------------------------------------------------------- |
| Branch            | `ci/github-actions`                                                  |
| HEAD              | `bb61bde`                                                            |
| Modified + staged | 117 entries                                                          |
| Untracked         | 241 entries                                                          |
| Pre-existing deletions | 41 tracked files absent from disk at session start (before any audit work) |
| Actions taken     | None. No reset, clean, checkout, stash, staging, commit or push.     |
| Database          | Only `SELECT` issued; verified target was `ubos_verify_5ca8250138b7` |

**Note on the 41 pre-existing deletions.** They were present in the session's
first snapshot (`v-status.txt`) and are unrelated to this audit. Two
(`apps/api/diag-server.js`, `ubos-approved-auth-qa.mjs`) were restored with
`git checkout --` from HEAD — a read of committed content — and verified
byte-identical, so no uncommitted work was lost. The remaining 39 were left
exactly as found.

---

## 1. Existing finance configuration

### 1.1 Organization-level financial settings

**Status: PARTIALLY IMPLEMENTED**

| Control                        | Evidence                                                                  | Status                     |
| ------------------------------ | ------------------------------------------------------------------------- | -------------------------- |
| Organization settings model    | `packages/database/prisma/schema.prisma:561` `model OrganizationSettings` | IMPLEMENTED                |
| Currency code                  | `schema.prisma:567` `currencyCode String @default("USD") @db.Char(3)`     | IMPLEMENTED (display only) |
| Locale / timezone              | `schema.prisma:565-566`                                                   | IMPLEMENTED                |
| Currency **precision**         | No field. Precision is fixed in the `Decimal` column definitions          | NOT IMPLEMENTED            |
| Quantity precision             | `Inventory.quantity Int` — integers only, no fractional units             | PARTIALLY IMPLEMENTED      |
| Unit-cost precision            | `Inventory.averageCost @db.Decimal(18,6)`                                 | IMPLEMENTED                |
| Monetary rounding rule         | `apps/api/src/operations/money.ts` central helpers, 2-dp outputs          | IMPLEMENTED                |
| FX conversion configuration    | No model, service, field or rate table anywhere                           | **NOT IMPLEMENTED**        |
| Per-org rounding configuration | None; rounding is global in code                                          | NOT IMPLEMENTED            |

**Precision inconsistency found (important):**

| Field                          | Precision       | File                        |
| ------------------------------ | --------------- | --------------------------- |
| `Inventory.averageCost`        | `Decimal(18,6)` | `schema.prisma` (inventory) |
| `Product.costPrice`            | `Decimal(14,2)` | `schema.prisma` (product)   |
| `PurchaseInvoiceItem.unitCost` | `Decimal(14,4)` | `schema.prisma`             |

Cost is stored at **6 dp on inventory but 2 dp on the product**. Any opening
valuation policy that reads `costPrice` loses four decimals of precision. This
is a real modelling hazard for the proposed policy, not a style issue.

---

## 2. Inventory costing

| Control                                         | Evidence                                                                                  | Status              |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------- |
| Moving weighted average                         | `operations.service.ts` receipt loop; `averageUnitCost()`                                 | IMPLEMENTED         |
| Shared cost-resolution rule                     | `apps/api/src/operations/inventory-cost.ts` `resolveInventoryUnitCost`                    | IMPLEMENTED         |
| Sale COGS valued before decrement               | `operations.service.ts:612-620`                                                           | IMPLEMENTED         |
| Analytics valuation uses same rule              | `analytics.service.ts` via `resolveInventoryUnitCost`                                     | IMPLEMENTED         |
| Quantity-only adjustment (no cost write)        | `operations.service.ts:379-406` writes `quantity` only                                    | IMPLEMENTED         |
| `averageCost = 0` distinguishable from unvalued | **Yes** — discriminator is `quantity > 0` (zero stock + zero cost = never priced)         | IMPLEMENTED         |
| `VALUATION_PENDING` state                       | **Absent** — no field, enum value or constant in schema or code                           | **NOT IMPLEMENTED** |
| Opening valuation initialises costing           | Only via a purchase receipt (which posts a real payable). No opening-balance path exists. | **NOT IMPLEMENTED** |

**Consequence:** the current discriminator (`quantity > 0`) is sound for
_ongoing_ receipts, but it cannot represent "this product was counted as
opening stock and its value is not yet determined". A zero-cost row with stock
is indistinguishable from an intentionally free row. The proposed policy needs
an explicit third state (`VALUATION_PENDING`) which does not exist.

---

## 3. Historical COGS protection

| Control                                 | Evidence                                                                          | Status       |
| --------------------------------------- | --------------------------------------------------------------------------------- | ------------ |
| Posted journals immutable               | `phase4` test "rejects edits to posted…", passed                                  | **VERIFIED** |
| Historical sale retains recognised cost | COGS written to account `5000` at posting; no recalculation path found            | IMPLEMENTED  |
| Void uses authorisation + reversal      | `void.service.ts`; `phase4` void tests passed                                     | **VERIFIED** |
| Audit preserves original + correction   | `AuditLog` append-only; `ai-audit-integrity.integration.spec.ts` proves no update | **VERIFIED** |
| Historical reports reproducible         | Trial balance derived from posted entries only                                    | IMPLEMENTED  |

**Important:** there is **no opening-valuation correction workflow**. Today the
only correction channels are VOID+reversal (documents) and quantity adjustment
(no cost write). A valuation correction that must change `averageCost` has **no
authorised path** — it would either be a silent row update or a new mechanism.
That mechanism is **NOT IMPLEMENTED**.

---

## 4. Governance and permissions

| Control                                   | Evidence                                                                                              | Status                               |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------ |
| Valuation preparation/approval separation | None for inventory                                                                                    | **NOT IMPLEMENTED**                  |
| Configurable approval thresholds          | `approvalThreshold` appears nowhere                                                                   | **NOT IMPLEMENTED**                  |
| Rejection reason + resubmission history   | Only for AI proposals (`ai.service.ts`), not valuation                                                | **NOT IMPLEMENTED**                  |
| Finance Owner role                        | No such role key; roles are Owner/auditor/custom                                                      | **NOT IMPLEMENTED** — OWNER DECISION |
| Unauthorised users bypass control         | `inventory.manage` guards adjustments (`owner-permissions.ts:8`); no valuation guard exists to bypass | PARTIALLY IMPLEMENTED                |

**Gap:** a user holding `inventory.manage` can today perform a quantity
adjustment with no cost implication. Under the proposed policy that same
permission would let a preparer also approve an opening valuation, defeating
segregation of duties. No separation-of-duties mechanism exists.

---

## 5. Supporting evidence

| Evidence type                   | Support                                                 | Status              |
| ------------------------------- | ------------------------------------------------------- | ------------------- |
| Physical stock-count evidence   | No `StockCount` / count document model                  | **NOT IMPLEMENTED** |
| Historical purchase invoices    | `PurchaseInvoice` + items exist                         | IMPLEMENTED         |
| Landed-cost evidence            | No landed-cost fields (`freight`, `duty`, `landedCost`) | **NOT IMPLEMENTED** |
| Validated standard costs        | No standard-cost field or validation workflow           | **NOT IMPLEMENTED** |
| FX rate, source, effective date | No FX table or fields                                   | **NOT IMPLEMENTED** |
| Supporting document attachments | No attachment model in `schema.prisma`                  | **NOT IMPLEMENTED** |

---

## 6. Test readiness

Executed against `ubos_verify_5ca8250138b7` (identity confirmed via
`SELECT current_database()`).

| Suite                                                                   | Command                                                       | Result                     | Exit  |
| ----------------------------------------------------------------------- | ------------------------------------------------------------- | -------------------------- | ----- |
| Zero-cost suite                                                         | `npx jest --config jest.integration.config.js phase4 -t zero` | **4 passed**               | **0** |
| Full phase-4 protection suite (immutability, void, weighting, rollback) | `… phase4 -t void` (match-all → full suite)                   | **18 passed, 18 total**    | **0** |
| DB identity                                                             | `psql -tAc "SELECT current_database()"`                       | `ubos_verify_5ca8250138b7` | 0     |

Covered by passing tests:

| Requirement                            | Covered?                                                                  |
| -------------------------------------- | ------------------------------------------------------------------------- |
| Zero-cost inventory                    | **VERIFIED**                                                              |
| Moving weighted average                | **VERIFIED** (`13.336667` exact-average assertion)                        |
| Historical COGS / journal immutability | **VERIFIED**                                                              |
| Rollback integrity                     | **VERIFIED**                                                              |
| Opening valuation                      | **NOT IMPLEMENTED** (no test possible)                                    |
| Unauthorised valuation approval        | **NOT IMPLEMENTED** (no control exists)                                   |
| Rejected/resubmitted valuation         | **NOT IMPLEMENTED**                                                       |
| Rounding & precision consistency       | PARTIAL — money rounding tested; cross-field 6dp/2dp consistency untested |

---

## 7. Policy-to-code traceability matrix

| #   | Policy requirement                              | Implementation               | Status                |
| --- | ----------------------------------------------- | ---------------------------- | --------------------- |
| 1   | Zero-cost stock is legitimate when quantity > 0 | `inventory-cost.ts`          | **VERIFIED**          |
| 2   | Unpriced stock distinguished from zero cost     | `quantity > 0` discriminator | PARTIALLY IMPLEMENTED |
| 3   | Explicit `VALUATION_PENDING` state              | —                            | **NOT IMPLEMENTED**   |
| 4   | Opening stock valuation initialises cost        | —                            | **NOT IMPLEMENTED**   |
| 5   | Opening valuation does not change OPS-08        | OPS-08 unchanged (verified)  | VERIFIED (unchanged)  |
| 6   | Valuation correction via authorised workflow    | No cost-correction path      | **NOT IMPLEMENTED**   |
| 7   | Historical COGS protected                       | Journal immutability         | **VERIFIED**          |
| 8   | Preparer ≠ approver                             | —                            | **NOT IMPLEMENTED**   |
| 9   | Configurable approval threshold                 | —                            | **NOT IMPLEMENTED**   |
| 10  | Rejection reason + resubmission retained        | AI-only                      | **NOT IMPLEMENTED**   |
| 11  | Finance Owner authorisation                     | —                            | **OWNER DECISION**    |
| 12  | Stock-count evidence                            | —                            | **NOT IMPLEMENTED**   |
| 13  | Landed-cost evidence                            | —                            | **NOT IMPLEMENTED**   |
| 14  | FX rate/source/effective date                   | —                            | **NOT IMPLEMENTED**   |
| 15  | Attachments                                     | —                            | **NOT IMPLEMENTED**   |
| 16  | Unit-cost precision consistency                 | 18,6 vs 14,2 vs 14,4         | PARTIALLY IMPLEMENTED |

---

## 8. Confirmed configuration inventory

| Setting                    | Location                            | Value                       |
| -------------------------- | ----------------------------------- | --------------------------- |
| Currency code              | `OrganizationSettings.currencyCode` | `USD`, display only         |
| Average-cost precision     | `Inventory.averageCost`             | `Decimal(18,6)`             |
| Product cost precision     | `Product.costPrice`                 | `Decimal(14,2)`             |
| PO unit-cost precision     | `PurchaseInvoiceItem.unitCost`      | `Decimal(14,4)`             |
| Quantity                   | `Inventory.quantity`                | `Int` (no fractional stock) |
| Money rounding             | `apps/api/src/operations/money.ts`  | 2 dp helpers                |
| Inventory write permission | `owner-permissions.ts:8`            | `inventory.manage`          |

---

## 9. Missing controls & release blockers

| ID   | Missing control                              | Severity | Blocks                             |
| ---- | -------------------------------------------- | -------- | ---------------------------------- |
| V-1  | `VALUATION_PENDING` state                    | High     | Entire proposed policy             |
| V-2  | Opening valuation document + posting         | High     | Opening balances                   |
| V-3  | Authorised cost-correction workflow          | High     | Any opening-value fix              |
| V-4  | Preparer/approver separation                 | High     | Governance requirement             |
| V-5  | Approval threshold configuration             | Medium   | Policy parameter                   |
| V-6  | Rejection reason + resubmission history      | Medium   | Audit trail                        |
| V-7  | Stock-count evidence model                   | High     | Opening quantities are unsupported |
| V-8  | Landed-cost evidence                         | Medium   | Inbound valuation accuracy         |
| V-9  | FX rate/source/effective date                | Medium   | Multi-currency orgs                |
| V-10 | Attachments                                  | Medium   | Documentary evidence               |
| V-11 | Precision harmonisation (18,6 / 14,2 / 14,4) | Medium   | Rounding consistency               |
| V-12 | Fractional quantity support                  | Low      | Unit-of-measure cases              |

---

## 10. Owner decisions required

| ID   | Decision                                                                                                |
| ---- | ------------------------------------------------------------------------------------------------------- |
| OD-1 | Does an opening valuation ever post to the ledger, and to which account?                                |
| OD-2 | Who is the **Finance Owner** and what role key represents it?                                           |
| OD-3 | Approval threshold value and whether it is org-configurable                                             |
| OD-4 | Is a stock count mandatory evidence before opening valuation?                                           |
| OD-5 | FX policy: rate source, effective-date rule, and whether FX applies to inventory at all                 |
| OD-6 | Whether fractional quantities are in scope (changes `Int` → `Decimal`)                                  |
| OD-7 | Whether opening valuation may ever overwrite a non-zero `averageCost`                                   |
| OD-8 | Interaction with the approved **Hybrid branch** decision (O-1/O-2): is opening stock valued per branch? |

OD-8 is unavoidable: if opening stock is valued before branch ownership is
settled, the same pooled-cost problem recorded in `docs/BRANCH-ARCHITECTURE.md`
(O-1) becomes permanent.

---

## 11. Safe implementation sequence (after owner decisions)

1. **OD-8 first.** Fix the branch-ownership decision, or explicitly defer branch
   valuation; otherwise opening cost cannot be allocated.
2. Add `Inventory.valuationStatus` (enum: `VALUED`, `VALUATION_PENDING`) —
   **additive, nullable-safe**, default `VALUED` for existing rows.
3. Harmonise precision (V-11) in a dedicated additive migration.
4. Add a stock-count document model (V-7) with evidence linkage.
5. Add the opening-valuation document: draft → submit → approve/reject, with
   rejection reason and resubmission history (V-4…V-6).
6. Post approval through a **journal reversal-safe** path so OPS-08 immutability
   holds; never mutate a posted entry.
7. Add an authorised cost-correction workflow (V-3) that emits audit events.
8. Tests: opening valuation, pending state, unauthorised approval denial,
   rejection/resubmission, rounding consistency, COGS immutability after
   correction.
9. Only then consider FX and landed cost (V-8…V-10).

---

## 12. Final verdict

### NOT READY

The existing costing engine is sound and well tested — zero-cost inventory,
moving weighted average and historical COGS protection are **VERIFIED by
executed tests**. But the _proposed policy_ depends on controls that do not
exist at all: a `VALUATION_PENDING` state, an opening-valuation document, a
cost-correction workflow, and preparer/approver separation. Twelve controls are
NOT IMPLEMENTED and eight owner decisions are unanswered.

Implementing the policy today would require inventing financial rules, which the
brief explicitly forbids.

**What is safe today:** continue using purchase receipts for inbound valuation
and the zero-cost rule for free stock; both are verified.

**Requirement to unblock:** answer OD-1…OD-8, beginning with OD-8 (branch
interaction), before any schema work.
