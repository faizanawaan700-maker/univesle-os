# UBOS — Branch, Valuation & Financial Integrity: Final Decision Pack

Date: 2026-12-12 · Branch `ci/github-actions` · HEAD `bb61bde` (unchanged)
Scope: **READ-ONLY**. One new Markdown file created. No code, schema, migration,
database write, or Git change.

Continues: `docs/OPENING-STOCK-VALUATION-DEEP-RESEARCH-REVIEW.md`

Labels used exactly as specified:
`OWNER-APPROVED` · `IMPLEMENTED` · `VERIFIED` · `NOT VERIFIED` ·
`TECHNICAL GAP` · `ACCOUNTING REQUIREMENT` · `CLINE RECOMMENDATION` ·
`OWNER APPROVAL REQUIRED` · `BLOCKED`

---

## 1. Option C: decision status and provenance

### 1.1 Status of the architecture decision

**Option C (Hybrid) is recorded as OWNER-APPROVED.**

The owner has selected Option C. This pack does **not** reopen that selection,
does not propose organization-wide pooled inventory as an alternative, and does
not treat the approved direction as proof of implementation.

What is **OWNER-APPROVED**:

| Element | Content |
|---|---|
| A-9 | Inventory and operational ownership are **branch-level** |
| A-10 | Accounting remains **consolidated at organization level** |
| Consequence | Transfers, permissions, costing and reporting require explicit policies |

What is **NOT APPROVED / UNRESOLVED** (distinct from the above):

| Category | Status |
|---|---|
| Durable repository decision artifact (ADR) | **MISSING** — needs formalization |
| Location hierarchy beyond "branch" (warehouse sub-location) | **OWNER APPROVAL REQUIRED** (§2) |
| O-1 … O-7 implementation policies | **NOT APPROVED** |
| OD-1 … OD-8 valuation policies | **NOT APPROVED** |
| Technical implementation of branch inventory | **TECHNICAL GAP** (§3) |

### 1.2 Provenance gap — stated precisely

The only repository statement of the Option C decision is line 4 of
`docs/BRANCH-ARCHITECTURE.md`:

> "Owner decision: Option C (HYBRID) approved."

There is no dated sign-off artifact, no ADR record, and no verbatim approval
statement captured. Separately, `.planning/UBOS_ARCHITECTURE_ROADMAP.md` still
lists the location model as an **undecided decision gate**.

**This pack does not claim the owner never approved Option C.** The decision is
treated as valid. The gap is documentary, not substantive:

> **ADR-PROVENANCE (Low–Medium):** the approved architecture has no durable,
> dated decision record, and one planning document contradicts it. Formalizing
> the ADR is an *administrative* action, not a new decision.

---

## 2. Branch / warehouse location model

### 2.1 The question the roadmap left open

`.planning/UBOS_ARCHITECTURE_ROADMAP.md` lists, as an open gate before
branch-level stock work:

> "Location model: Branch only, warehouse only, branch containing warehouses"

Option C settled that stock is **branch-level**. It did **not** settle whether a
branch may contain sub-locations (warehouses/bins). That is the remaining gap.

### 2.2 Comparison

| Criterion | **A — Branch only** | **B — Warehouse only** | **C — Branch containing warehouses** |
|---|---|---|---|
| Stock ownership | Branch | Warehouse | Warehouse, rolled up to branch |
| Inventory uniqueness key | `(org, branch, product)` | `(org, warehouse, product)` | `(org, warehouse, product)` |
| Weighted average granularity | Per branch | Per warehouse | Per warehouse |
| Branch-level valuation | Direct (one average) | Requires aggregation | Requires aggregation, but each warehouse is exact |
| Multiple warehouses per branch | **Not representable** | Natural | Natural |
| Inter-branch transfers | Direct | Two-hop via warehouse | Two-hop, with branch roll-up |
| Intra-branch warehouse transfers | **Not representable** | Natural | Natural |
| Access control | Simple branch guard | Branch via warehouse→branch | Branch guard + optional warehouse scope |
| Reporting | Simplest | Needs branch mapping | Branch report = sum of its warehouses |
| Audit trail | Adequate | Adequate | Best (location-level movement) |
| Migration impact | **Smallest** | Medium | Largest |
| Existing data compatibility | Clean — add `branchId` | Ambiguous — which warehouse? | Ambiguous — same question as B |
| Test requirements | Branch isolation | Warehouse isolation | Both, plus roll-up reconciliation |

