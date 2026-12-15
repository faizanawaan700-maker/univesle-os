# UBOS — Opening Stock Valuation: Owner Decisions & Branch Costing Dependency

Date: 2026-12-12
Branch: `ci/github-actions` · HEAD: `bb61bde` (unmodified)
Scope: **READ-ONLY**. No code, schema, migration, database write, or Git change.
Inputs read in full: `docs/OPENING-STOCK-VALUATION-IMPLEMENTATION-AUDIT.md`,
`docs/BRANCH-ARCHITECTURE.md`, `.planning/OPS-08-policy-decision.md`, and the
approved Hybrid Option C decision.

**Corrections to the prior audit found during this trace** (evidence in §3):

- `PurchaseInvoiceItem.unitCost` is **`Decimal(14,2)`**, not `(14,4)`.
- `Product.costPrice` **is overwritten on every receipt** (`operations.service.ts:917`),
  which the prior audit did not note. This directly affects opening valuation.

---

## 1. Approved decisions (already resolved — not reopened)

These are **closed**. Nothing below proposes to change them.

| ID | Decision | Source | Status |
|---|---|---|---|
| A-1 | Fixed tax → account **2100** | OPS-08 | **APPROVED** |
| A-2 | One invoice-level discount → **4100**, capped at subtotal | OPS-08 | **APPROVED** |
| A-3 | Posted documents are **immutable** | OPS-08 | **APPROVED** |
| A-4 | Corrections use **VOIDED + reversal** | OPS-08 | **APPROVED** |
| A-5 | Only **unpaid** documents may be voided; stock restored | OPS-08 | **APPROVED** |
| A-6 | Payment target is `saleId XOR purchaseInvoiceId` (DB CHECK) | OPS-08 | **APPROVED** |
| A-7 | **Moving weighted-average** costing | OPS-08 | **APPROVED** |
| A-8 | **Accrual** basis: sale creates AR, payment settles it | OPS-08 | **APPROVED** |
| A-9 | **Hybrid Option C**: branch-owned inventory, consolidated ledger | Architecture v1.0 | **APPROVED** |
| A-10 | Journals stay organization-level; branch is a reporting dimension | Architecture v1.0 §2.1 | **APPROVED** |

---

## 2. Task 1 — OD-8: the dependency that blocks everything

### 2.1 What OD-8 actually asks

> *Is opening stock valued **per branch** or **once for the organization**?*

Exact wording is deliberately narrow. OD-8 is **not** "should we do branches" —
A-9 already answered that: branch-owned inventory **is** the approved direction.
OD-8 asks only *where the opening valuation lands*: one pooled organization value,
or one value per `(product, branch)`.

### 2.2 Why it blocks opening valuation

Today inventory is pooled:

| Fact | Evidence |
|---|---|
| One row per product per organization | `Inventory.productId String @unique` |
| Weighted average pooled | `@@unique([organizationId, productId])` |
| No branch on any stock record | only `BranchAccess.branchId` exists |

Opening valuation writes the **first** `averageCost` a product ever has. If it
writes a pooled organization value today, then when branch inventory is
introduced (A-9) there are exactly two outcomes, both bad:

1. **Split the opening value across branches** — requires an allocation basis
   that does not exist in any data. This is precisely the O-1 problem in
   `BRANCH-ARCHITECTURE.md` §6, now made permanent.
2. **Re-derive per-branch opening values later** — requires reversing the
   organization-level opening entry, which collides with A-3 (immutability).

So OD-8 is not a preference. It decides whether the opening valuation can be
written **once, correctly**, or must be **reversed** later.

### 2.3 How opening valuation interacts with each affected area

| Area | Interaction | Consequence if OD-8 unanswered |
|---|---|---|
| **Branch ownership** | Opening value must belong to a `(product, branch)` if branches own stock | Organization-level opening value cannot later be attributed without an invented allocation rule |
| **Pooled inventory** | One row now; per-branch later | Writing pooled first means every branch shares one average, so branch P&L is meaningless |
| **Moving weighted average (A-7)** | Opening cost becomes the **first term** of every future weighted average | A wrong opening basis corrupts every subsequent receipt's average, permanently, without any reversal mechanism |
| **Inter-branch transfers** | Transfer assumes two branches already hold independent averages (O-3) | With one pooled average there is no transfer economics to compute; transfers would be no-ops financially |
| **Historical COGS (A-3/A-4)** | Opening cost feeds COGS on the first sale | Immutability means an incorrect opening cost propagates into unchangeable journal entries |
| **Consolidated accounting (A-8)** | Journals are organization-level | Opening value must reconcile to a consolidated ledger balance regardless of how it is stored per branch |

### 2.4 What OD-8 concretely decides