### 2.3 Why "add `branchId` to Inventory" is insufficient on its own

Four concrete reasons, all evidenced:

1. **Uniqueness must change.** Today `Inventory.productId` is `@unique` — one row
   per product *globally*. Adding a nullable `branchId` without replacing that
   constraint leaves the database still refusing two rows for one product.
   `@@unique([organizationId, branchId, productId])` is mandatory.
2. **Every single stock write is organization-scoped.** `operations.service.ts`
   receipt (`:880-902`), sale issue (`:630-636`), adjustment (`:386-406`),
   `void.service.ts` restore (`:51-53`, `:210-220`). Each would need the branch
   predicate or it would silently hit the wrong row.
3. **No branch authorisation exists.** `BranchAccess` appears only in team
   administration, never in a stock guard (§3.3). Adding `branchId` without a
   guard creates a false sense of isolation.
4. **`averageUnitCost()` reads `(organizationId, productId)`.** With branches it
   must read `(organizationId, branchId, productId)` or every sale in every
   branch would price off whichever row it happened to find.

### 2.4 Recommended ownership key

**CLINE RECOMMENDATION — OWNER APPROVAL REQUIRED:**

```
Inventory: @@unique([organizationId, branchId, productId])
```
as the **release-1** key, with warehouse as an *optional fourth dimension* added
only if C is chosen. Rationale: A's data model is the only one that maps cleanly
onto existing pooled rows (one branch per organization today ⇒ a one-to-one
backfill), which keeps migration risk lowest and satisfies A-9 immediately.

**However, C in §2.2 is technically superior** if the business genuinely has
multiple physical stores per branch. The decision is commercial, not technical.

**Owner must decide:** A (branch-only) or C (branch containing warehouses).
B is not recommended: a warehouse with no branch cannot satisfy A-9's branch
ownership without an invented mapping.

---

## 3. Technical evidence: branch inventory is absent

### 3.1 Verified schema

```
model Inventory
  productId  String  @unique          ← one row per product, globally
  @@unique([organizationId, productId])
```

Runtime confirmation against `ubos_verify_5ca8250138b7`:

```sql
SELECT current_database(),
 (SELECT count(*) FROM information_schema.columns
  WHERE table_name='Inventory' AND column_name='branchId');
-- ubos_verify_5ca8250138b7 | 0
```

### 3.2 Write paths

| Operation | Read scope | Write scope | Costing | Branch guard |
|---|---|---|---|---|
| Purchase receipt | org + product | product | org-pooled 6dp | **NONE** |
| Sale issue | org + product | org + product | org-pooled | **NONE** |
| Adjustment | org + product | org + product | qty only | **NONE** |
| Purchase void | org + product | org + product | recomputes avg | **NONE** |
| Sale void | org + product | org + product | qty only | **NONE** |
| Transfer | **DOES NOT EXIST** | — | — | — |

### 3.3 Branch authorisation

`git grep BranchAccess` returns hits **only** in team administration. No stock or
accounting controller references it. Stock controllers use
`OrganizationScopeGuard` + `PermissionsGuard`.

### 3.4 Status

> **TECHNICAL GAP — GAP-BRANCH-1 (High):** Option C (A-9) is `OWNER-APPROVED`
> but **NOT IMPLEMENTED**. Stock is `(organization, product)`; there is no
> branch dimension, no transfer model, and no branch authorisation.

---

## 4. Zero-cost COGS: financial correctness risk

### 4.1 What happens today

Sale flow (`operations.service.ts:619-636`):