| Option | Meaning | Consequence |
|---|---|---|
| **OD-8a** | Defer branches; opening value is organization-pooled | Opening valuation can ship now, but must be re-done when O-1 is resolved; carries reversal risk under A-3 |
| **OD-8b** | Opening value is per `(product, branch)` | Requires branch-owned inventory schema **first** — which needs O-1/O-2/O-7 |
| **OD-8c** | Opening value per branch, with an explicit organization-level control total | Adds a reconciliation control without inventing allocation; consistent with A-10 |

**Recommended: OD-8c**, and only because it is the only option that is
consistent with both A-9 (branches own stock) and A-10 (consolidated ledger)
without inventing an allocation basis. It still requires O-1/O-2 to be decided
for existing stock — but it does **not** force a reversal of the opening entry.

> **This recommendation restates no financial rule.** It only selects a storage
> boundary that both approved decisions already imply.

---

## 3. Task 3 — Precision trace (do this before any migration)

### 3.1 Verified column precisions

Executed against `ubos_verify_5ca8250138b7`:

```sql
SELECT table_name, column_name, numeric_precision, numeric_scale
FROM information_schema.columns
WHERE column_name IN ('averageCost','costPrice','unitCost','total','lineTotal','debit','credit');
```

| Table | Column | Precision | Scale |
|---|---|---|---|
| Inventory | averageCost | 18 | **6** |
| Product | costPrice | 14 | **2** |
| PurchaseInvoiceItem | unitCost | 14 | **2**  ← corrected |
| PurchaseInvoiceItem | lineTotal | 14 | 2 |
| SaleItem | lineTotal | 14 | 2 |
| Sale / PurchaseInvoice | total | 14 | 2 |
| JournalEntryLine | debit / credit | 14 | 2 |

### 3.2 Every rounding and conversion point

| # | Location | Operation | Precision effect |
|---|---|---|---|
| R1 | `operations.service.ts:844` | `unitCost × quantity → toDecimalPlaces(2)` | Purchase line total loses sub-cent precision |
| R2 | `operations.service.ts:900` | weighted average → `toDecimalPlaces(6)` | **6 dp — correct for cost** |
| R3 | `operations.service.ts:917` | `product.costPrice = line.unitCost` | **`unitCost` (2 dp) overwrites `costPrice` (2 dp)** — lossless, but the product price is replaced on every receipt |
| R4 | `operations.service.ts:136` | `averageUnitCost` → `toDecimalPlaces(6)` | 6 dp preserved |
| R5 | `operations.service.ts:627` | `cogs → toDecimalPlaces(2)` | **COGS truncated to 2 dp before posting** |
| R6 | `ledger.service.ts` | `debit`/`credit` stored `Decimal(14,2)` | Journal is 2 dp; any 6-dp cost is rounded at the ledger boundary |
| R7 | `money.ts:22,25,26,31` | subtotal/tax/discount/total → `toDecimalPlaces(2)` | Revenue side is strictly 2 dp |
| R8 | `operations.service.ts:610` | sale `lineTotal` → 2 dp | 2 dp |
| R9 | `operations.service.ts:1138` | `costValue` → 2 dp | Reporting value 2 dp |

### 3.3 The actual data-loss path

```
PurchaseInvoiceItem.unitCost  Decimal(14,2)   ← input cost, 2 dp
        │
        ▼  R2: weighted average
Inventory.averageCost        Decimal(18,6)   ← canonical cost, 6 dp  ✔
        │
        ├─► R4 averageUnitCost() → 6 dp ─────► COGS calc
        │                                          │
        │                                     R5: toDecimalPlaces(2)
        │                                          ▼
        └──────────────────────────────────► JournalEntryLine.debit Decimal(14,2)
```

**Findings:**

1. **The 6 dp average is real and correct.** Cost is stored at 6 dp and read at
   6 dp. `13.336667` in the phase-4 test proves this survives a real round-trip.
2. **The loss point is R5 → R6**, not the storage of `averageCost`. COGS is
   deliberately truncated to 2 dp before posting, because the ledger is
   `Decimal(14,2)`. That is a *policy* choice (money is 2 dp), not a bug.
3. **`costPrice` is NOT a cost of record.** R3 overwrites it on every receipt.
   Any opening valuation that reads `costPrice` reads the *last receipt price*,
   not the moving average. The prior audit's "loses four decimals" claim is
   directionally right but mis-attributed: the real hazard is that `costPrice`
   is a *mirror of the last receipt*, not a lagging average.
4. **`resolveInventoryUnitCost` only reads `costPrice` when quantity = 0**, so
   the mirror is harmless today. It becomes harmful if opening valuation seeds
   quantity **without** setting `averageCost`.

**Conclusion for Task 3:** no schema migration is required to *understand* the
flow, and none should be proposed until OD-8 is settled. If precision is later
harmonised, the only justified changes are widening `unitCost` to `(14,4)` or
documenting 2 dp as intentional — that is an **owner decision**, not engineering.

---

## 4. Task 2 — Owner decision register (OD-1 … OD-8)

### 4.1 Status summary

| ID | Decision | Status | Blocked by |
|---|---|---|---|
| OD-1 | Does opening valuation post to the ledger, and to which account? | **PENDING — OWNER** | — |
| OD-2 | Who is the Finance Owner (role key)? | **PENDING — OWNER** | — |
| OD-3 | Approval threshold value; org-configurable? | **PENDING — OWNER** | OD-2 |
| OD-4 | Is a stock count mandatory before opening valuation? | **PENDING — OWNER** | — |
| OD-5 | FX policy: source, effective date, applies to inventory? | **PENDING — OWNER** | — |
| OD-6 | Fractional quantities in scope? | **PENDING — OWNER** | — |
| OD-7 | May opening valuation overwrite a non-zero `averageCost`? | **PENDING — OWNER** | OD-8, O-1 |
| OD-8 | Opening stock valued per branch or per organization? | **PENDING — OWNER** | O-1, O-2, O-7 |

### 4.2 Register detail

**OD-1 — Ledger posting of opening valuation**

| | |
|---|---|
| Question | Does an opening valuation ever post to the general ledger? If yes, to which accounts (inventory vs. equity/opening-balance account)? |
| Why it matters | An unposted opening value still drives COGS (A-7), so inventory would be valued while the ledger shows no offsetting balance — breaking the trial balance. |
| Options documented | None in OPS-08. OPS-08 fixes 2100/4100 only for tax/discount. |
| Accounting consequence | Posting requires a debit to inventory and a credit to an opening-equity account. **Choosing that account is a policy act.** |
| Technical consequence | Must use the reversal-safe posting path so A-3 holds. |
| Recommendation | Deferred — no approved account exists. |
| Owner approval | **Required.** Engineering must not pick the equity account. |

**OD-2 — Finance Owner identity**

| | |
|---|---|
| Question | Which role key represents the Finance Owner who approves valuations? |
| Why it matters | Without it, approval cannot be gated; anyone with `inventory.manage` could approve. |
| Options documented | Existing keys: `owner`, `auditor`, custom roles. No finance role exists. |
| Consequence | New permission key such as `inventory.valuation.approve`, held only by that role. |
| Recommendation | A dedicated permission, not a new role key, so existing custom roles are unaffected. |
| Owner approval | **Required** — role/permission naming is a governance choice. |

**OD-3 — Approval threshold**

| | |
|---|---|
| Question | Above what value does a valuation require Finance Owner approval? Is it per-organization configurable? |
| Why it matters | Segregation of duties (A-9 §2.5) is pointless if everything needs approval or nothing does. |
| Options documented | None. No threshold field exists. |
| Consequence | `OrganizationSettings` gains a threshold; code enforces at submit time. |
| Recommendation | Deferred — no approved number exists. |
| Owner approval | **Required.** Blocked by OD-2 (needs an approver to threshold against). |

**OD-4 — Stock count as mandatory evidence**

| | |
|---|---|
| Question | Must a physical stock count exist and be approved before an opening valuation is accepted? |
| Why it matters | Opening **quantities** currently have no documentary source. Without a count, quantities are asserted. |
| Options documented | None. No `StockCount` model. |
| Consequence | Requires a count document model (V-7) plus evidence linkage (V-10). |
| Recommendation | **Yes** — a count is the only defensible origin for an opening quantity. |
| Owner approval | **Required.** |

**OD-5 — FX policy**

| | |
|---|---|
| Question | Is multi-currency inventory in scope? If yes: rate source, effective-date rule, and rate applied at receipt vs. at valuation. |
| Why it matters | Applying a different rate at valuation than at receipt creates a revaluation gain/loss needing an account. |
| Options documented | None. No FX table. |
| Consequence | Only relevant if `currencyCode` can differ from the ledger currency. |
| Recommendation | **Out of scope for the first release**; `currencyCode` is display-only today. |
| Owner approval | **Required** to confirm exclusion. |

**OD-6 — Fractional quantities**

| | |
|---|---|
| Question | Are fractional stock quantities in scope? |
| Why it matters | `Inventory.quantity` is `Int`. Changing to `Decimal` touches every stock write, COGS calculation and report. |
| Options documented | None. |
| Consequence | Wide-blast schema change; all quantity arithmetic must switch to Decimal. |
| Recommendation | **No** for the first release — `Int` is currently consistent end to end. |
| Owner approval | **Required.** |

**OD-7 — Overwriting a non-zero `averageCost`**