```ts
let cogs = new Prisma.Decimal(0);
for (const line of lines) {
  const unitCost = await this.averageUnitCost(tx, org.id, line.product.id);
  cogs = cogs.plus(unitCost.mul(line.quantity));   // 6 dp
}
cogs = cogs.toDecimalPlaces(2);                     // → 2 dp
```

`averageUnitCost()` reads `Inventory.averageCost`; when on-hand > 0 it returns the
stored average **even when it is zero** (the zero-cost fix). There is **no
valuation-state check anywhere**.

`ledger.service.ts:142-144` then drops zero-value lines so the entry still balances.

### 4.2 The five required cases

| # | Case | Current behaviour | Correct? |
|---|---|---|---|
| 1 | Average cost genuinely zero | COGS 0.00 posted; line dropped | **Correct** — cost really is zero |
| 2 | Cost history missing (product existed pre-policy) | COGS 0.00 | **WRONG** — cost unknown, not zero |
| 3 | Opening valuation pending (proposed state) | State does not exist; treated as case 2 | **WRONG** |
| 4 | Inventory valued and approved | COGS = average × qty | **Correct** |
| 5 | Multi-product sale, some priced | Per-line COGS summed; unpriced lines contribute 0 | **Partially wrong** — mixed entry is plausible but understated |

### 4.3 The distinction that must exist

| State | Meaning | COGS behaviour |
|---|---|---|
| `VALUED` | Cost is known and maintained | Post COGS normally |
| `VERIFIED_ZERO_COST` | Owner has **evidence** cost is zero (donation, sample, 100% discount) | Post COGS 0.00 — legitimate |
| `VALUATION_PENDING` | Cost is **unknown** | **Refuse the sale** |

Today `resolveInventoryUnitCost` conflates `VERIFIED_ZERO_COST` with
`VALUATION_PENDING`. A product whose cost was never established posts zero COGS
and **overstates gross margin**, silently and permanently, into an immutable
journal.

### 4.4 Severity

> **VERIFIED RISK (High):** zero COGS can reach the P&L with no gate. This is a
> *financial reporting* defect, not a crash. It is invisible in the UI: the
> journal is balanced and the screen shows a healthy margin.

Analytics compounds it: `analytics.service.ts:91` reports
`grossMarginBeforeCosting = salesTotal − purchasesTotal`, which for unpriced
stock does not reflect cost at all. The limitation is disclosed in a caveat
string (`:102-104`) but the headline number is still misleading.

### 4.5 Recommended fail-closed rule

**CLINE RECOMMENDATION — OWNER APPROVAL REQUIRED:**

> A sale must be **refused** (HTTP 409) when any sold line's inventory is
> `VALUATION_PENDING`. A sale must **proceed** when the line is `VALUED` or
> `VERIFIED_ZERO_COST`.

Requirements if approved:

- **DB:** `Inventory.valuationStatus` enum (`VALUED` default, `VALUATION_PENDING`,
  `VERIFIED_ZERO_COST`); existing rows default `VALUED` (no backfill risk for
  priced stock; a one-time triage for zero-average rows with stock).
- **Service:** check inside the sale transaction, before COGS, for **every** line.
- **API:** structured error naming the offending product.
- **Tests:** the five cases in §4.2 plus multi-product mixed case; a
  `VERIFIED_ZERO_COST` sale must still post 0.00 successfully.

**Open sub-decision:** what status do *existing* zero-average rows with on-hand
stock get? `VALUED` would let them sell at zero (status quo); `VALUATION_PENDING`
would block sales until triaged. **OWNER APPROVAL REQUIRED.**

---

## 5. Purchase void after partial sales: mathematical assessment

### 5.1 The complete guard set (verified)

`void.service.ts`, purchase void:

| Guard | Line | Effect |
|---|---|---|
| Already voided | `:31-32` | reject |
| Payments exist | `:33-35` | **reject** — reverse payments first |
| Exactly one posted journal | `:190-192` | reject otherwise |
| Row lock on products | `:135-141` | `FOR UPDATE`, prevents races |
| Sufficient remaining quantity | `:153-157` | reject |
| **Stock moved out since receipt** | **`:163-176`** | **reject** |