| | |
|---|---|
| Question | May an approved opening valuation overwrite an existing non-zero `averageCost`? |
| Why it matters | A non-zero average means real receipts already priced that product; overwriting changes the basis of future COGS. |
| Options documented | None. |
| Consequence | If yes, requires V-3 cost-correction workflow plus audit of before/after values. If no, opening valuation applies only to zero-stock/zero-cost rows. |
| Recommendation | **No overwrite** — reject and require a documented correction via V-3. |
| Owner approval | **Required.** Blocked by OD-8 (branch attribution must exist first). |

**OD-8 — Branch vs. organization opening valuation**

| | |
|---|---|
| Question | Is opening stock valued per branch or once per organization? |
| Why it matters | See §2. This is the gate for all schema work. |
| Options documented | OD-8a (pooled now), OD-8b (per branch, branch schema first), OD-8c (per branch + organization control total). |
| Consequence | OD-8a forces a later reversal (conflicts with A-3); OD-8b needs O-1/O-2/O-7; OD-8c reconciles to A-10. |
| Recommendation | **OD-8c**, with O-1/O-2 still required for *existing* stock. |
| Owner approval | **Required — highest priority.** |

### 4.3 Dependency graph

```
OD-8 ──► OD-7 ──► (cost-correction workflow V-3)
  │
  └──► branch schema work (needs O-1, O-2, O-7 from BRANCH-ARCHITECTURE)

OD-2 ──► OD-3

OD-1 ──► (posting path)     OD-4 ──► (count model V-7)
OD-5, OD-6 — independent, decide scope only
```

**Ungated (can be answered immediately):** OD-2, OD-4, OD-5, OD-6.
**Gated:** OD-3 (needs OD-2), OD-7 (needs OD-8), OD-8 (needs O-1/O-2 for existing stock).

---

## 5. Task 4 — Dependency-ordered implementation plan

Nothing below may start until OD-8 is answered.

| # | Item | Prerequisites | Acceptance criteria |
|---|---|---|---|
| 1 | **Precision decision** (V-11) | OD-5/OD-6 scope answer | Written statement that `unitCost` 2 dp and journal 2 dp are intentional, or a widening migration with tests. No code change until decided. |
| 2 | **Opening valuation record** (V-2) | OD-8, OD-1 | Model holds product, quantity, unit cost, branch (or null), state; no ledger effect until approved |
| 3 | **`VALUATION_PENDING` lifecycle** (V-1) | #2 | Enum on `Inventory`; existing rows default `VALUED`; sale of a `VALUATION_PENDING` row is refused with a clear error |
| 4 | **Evidence attachments** (V-10) | #2 | Documents attach to a valuation; no secret/credential storage; deletion is soft |
| 5 | **Physical stock verification** (V-7) | OD-4 | Count document with approver; valuation quantity must trace to an approved count when OD-4 = yes |
| 6 | **Finance approval/rejection** (V-4…V-6) | OD-2, OD-3 | Preparer cannot approve; rejection requires a reason; resubmission retains full history; denial test proves 403 |
| 7 | **FX + landed cost** (V-8, V-9) | OD-5 scope | Only if in scope; otherwise documented as out of scope |
| 8 | **Historical COGS protection** (V-3) | OD-7, #3 | No posted entry is ever updated; correction emits a reversal + new entry; audit shows before/after |
| 9 | **Precision & rounding enforcement** | #1 | Property tests: average cost survives 6 dp round-trip; COGS 2 dp is explicit at the ledger boundary |
| 10 | **Tests + isolated verification** | all above | Full suite green on `ubos_verify_*`; DB identity asserted before running |

---

## 6. Final output

### Decisions already approved
A-1 … A-10 (OPS-08 ×8 plus Hybrid Option C and consolidated ledger). **Not reopened.**

### Decisions still requiring the owner's choice
| Ungated — answer now | Gated — answer after a prerequisite |
|---|---|
| OD-2 (Finance Owner role) | OD-3 (needs OD-2) |
| OD-4 (stock count mandatory?) | OD-7 (needs OD-8) |
| OD-5 (FX in scope?) | OD-8 (needs O-1/O-2 for existing stock) |
| OD-6 (fractional quantities?) | |

### Decisions blocked by other decisions
- OD-3 ← OD-2
- OD-7 ← OD-8
- OD-8 ← O-1, O-2 (from `BRANCH-ARCHITECTURE.md` §6)

### Safe next implementation step
**Do not write code or a migration.** The single safe next action is an owner
answer to **OD-8**, choosing among OD-8a / OD-8b / OD-8c. Until then the only
permitted work is the **precision statement** in §3 (a documentation decision,
not a code change), because it does not depend on branches and does not alter
OPS-08.

### Verdict on this phase

**READY WITH DOCUMENTED LIMITATIONS** — readiness to *decide*, not to implement.
The dependency chain is now explicit, the data flow is measured, and two factual
errors in the prior audit are corrected. Implementation remains **NOT READY**
until OD-8 is answered.