The last guard is decisive: it refuses the void if **any** stock outflow exists
for that product after `invoice.receivedAt`.

### 5.2 Consequences for the six scenarios

`remainingValue = avg × qty − receiptValue`; `remainingAvg = remainingValue / remainingQty`

| Scenario | Reached? | Quantity | Value before | Remaining qty | Remaining value | New avg | Verdict |
|---|---|---|---|---|---|---|---|
| **A.** Void before any sale | Yes | e.g. 10 @ 10 → void 10 | 100 | 0 | 0 | 0 | **Correct** |
| **B.** Receipt + partial sale | **NO — rejected at `:163`** | — | — | — | — | — | **Protected** |
| **C.** Receipt + later purchase | Yes | 20 @ avg 12.50 | 250 | 10 | 150 | **15.00** | **Correct** |
| **D.** Partial sale + later purchase | **NO — rejected at `:163`** | — | — | — | — | — | **Protected** |
| **E.** Insufficient quantity | **NO — rejected at `:153`** | — | — | — | — | — | **Protected** |
| **F.** Multiple receipts, void one | Yes | e.g. 10@10 then 10@20 → avg 15; void 10@10 | 300 | 10 | 200 | **20.00** | **Correct** |

### 5.3 Worked numerical example (Scenario C)

Initial: 10 units @ 10.00 → value 100.
Receive 10 @ 15.00 → qty 20, avg `(100 + 150)/20 = 12.50`, value 250.
Void the **first** receipt (receiptValue = 10 × 10 = 100):
- remainingQty `20 − 10 = 10`
- remainingValue `12.50 × 20 − 100 = 150`
- remainingAvg `150 / 10 = 15.00` ✔ (equals the surviving receipt's cost)

### 5.4 Conclusion

> **Purchase-void costing is mathematically sound** for every scenario the guards
> admit. Scenarios B and D (void after partial sale) are **unreachable** — the
> outflow guard at `:163-176` prevents them. This is the correct conservative
> design: it avoids retroactive COGS restatement entirely.

**This is a stronger result than the prior review assumed.** The prior pack
flagged purchase void as "requiring further validation"; it now has a proof
sketch plus exact line references.

### 5.5 Residual risk (not a verified gap)

- **Clock-based guard.** `createdAt: { gte: invoice.receivedAt }` compares
  timestamps. If a backdated sale movement were ever created with a
  `createdAt` earlier than the receipt, the guard could miss it. Sales are
  created server-side at the current time, so this is theoretical — but it is a
  **test-worthy risk**, not a proven defect.
- **Guard is product-wide, not branch-wide.** Once branches exist, an outflow in
  branch A would block a void of a receipt in branch B for the same product.
  Conservative, but over-broad. Becomes relevant only after GAP-BRANCH-1.

### 5.6 Distinguishing the five operations

| Operation | What it is | Allowed today? |
|---|---|---|
| **Permitted unpaid-document void** | Reverse an unreconciled purchase | **Yes** — guarded |
| **Supplier return** | Physically send goods back | **Not a modelled document** — would need one |
| **Stock adjustment** | Quantity-only correction | **Yes** — never touches cost |
| **Opening valuation correction** | Set/correct opening cost | **Does not exist** |
| **General historical costing correction** | Restate past COGS | **Not permitted** — needs a new Finance Owner decision |

These are **not** interchangeable. A supplier return is a goods flow; a void is a
document reversal; an opening correction is a valuation act. Conflating them
would breach A-3.

---

## 6. OD-1 … OD-8 dependency register

Exact questions preserved. No decision marked approved on the owner's behalf.

### OD-1 — Opening valuation ledger posting [**OWNER APPROVAL REQUIRED**]
- **Exact question:** Does an opening valuation ever post to the ledger, and to which account?
- **Choices:** (a) no posting; (b) debit Inventory / credit Opening Equity.
- **Approval state:** **NOT APPROVED.** OPS-08 fixes only 2100 and 4100.
- **Evidence:** no opening-posting path (`ledger.service.ts` posts only from documents).
- **Accounting (ACCOUNTING REQUIREMENT):** (a) values inventory with no ledger
  offset and breaks the trial balance; (b) is the conventional treatment.
- **Dependency:** feeds OD-8c's control total.
- **CLINE RECOMMENDATION:** (b), **but the equity account code must be owner-chosen.**
- **Decision maker:** Owner + accountant.

### OD-2 — Finance Owner identity [**OWNER APPROVAL REQUIRED**]
- **Exact question:** Which role key authorises valuation approval?
- **Choices:** new permission `inventory.valuation.approve`, or a new role key.
- **Approval state:** **NOT APPROVED.** Existing keys: `owner`, `auditor`, custom.
- **CLINE RECOMMENDATION:** dedicated permission (leaves custom roles untouched).
- **Blocks:** OD-3.

### OD-3 — Approval threshold [**OWNER APPROVAL REQUIRED** · GATED by OD-2]
- **Exact question:** Above what value is Finance approval required; org-configurable?
- **Approval state:** **NOT APPROVED.** No threshold field exists.
- **Dependency:** meaningless without an approver (OD-2).

### OD-4 — Mandatory physical stock count [**OWNER APPROVAL REQUIRED**]
- **Exact question:** Must an approved stock count precede opening valuation?
- **Approval state:** **NOT APPROVED.** No `StockCount` model.
- **ACCOUNTING REQUIREMENT (interpretive):** a count is the only defensible
  origin for an opening *quantity*.
- **CLINE RECOMMENDATION:** yes.

### OD-5 — Foreign currency scope [**OWNER APPROVAL REQUIRED**]
- **Exact question:** Is multi-currency inventory in scope; if so, rate source and effective date?
- **Approval state:** **NOT APPROVED.** **No functional-currency field exists.**
- **ACCOUNTING REQUIREMENT:** IAS 21.21–23 requires the **transaction-date** rate for
  non-monetary inventory, never retranslated. Current rates are not a substitute.
- **CLINE RECOMMENDATION:** declare single-currency explicitly for release 1 —
  because the system cannot represent a functional currency at all.

### OD-6 — Fractional quantities [**OWNER APPROVAL REQUIRED**]
- **Exact question:** Are fractional stock quantities in scope?
- **Approval state:** **NOT APPROVED.** `Inventory.quantity` is `Int`.
- **Impact:** wide — every stock arithmetic path.
- **CLINE RECOMMENDATION:** no for release 1.

### OD-7 — Overwrite non-zero average cost [**OWNER APPROVAL REQUIRED** · GATED by OD-8]
- **Exact question:** May an approved opening valuation overwrite an existing non-zero `averageCost`?
- **Approval state:** **NOT APPROVED.**
- **Evidence:** non-zero average ⇒ real receipts already priced the product.
- **CLINE RECOMMENDATION:** **no overwrite**; require the authorized correction path
  (a new correcting document / reversal), never a silent balance rewrite.

### OD-8 — Per branch or per organization [**OWNER APPROVAL REQUIRED** — highest priority]
- **Exact question:** Is opening stock valued per branch or once per organization?
- **Choices:** OD-8a pooled; OD-8b per-branch (schema first); OD-8c per-branch + control total.
- **Approval state:** **NOT APPROVED.**
- **OD-8c status:** **prerequisites unresolved.** It requires (i) OD-8b's data
  model to exist, and (ii) OD-1's control account. It is the *end state*, not an
  independently available choice today.
- **CLINE RECOMMENDATION:** OD-8b first; OD-8c later.

### 6.1 Dependency order (for the owner's decision session)

```
0. Formalize ADR for Option C (administrative)
1. §2 location model: A (branch-only) or C (branch+warehouse)   ← decide first
2. OD-8b  (per-branch opening value)         ← depends on #1
3. OD-1   (posting account)                  ← feeds OD-8c
4. OD-2 → OD-3 (Finance Owner, threshold)
5. OD-4   (stock count)
6. OD-7   (no-overwrite rule)                ← depends on #2
7. OD-5, OD-6 (scope exclusions — independent)
```

---

## 7. Accounting research verification

**Framing:** the standards govern *financial statements*; they do **not** mandate
a branch or warehouse model.

| Topic | ACCOUNTING REQUIREMENT | UBOS policy | Technical implication | Owner approval |
|---|---|---|---|---|
| Cost of purchase — duties, freight, handling (IAS 2.11) | Included in cost | Purchases store a single `unitCost`; no landed-cost breakdown | No landed-cost fields | OD-5/landed-cost scope |
| Trade discounts/rebates (IAS 2.11) | Deducted from cost | Not modelled on purchases | — | Future |
| Excluded costs (IAS 2.16) | Not capitalised | No cost categories | — | — |
| Weighted average (IAS 2.25) | Permitted formula | **A-7 moving weighted average** | 6 dp maintained correctly | Locked |
| Standard cost (IAS 2.21) | Only if it approximates actual | Not used | — | — |
| Lower of cost and NRV (IAS 2.9) | Required measurement | **NOT IMPLEMENTED** | No NRV field or write-down | **OWNER APPROVAL REQUIRED** |
| Transaction-date rate (IAS 21.21–22) | Spot at transaction date | Not stored | No rate history | OD-5 |
| Historical-cost non-monetary (IAS 21.23) | Not retranslated | No functional currency field | Cannot comply | OD-5 |
| Advance consideration (IFRIC 22) | Rate at prepayment date | No prepayment model | Out of scope | — |
| Consolidation (IFRS 10) | Subsidiaries only | Branches are one entity | A-10 is **combination**, not consolidation | — |

**Explicitly not claimed:** IFRS does not prescribe branches, warehouses, or
branch-level weighted average. **No auditor-compliance conclusion is asserted.**
The only standards-backed gaps are lower-of-cost-and-NRV and FX.

---

## 8. Recommended implementation sequence

| # | Step | Prerequisites | Acceptance |
|---|---|---|---|
| 0 | Formalize the Option C ADR; reconcile the roadmap | Owner confirmation | Dated ADR exists |
| 1 | Decide §2 location model (A or C) | Owner | Recorded decision |
| 2 | Add `branchId`; replace `@unique` with `@@unique([org, branch, product])` | #1 | Migration validated on `ubos_verify_*` only |
| 3 | Thread branch through all six stock paths | #2 | Every write is branch-scoped; no path left org-only |
| 4 | Branch authorisation on stock endpoints | #3, O-7 | Cross-branch access → 403 |
| 5 | `valuationStatus` + fail-closed sale gate | OD-8b, §4 decision | Pending sale → 409; verified-zero sale → 0.00 OK |
| 6 | Opening valuation document (draft→pending→approved) | OD-1, OD-4 | No ledger effect before approval |
| 7 | Finance approval/rejection + threshold | OD-2, OD-3 | Preparer ≠ approver |
| 8 | Transfer model with paired movements | O-3 | No profit; org total unchanged |
| 9 | Cost-correction workflow | OD-7 | Audit before/after; no document edit |
| 10 | FX **only if** OD-5 says in scope | OD-5 | Transaction-date rate stored |
| 11 | Full test matrix on isolated DB | all | Green; DB identity asserted |

---

## 9. Test scenarios and expected outcomes

| # | Scenario | Expected | Invariant |
|---|---|---|---|
| 1 | Same product, two branches, different averages | Independent rows | No cross-contamination |
| 2 | Receipt after opening valuation | Average includes opening cost | Correct weighted average |
| 3 | Sale from branch A | Branch B untouched | B qty/cost unchanged |
| 4 | Transfer A→B | Paired movements, source cost carried | Org total unchanged |
| 5 | Partial transfer receipt | In-transit tracked | Sum reconciles |
| 6 | Transfer reversal | Both reversed | Balances restored |
| 7 | Opening qty, missing cost | Refused or pending | No zero COGS |
| 8 | Verified zero cost | Sale posts 0.00 | Explicitly allowed |
| 9 | Pending valuation sold | **409** | Fail-closed |
| 10 | Multi-product, mixed valuation | **409**, naming the product | No partial posting |
| 11 | Purchase void after partial sale | **409** at `:163` | No COGS restatement |
| 12 | Purchase void, no outflow | Succeeds; average recomputed | Matches §5.3 |
| 13 | Correction before any sale | Balance updated + audit | No document edit |
| 14 | Correction after partial sale | Per OD-7 decision | History intact |
| 15 | FX historical cost | Transaction-date rate | Not retranslated |
| 16 | Rounding at average → ledger | 6 dp → 2 dp explicit | Documented |
| 17 | Cross-branch unauthorised access | 403 | No leak |
| 18 | Duplicate opening valuation | Rejected | Idempotent |
| 19 | Audit after rejection + correction | Full history | Append-only |

None of these has been executed. They are **design only.**

---

## 10. Explicit implementation blockers

| ID | Blocker | Status |
|---|---|---|
| BLK-1 | Option C has no durable ADR; roadmap contradicts it | **OWNER APPROVAL REQUIRED** (administrative) |
| BLK-2 | Location model (branch-only vs branch+warehouse) undecided | **OWNER APPROVAL REQUIRED** |
| BLK-3 | Branch inventory not implemented (GAP-BRANCH-1) | **TECHNICAL GAP** (verified absent) |
| BLK-4 | Zero COGS can reach P&L with no gate | **VERIFIED RISK (High)** |
| BLK-5 | OD-1 ledger posting account unchosen | **OWNER APPROVAL REQUIRED** |
| BLK-6 | No functional-currency field; IAS 21 unmet | **TECHNICAL GAP** |
| BLK-7 | Lower of cost and NRV absent | **ACCOUNTING REQUIREMENT** unmet |
| BLK-8 | `OPS-08-verification-report.md` truncated; its 61/19 counts are stale | **NOT VERIFIED** |
| BLK-9 | O-1…O-7 branch policies unanswered | **OWNER APPROVAL REQUIRED** |

---

## 11. What can be implemented after approval

Safe once the listed prerequisites are approved:

1. **Fail-closed valuation gate** (BLK-4) — highest value, lowest schema impact,
   and it does not depend on branches. Requires only the §4.5 sub-decision.
2. **Write the cost-precision policy** — documentation, no code.
3. **Formalize the Option C ADR** (BLK-1) — documentation.
4. **Branch schema + threading** — after BLK-2 and O-1/O-2.
5. **Branch authorisation** — after #4 and O-7.

## 12. What must remain blocked

- Any opening-valuation record or posting (needs OD-1, OD-4, OD-8b).
- Any transfer implementation (needs the location model + O-3).
- Any FX implementation (needs OD-5; no functional-currency field exists).
- Any change to `averageCost` outside the existing authorized void path.
- Any claim of IFRS/auditor compliance.
- Any migration before BLK-2 is decided.

---

## 13. Final position

**NOT READY FOR IMPLEMENTATION.**

The costing engine itself is sound: moving weighted average is correct at 6 dp,
and purchase void is **mathematically proven safe** for every scenario its guards
admit — including the fact that void-after-partial-sale is *rejected*, which is
the conservative and correct behaviour.

The blockers are architectural and decisional, not defects in arithmetic:

- The approved branch architecture has **no ADR** and **no implementation**.
- The location model is **undecided**.
- Eight financial policies are **unanswered**.
- Zero COGS can reach the P&L **today**, unguarded.

**The single highest-value action available now** is the fail-closed valuation
gate (§4.5) — it protects financial reporting immediately, independent of every
branch decision.

**The single most important decision** is §2: branch-only or branch-with-warehouses.
Nothing downstream can be modelled until that is answered.
