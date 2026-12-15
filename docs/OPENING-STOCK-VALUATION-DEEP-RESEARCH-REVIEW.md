# UBOS — Opening Stock Valuation: Deep Research & Architecture Review

Date: 2026-12-12 · Branch `ci/github-actions` · HEAD `bb61bde` (unchanged)
Scope: **READ-ONLY**. One new Markdown file created. No code, schema, migration,
database write, or Git change.

Status vocabulary used throughout:
`IMPLEMENTED` · `VERIFIED` · `NOT VERIFIED` · `BLOCKED` ·
`OWNER DECISION REQUIRED` · `CLINE RECOMMENDATION`

---

## 1. Executive conclusion

**UBOS does not currently implement the approved Hybrid Option C architecture.**
This is a measured fact, not an inference: the `Inventory` table has **no
`branchId` column at all**, stock is pooled at `(organizationId, productId)`,
no transfer model exists, and no stock endpoint enforces branch permission.

Two previous documents contain material errors that this review corrects:

| Claim in an earlier report | Actual finding |
|---|---|
| "OD-8c is the recommended resolution" | OD-8c is **not sufficient on its own** and rests on a premise (branch inventory exists) that is false today |
| "A-3 makes later correction impossible" | **False.** Purchase void already recomputes `averageCost` under OPS-08 authorisation |
| "`PurchaseInvoiceItem.unitCost` is `Decimal(14,4)`" | It is **`Decimal(14,2)`** — verified in the live schema |
| "`OPS-08-verification-report.md` provides code inspection evidence" | The file is **truncated at line 18**, mid-heading, with no evidence section |

**The single most important business fact:** the owner has approved branch-owned
inventory (Option C), but there is **no primary approval record** for Option C
anywhere in the repository. The only statement of approval is a self-declaration
on line 4 of `docs/BRANCH-ARCHITECTURE.md`. Meanwhile
`.planning/UBOS_ARCHITECTURE_ROADMAP.md` still lists the location model
("Branch only, warehouse only, branch containing warehouses") as an
**undecided decision gate**.

Before any opening-stock valuation work, the owner must confirm that Option C
was actually approved and record it as a decision artifact. Proceeding on an
unrecorded decision risks building branch inventory on an assumption.

---

## 2. Exact source-document findings

### 2.1 Files read in full

| File | Lines | Finding |
|---|---|---|
| `docs/BRANCH-ARCHITECTURE.md` | 154 | Self-declares "Owner decision: Option C (HYBRID) approved" (L4). Lists O-1…O-7 as unresolved (L110-119). |
| `docs/OPENING-STOCK-VALUATION-IMPLEMENTATION-AUDIT.md` | 272 | Declares NOT READY. Contains the (14,4) error at L55. |
| `docs/OPENING-STOCK-VALUATION-OWNER-DECISIONS.md` | 348 | OD-1…OD-8 register; recommends OD-8c. |
| `OPS-08-verification-report.md` | **18** | **TRUNCATED.** Ends at "### 4. Code Inspection Evidence" with no content. Claims 61 unit / 19 E2E tests — stale (current: 89 / 36). |
| `.planning/OPS-08-policy-decision.md` | 102 | The authoritative OPS-08 text. §5 confirms moving average "maintained per product". |
| `.planning/UBOS_ARCHITECTURE_ROADMAP.md` | — | Lists location model as an **open decision gate**. |

### 2.2 Exact wording of the locked decisions

**A-3** (`.planning/OPS-08-policy-decision.md:38-39`):
> "posted documents are immutable. Corrections are new, opposite-sign documents
> (`VOIDED` original + reversal document), never edits."

**A-9** (`docs/BRANCH-ARCHITECTURE.md:4`):
> "Owner decision: Option C (HYBRID) approved."

**A-10** (`docs/BRANCH-ARCHITECTURE.md:39-41`):
> "Consolidated accounting. All journals remain organization-level. The ledger is
> never split per branch; branch attribution is a reporting dimension derived
> from source documents."

### 2.3 A subtlety in A-3 that earlier reports missed

A-3 says *posted documents* are immutable and corrections are *new opposite-sign
documents*. It does **not** say inventory balances can never be recomputed. The
two are different objects: a document is a legal artifact; `Inventory.averageCost`
is a derived balance. The codebase already treats them differently (§5).

---

## 3. Code and schema evidence matrix

### 3.1 Verified schema facts

```
model Inventory (schema.prisma)
  productId  String  @unique          ← one row per product, GLOBALLY unique
  quantity   Int
  averageCost Decimal @db.Decimal(18,6)
  @@unique([organizationId, productId])
```

| Question | Answer | Evidence |
|---|---|---|
| Inventory granularity | **organization + product** | `Inventory.productId @unique` |
| Warehouse/location dimension | **None** | no warehouse model or field |
| Can two branches hold same product with different qty/cost? | **No** | `@unique` on `productId` alone |
| Does DB enforce branch uniqueness? | **No — cannot**, no `branchId` exists | `information_schema` query returned 0 branchId columns on `Inventory` |

Live database confirmation (read-only, `ubos_verify_5ca8250138b7`):
```sql
SELECT current_database(),
  (SELECT count(*) FROM information_schema.columns
   WHERE table_name='Inventory' AND column_name='branchId');
-- → ubos_verify_5ca8250138b7 | 0
```

### 3.2 Stock path matrix

| Operation | Read scope | Write scope | Costing scope | Branch protection |
|---|---|---|---|---|
| Purchase receipt | `organizationId + productId` | `productId` upsert | org-pooled 6dp | **NONE** |
| Sale issue | `organizationId + productId` | `organizationId + productId` | org-pooled | **NONE** |
| Stock adjustment | `organizationId + productId` | `organizationId + productId` | qty only, no cost | **NONE** |
| Purchase void/restore | `organizationId + productId` | `organizationId + productId` | **recomputes avg** | **NONE** |
| Sale void/restore | `organizationId + productId` | `organizationId + productId` | qty only | **NONE** |
| Stock transfer | **DOES NOT EXIST** | — | — | — |
| Analytics valuation | `organizationId` | read-only | shared resolver | **NONE** |

Evidence: `operations.service.ts:880-902` (receipt), `:630-636` (sale issue),
`:386-406` (adjustment), `void.service.ts:51-53` (sale restore),
`:210-220` (purchase restore).

### 3.3 The eight required answers

1. **Organization-product-level or branch-product-level?** → **Organization-product.**
2. **Is warehouse/location a separate dimension?** → **No.**
3. **Can two branches hold the same product with different qty and cost?** → **No.**
4. **Does the database enforce the required uniqueness?** → It enforces
   `(organizationId, productId)` — which is the **opposite** of what A-9 requires.
5. **Does every stock movement use the correct branch?** → **No branch is recorded at all.**
6. **Can a transfer mix source and destination cost?** → **Not applicable** — no
   transfer exists. When one is built, this becomes the O-3 risk.
7. **Are branch permissions enforced on relevant endpoints?** → **No.**
   `BranchAccess` appears only in team administration; stock controllers use
   `OrganizationScopeGuard` + `PermissionsGuard` only.
8. **Does the current architecture support A-9 and A-10?** → **A-10 yes**
   (journals are organization-level). **A-9 no.**

### 3.4 VERIFIED TECHNICAL GAP

**GAP-BRANCH-1 (High).** The approved architecture (A-9) is not implemented.
Stock is pooled; there is no branch dimension, no transfer model, and no branch
authorisation. This is not concealed — it is the central finding.

---

## 4. Branch ownership contradiction analysis

Three statements cannot all be true at once:

| Source | Statement |
|---|---|
| `BRANCH-ARCHITECTURE.md:4` | Option C approved: branch-owned inventory |
| `.planning/UBOS_ARCHITECTURE_ROADMAP.md` | Location model is an **undecided** gate |
| `schema.prisma` | Inventory has **no** branch dimension |

Resolution: the architecture document records a *direction*, the roadmap records
that the *location model is still open*, and the schema reflects neither. A-9 may
well be a genuine owner decision — but **there is no primary record of it**, and
the roadmap directly contradicts it.

**Consequence for opening valuation:** writing an opening value into a pooled
row, then later introducing branch inventory, forces exactly the allocation
problem recorded as O-1 — with no data to resolve it.

---

## 5. Challenging the "A-3 blocks correction" claim

The previous report asserted that A-3 makes correcting an opening valuation
impossible. That is **incorrect**, and the code proves it.

`void.service.ts:195-220` already recomputes `Inventory.averageCost` on a
purchase void:

```ts
const remainingValue = inventory.averageCost.mul(inventory.quantity)
                                       .minus(group.receiptValue);
const remainingAverage = remainingQuantity > 0
  ? remainingValue.div(remainingQuantity).toDecimalPlaces(6)
  : new Prisma.Decimal(0);
await tx.inventory.updateMany({ ... data: { quantity: {decrement}, averageCost: remainingAverage } });
```

So an authorized workflow **already** changes `averageCost` after posting. A-3 is
therefore about *documents*, not about *derived balances*.

### 5.1 Five correction concepts, separated

| # | Concept | Compatible with OPS-08? | Notes |
|---|---|---|---|
| 1 | Editing an original posted document | **NO** — prohibited by A-3 | never permitted |
| 2 | New authorized correcting adjustment document | **YES** | A-3 explicitly endorses "new opposite-sign documents" |
| 3 | Posting a reversal entry | **YES** — this is A-4 | already implemented |
| 4 | Correcting only the remaining inventory balance | **YES** — precedented by `void.service.ts:210` | no document rewrite |
| 5 | Correcting amounts already flowed into historical COGS | **REQUIRES NEW FINANCE OWNER DECISION** | cannot be undone without restating past P&L |

Concepts 2, 3 and 4 are permitted today. Concept 5 is the only one needing a new
decision — and it is a *restatement* question, not an immutability question.

**This corrects the prior report.** A-3 does **not** prohibit authorized future
correction; it prohibits editing posted documents.

---

## 6. OD-8 option comparison

| Criterion | **OD-8a** (pooled now) | **OD-8b** (per branch, schema first) | **OD-8c** (per branch + org control total) |
|---|---|---|---|
| Inventory ownership | Organization | Branch | Branch |
| Valuation accuracy | Correct for pooled model only | Correct | Correct |
| Branch reporting | Impossible | Full | Full |
| Consolidated reporting | Trivial | Needs roll-up | Needs roll-up + control total |
| Moving-average calc | Single pooled average | Per-branch average | Per-branch average |
| Inter-branch transfers | Meaningless (no branch) | Supported | Supported |
| Historical COGS | Correct only until branches arrive | Correct | Correct |
| Correction scenario | **Requires reversal later** | Clean | Clean |
| Data-model requirement | None | `branchId` + uniqueness change | Same + control-total ledger account |
| Migration impact | None now, **reversal later** | Large, must precede valuation | Large, must precede valuation |
| Auditability | Weak (later split is unexplained) | Strong | Strong |
| Operational complexity | Low now, high later | High | Highest |
| Consistency with A-9 | **Contradicts** | Consistent | Consistent |
| Consistency with A-10 | Consistent | Consistent | Consistent (explicit control) |

### 6.1 Is OD-8c genuinely supported?

**CONDITIONALLY SUPPORTED — not fully supported.** Two conditions:

1. **It requires OD-8b's data model first.** OD-8c is not an alternative to
   per-branch storage; it is per-branch storage *plus* a control total. Presenting
   it as a separate option was misleading.
2. **Its premise is currently false.** There is no branch inventory to value.
   OD-8c cannot be implemented before GAP-BRANCH-1 is closed.

Additionally, OD-8c's "organization-level control total" implies a ledger
reconciliation account — which is **OD-1 territory** (does opening valuation post,
and where?). OD-8c therefore *depends on* OD-1, a dependency the earlier report
did not record.

**CLINE RECOMMENDATION — OWNER APPROVAL REQUIRED:**
Sequence the decision as **first confirm A-9 is genuinely approved and record it,
then OD-8b, with OD-8c as a reconciliation control added later.** Do not treat
OD-8c as the immediate choice; it is the *end state*, not the next step.

---

## 7. Accounting research with citations

**Important framing:** the standards below govern *financial statements*. They do
**not** prescribe a branch-costing design. Branch inventory is a management-
accounting structure; the standards constrain how cost is measured, not how it is
subdivided internally.

### 7.1 IAS 2 — Inventories

| Topic | Requirement | Source |
|---|---|---|
| Cost of purchase includes | purchase price, **import duties and other non-recoverable taxes**, transport, handling, and other costs directly attributable to acquisition | [IAS 2 via BDO IFRS at a Glance](https://www.bdo.global/getmedia/fe0010be-7607-47e5-980b-f1d8ceede64b/IAS-21-AAG.pdf.aspx) — see also [IAS 2 standard page](https://www.ifrs.org/issued-standards/list-of-standards/ias-2-inventories/) |
| Trade discounts/rebates | **deducted** from cost of purchase (IAS 2.11) | [IAS 2 summary](https://www.ifrs.org/issued-standards/list-of-standards/ias-2-inventories/) |
| Costs excluded | abnormal waste, storage (unless necessary), administrative overheads, selling costs (IAS 2.16) | [IAS 2 summary](https://www.ifrs.org/issued-standards/list-of-standards/ias-2-inventories/) |
| Cost formulas | specific identification, FIFO, or **weighted average** (IAS 2.25) | [IAS 2 summary](https://www.ifrs.org/issued-standards/list-of-standards/ias-2-inventories/) |
| Standard cost | permitted **only if it approximates actual cost** (IAS 2.21) | [IAS 2 summary](https://www.ifrs.org/issued-standards/list-of-standards/ias-2-inventories/) |
| Measurement | lower of cost and net realisable value (IAS 2.9) | [IAS 2 summary](https://www.ifrs.org/issued-standards/list-of-standards/ias-2-inventories/) |

**Interpretation (mine, not the standard's):** UBOS's moving weighted average is
an IAS 2.25-permitted formula. UBOS does **not** currently implement
lower-of-cost-and-NRV, which is a genuine measurement gap if statutory reporting
is in scope. That is a policy gap, not a bug — flagged for the owner.

### 7.2 IAS 21 — Foreign exchange

| Topic | Requirement | Source |
|---|---|---|
| Initial recognition | apply the **spot rate at the transaction date** (IAS 21.21) | [IAS 21 paragraphs 21–22 quoted](https://www.ifrs.org/content/dam/ifrs/meetings/2015/january/ifrs-ic/ias-21-the-effects-of-changes-in-foreign-exchange-rates/ap5-revenue-transaction-denominated-in-foreign-currency.pdf) |
| Transaction date | the date the transaction **first qualifies for recognition** (IAS 21.22) | same |
| Non-monetary items at historical cost | translated at the **transaction-date rate**; **not retranslated** at closing | [BDO IAS 21 at a Glance](https://www.bdo.global/getmedia/fe0010be-7607-47e5-980b-f1d8ceede64b/IAS-21-AAG.pdf.aspx) |
| Monetary items | closing rate, difference to P&L | same |

**Critical consequence for UBOS:** inventory is a **non-monetary item at
historical cost**. Therefore the *historical* transaction-date rate must be used
forever. Using today's rate (or a current rate at valuation time) is **not** an
acceptable substitute — it is a measurement error under IAS 21.23.

`OrganizationSettings.currencyCode` is a **presentation** field (schema default
`"USD"`, display-only). It is **not** a functional-currency declaration, and
there is no functional-currency field anywhere. **OD-5 is therefore not merely
"in scope or not" — the system cannot currently represent a functional currency
at all.**

### 7.3 IFRIC 22 — advance consideration

Relevant when a foreign-currency prepayment precedes the goods. The exchange rate
on the **prepayment date** is used for the portion settled in advance. UBOS has
no prepayment model, so IFRIC 22 is **out of scope** until advance payments
exist. Stated for completeness only.

### 7.4 IFRS 10 — consolidation

IFRS 10 applies to **parent/subsidiary** relationships. Branches are **not**
separate legal entities and are **not** consolidated — they are combined within
one entity's ledger. UBOS's A-10 ("journals remain organization-level") is
therefore *combination*, not *consolidation*. Calling a branch roll-up
"consolidation" would be technically wrong. [IFRS 10](https://www.ifrs.org/issued-standards/list-of-standards/ifrs-10-consolidated-financial-statements/)

### 7.5 Branch vs legal entity — the distinction that governs everything

| Structure | Accounting treatment | UBOS today |
|---|---|---|
| Branches of one legal entity | One ledger; branches are internal dimensions | **This is A-10** |
| Separate legal entities in a group | Consolidation with eliminations (IFRS 10) | Not supported |
| Internal management reporting | Any consistent allocation the owner chooses | Not supported |

**Because UBOS models branches within one legal entity, inter-branch transfers
must not create profit.** A transfer is a movement within one entity. Recognising
margin on it would be fictional. This is why O-3 asks only *which cost carries*,
not *whether to book a gain*.

---

## 8. Opening valuation workflow assessment

Proposed states, with what exists today:

| State | Exists? | Evidence |
|---|---|---|
| DRAFT | **No** | no opening-valuation model |
| VALUATION_PENDING | **No** | no field/enum anywhere |
| APPROVED | **No** | approval exists only for AI proposals |
| POSTED | **No** | no opening posting path |
| REJECTED | **No** | — |
| CORRECTED/REVERSED | Partial | document void+reversal exists; no valuation correction |

### 8.1 `VALUATION_PENDING` vs `VERIFIED_ZERO_COST`

These must never be conflated:

- **`VERIFIED_ZERO_COST`** — the owner has *evidence* the stock cost nothing
  (donation, sample, fully-discounted purchase). Cost **is** zero; COGS of zero is correct.
- **`VALUATION_PENDING`** — cost is **unknown**. Treating this as zero silently
  overstates profit by understating COGS.

Today the code cannot distinguish them. `resolveInventoryUnitCost` treats
`quantity > 0 && averageCost == 0` as a legitimate zero cost — which is correct
for verified zero cost and **wrong** for pending valuation. A product whose
opening cost is simply missing will post **zero COGS** and inflate gross margin.

### 8.2 Can a pending valuation reach financial outputs today?

| Output | Reachable? | Evidence |
|---|---|---|
| Sale | **Yes** | no gate at `operations.service.ts:622-636` |
| Stock issue | **Yes** | same |
| COGS | **Yes, as 0.00** | `cogs.toDecimalPlaces(2)` of a zero average |
| Valuation reports | **Yes, as 0.00** | `analytics.service.ts` shared resolver |
| Gross margin | **Yes, distorted** | revenue posted, zero cost |
| Branch transfer | N/A | no transfer |
| GL posting | **Yes** | `ledger.service.ts` drops zero lines |

### 8.3 The zero-line drop — is it harmless?

`ledger.service.ts:138-144` deliberately filters zero-value lines so an entry
stays balanced. For a legitimate zero-cost sale this is correct. But combined
with an ungated pending valuation it means:

> A sale of unpriced stock produces a journal with revenue and **no COGS line at
> all** — balanced, plausible-looking, and materially wrong.

**CLINE RECOMMENDATION:** a **fail-closed gate** is necessary. A sale must be
refused when the product's inventory is `VALUATION_PENDING`. This is a
correctness requirement, not a preference. **OWNER APPROVAL REQUIRED** to confirm
the refusal behaviour (refuse vs. warn-and-allow) — but *some* gate is required.

---

## 9. Foreign currency analysis

| Question | Answer |
|---|---|
| Functional vs presentation currency | Only a display code exists (`OrganizationSettings.currencyCode`); **no functional currency field** |
| Does `currencyCode` represent functional currency? | **No** — it is presentation only |
| Transaction-date rates | **Not stored anywhere** |
| Historical-cost rate treatment | Not implemented; IAS 21.23 requires the transaction-date rate |
| Rate source and evidence | **None** |
| IFRIC 22 advance payments | Out of scope (no prepayment model) |
| Missing historical FX records | **Cannot be reconstructed** — no rate history exists |

**Conclusion:** UBOS cannot currently comply with IAS 21 for foreign-currency
inventory. This is an **OWNER DECISION** (OD-5), not an engineering gap to close
silently. If UBOS is single-currency in practice, the correct action is to
**document that constraint explicitly** rather than build partial FX support.

---

## 10. Precision and rounding analysis

### 10.1 Verified precisions (live database)

| Column | Precision | Scale |
|---|---|---|
| `Inventory.averageCost` | 18 | **6** |
| `Product.costPrice` | 14 | **2** |
| `PurchaseInvoiceItem.unitCost` | 14 | **2** ← corrects earlier (14,4) |
| `PurchaseInvoiceItem.lineTotal` | 14 | 2 |
| `JournalEntryLine.debit` / `credit` | 14 | 2 |

### 10.2 Round trip and every rounding point

```
PurchaseInvoiceItem.unitCost   14,2   input
   │ R1  unitCost × qty → toDecimalPlaces(2)      purchase line total
   ▼
Inventory.averageCost          18,6   ← canonical, 6 dp  ✔
   │ R2  weighted avg → toDecimalPlaces(6)        correct
   ├─ R3  product.costPrice = unitCost   (2dp mirror, overwritten each receipt)
   ▼
averageUnitCost()              6 dp   read
   │ R4  cogs = Σ(unitCost × qty)
   ▼ R5  cogs → toDecimalPlaces(2)
JournalEntryLine.debit         14,2   posted
```

| # | Point | Behaviour |
|---|---|---|
| R1 | purchase line total | rounds to 2 dp |
| R2 | weighted average | rounds to **6 dp** |
| R3 | `costPrice` overwrite | 2 dp mirror of last receipt |
| R4 | COGS aggregation | sums at 6 dp, per-line |
| R5 | COGS posting | rounds to **2 dp** at the ledger boundary |
| R6 | DB storage | `numeric(14,2)` — no further conversion |

### 10.3 Answers to the eight precision questions

1. **Where does rounding happen?** R1 (line totals), R2 (average), R5 (COGS), plus money helpers for revenue.
2. **Round or truncate?** Prisma `toDecimalPlaces` **rounds half-up** (not truncation).
3. **Rounding mode?** Half-up, Prisma default.
4. **Per item / invoice / journal line?** Per line, then aggregated; COGS rounded once at posting.
5. **Does the DB scale introduce conversion?** Yes at R5→R6: 6 dp cost meets a 2 dp column.
6. **Is currency minor-unit scale relevant?** Only for JPY (0 dp) or 3-dp currencies; `currencyCode` is display-only, so no per-currency scale exists.
7. **Quantity precision / UoM loss?** `quantity` is `Int` — **no fractional units**, so no UoM loss but also no UoM support.
8. **Does a central precision policy exist?** **Partially** — `money.ts` centralises revenue rounding; **no documented cost-precision policy**.

**Conclusion:** there is **no quantified defect** requiring a migration. The 6 dp
average is real and correct (`13.336667` proves the round trip). The 2 dp ledger
is a *money* choice, not a bug. **Do not migrate.** The only gap is the absence
of a *written* cost-precision policy — a documentation decision, not code.

---

## 11. Transfer and historical correction analysis

| Scenario | Current behaviour | Required |
|---|---|---|
| Source branch reduction | **No transfer exists** | paired movement |
| Destination branch increase | — | paired movement |
| Carrying cost transferred | — | depends on O-3 |
| Freight / qualifying transfer costs | — | IAS 2.11 would allow capitalisation if directly attributable |
| In-transit inventory | — | needs a state |
| Partial receipt / discrepancy | — | needs reconciliation |
| Rejected/cancelled transfer | — | needs reversal |
| Transfer after valuation approval | — | requires valued source |
| Transfer before valuation complete | — | **must be blocked** (pending cannot move) |
| Transfer profit | **Must never be booked** | branches are one legal entity (§7.5) |

Historical correction, per §5: concepts 2–4 are permitted today; concept 5
(correcting amounts already in historical COGS) is **OWNER DECISION REQUIRED**.

---

## 12. Full owner-decision register (OD-1 … OD-8)

Legend: **[OPEN]** still requires owner choice · **[GATED]** blocked by another
decision · **[PROPOSED]** recommended but not approved.

### OD-1 — Does opening valuation post to the ledger, and where? **[OPEN]**
- **Question:** Does an opening valuation create a journal entry, and to which accounts?
- **Options:** (a) no posting, valuation drives COGS only; (b) debit Inventory / credit Opening Equity.
- **Status:** not approved. OPS-08 fixes only 2100 (tax) and 4100 (discount).
- **Evidence:** no opening-posting path exists; `ledger.service.ts` posts only from documents.
- **Accounting:** (a) breaks trial balance (inventory valued, no offset). (b) is standard.
- **Dependency:** interacts with OD-8c control total.
- **Recommendation [PROPOSED]:** (b), but the equity account must be owner-chosen.
- **Decision maker:** Owner + accountant. **OWNER APPROVAL REQUIRED.**

### OD-2 — Who is the Finance Owner? **[OPEN]**
- **Question:** Which role key authorises valuation approval?
- **Options:** new permission `inventory.valuation.approve`, or a new role key.
- **Status:** not approved. Existing keys: `owner`, `auditor`, custom.
- **Recommendation [PROPOSED]:** dedicated permission, not a role, so custom roles are unaffected.
- **OWNER APPROVAL REQUIRED.**

### OD-3 — Approval threshold **[GATED by OD-2]**
- **Question:** Above what value is Finance approval required; org-configurable?
- **Status:** not approved; no threshold field.
- **Dependency:** needs an approver (OD-2) before a threshold means anything.
- **OWNER APPROVAL REQUIRED.**

### OD-4 — Mandatory physical stock count? **[OPEN]**
- **Question:** Must an approved count precede opening valuation?
- **Status:** not approved; no `StockCount` model.
- **Accounting:** a count is the only defensible origin for an opening *quantity*.
- **Recommendation [PROPOSED]:** yes.
- **OWNER APPROVAL REQUIRED.**

### OD-5 — FX policy **[OPEN]**
- **Question:** Is multi-currency inventory in scope; if so, rate source and effective date?
- **Status:** not approved. **No functional-currency field exists.**
- **Accounting:** IAS 21.23 requires the transaction-date rate for non-monetary inventory; current rates are **not** a substitute.
- **Recommendation [PROPOSED]:** declare single-currency explicitly for release 1.
- **OWNER APPROVAL REQUIRED.**

### OD-6 — Fractional quantities? **[OPEN]**
- **Question:** Are fractional stock quantities in scope?
- **Status:** not approved; `quantity` is `Int`.
- **Impact:** wide blast radius across all stock arithmetic.
- **Recommendation [PROPOSED]:** no for release 1.
- **OWNER APPROVAL REQUIRED.**

### OD-7 — May opening valuation overwrite a non-zero `averageCost`? **[GATED by OD-8]**
- **Question:** Can an approved opening valuation replace an existing average?
- **Status:** not approved.
- **Evidence:** non-zero average implies real receipts already priced the product.
- **Recommendation [PROPOSED]:** no overwrite; require correction via the authorized workflow (§5, concept 2–4).
- **OWNER APPROVAL REQUIRED.**

### OD-8 — Per branch or per organization? **[OPEN — highest priority]**
- **Question:** Where does the opening value land?
- **Options:** OD-8a pooled; OD-8b per-branch (schema first); OD-8c per-branch + control total.
- **Status:** **not approved.** Prior report recommended OD-8c; this review shows OD-8c is the *end state*, requires OD-8b's model first, and depends on OD-1.
- **Recommendation [PROPOSED]:** confirm A-9 provenance → OD-8b → add OD-8c control later.
- **OWNER APPROVAL REQUIRED.**

### 12.1 Dependency graph (corrected)

```
A-9 provenance confirmation  ──► GAP-BRANCH-1 closure ──► OD-8b ──► OD-8c
                                                              │
                                                              ▼
OD-1 ─────────────────────────────────────────────────► OD-7
OD-2 ──► OD-3
OD-4 ──► (count model)
OD-5, OD-6 — independent scope decisions
```

---

## 13. Future verification test matrix (design only — none executed)

| # | Scenario | Expected behaviour | Invariant | Test type |
|---|---|---|---|---|
| 1 | Same product, two branches, different averages | Independent quantities and costs | No cross-contamination | Integration |
| 2 | Receipt after opening valuation | New average includes opening cost | Weighted average correct | Integration |
| 3 | Sale from branch A | Branch B untouched | B qty/cost unchanged | Integration |
| 4 | Transfer A→B | Paired movements, source cost carried | Org total unchanged | Integration |
| 5 | Partial transfer receipt | In-transit remainder tracked | Sum reconciles | Integration |
| 6 | Transfer reversal | Both movements reversed | Balances restored | Integration |
| 7 | Opening qty, missing cost | Refused or `VALUATION_PENDING` | No zero COGS | Integration |
| 8 | Verified zero cost | Sale posts COGS 0.00 | Explicitly allowed | Integration |
| 9 | Pending valuation reaching COGS | **Blocked** | Fail-closed | Integration |
| 10 | Correction before any sale | Balance updated, audit shows before/after | No document edit | Integration |
| 11 | Correction after partial sale | Allowed per OD decision; history intact | No restatement without approval | Integration |
| 12 | Correction after transfer | Source/destination both consistent | No orphan value | Integration |
| 13 | FX historical cost | Transaction-date rate used | Not retranslated | Unit |
| 14 | Missing FX evidence | Refused / pending | No current-rate substitution | Unit |
| 15 | Fractional units (if approved) | Exact quantity retained | No rounding loss | Unit |
| 16 | Rounding at average + posting | 6 dp preserved, 2 dp at ledger | Explicit, documented | Unit |
| 17 | Cross-branch unauthorized access | 403 | No data leak | Security |
| 18 | Duplicate opening valuation | Rejected | Idempotent | Integration |
| 19 | Audit after rejection + correction | Full history retained | Append-only | Integration |

---

## 14. Dependency-ordered implementation roadmap

| # | Step | Prerequisites | Acceptance criteria |
|---|---|---|---|
| 0 | **Record A-9 as a decision artifact** | Owner confirmation | Primary document exists; roadmap reconciled |
| 1 | Close GAP-BRANCH-1: `branchId` on Inventory/StockMovement/Sale/PurchaseInvoice | A-9 recorded; O-1/O-2 answered | Additive nullable migration; no enforcement yet |
| 2 | Opening-valuation document (draft → pending → approved) | OD-1, OD-4 | No ledger effect before approval |
| 3 | `VALUATION_PENDING` + fail-closed gate | OD-8b | Sale of pending stock refused |
| 4 | Evidence attachments + stock count | OD-4 | Quantity traces to approved count |
| 5 | Finance approval/rejection + threshold | OD-2, OD-3 | Preparer ≠ approver; 403 proven |
| 6 | Cost-correction workflow (concepts 2–4) | OD-7 | Audit shows before/after; no document edit |
| 7 | Inter-branch transfer + reversal | O-3 | Paired movements; no profit |
| 8 | FX support **only if** OD-5 says in scope | OD-5 | Transaction-date rate stored |
| 9 | Written cost-precision policy | OD-1/OD-6 scope | Documented, no migration |
| 10 | Full test matrix §13 on `ubos_verify_*` | all above | Suite green, DB identity asserted |

---

## 15. Explicit blockers and unknowns

| ID | Blocker | Status |
|---|---|---|
| B-1 | A-9 has no primary approval record; roadmap contradicts it | **BLOCKED — OWNER DECISION REQUIRED** |
| B-2 | Branch inventory not implemented (GAP-BRANCH-1) | **NOT VERIFIED** as implemented (verified absent) |
| B-3 | `VALUATION_PENDING` absent; zero COGS reaches P&L | **VERIFIED GAP** |
| B-4 | No functional-currency field; IAS 21 cannot be met | **VERIFIED GAP** |
| B-5 | `OPS-08-verification-report.md` truncated; test counts stale | **NOT VERIFIED** |
| B-6 | Lower of cost and NRV not implemented | **NOT IMPLEMENTED** (policy gap) |
| B-7 | OD-1…OD-8 all unanswered | **OWNER DECISION REQUIRED** |

---

## 16. Final recommendation

**UBOS is NOT READY for opening-stock valuation implementation.**

Not because the code is bad — the costing engine is sound and well tested
(89 unit, 58 integration, 36 E2E, all passing in prior runs). It is not ready
because the *architecture the owner approved* does not exist in the schema, and
eight financial decisions remain unanswered.

### The one thing the owner must do first

**Confirm whether Hybrid Option C was actually approved, and record it.**
There is no primary evidence of that decision in the repository, and
`.planning/UBOS_ARCHITECTURE_ROADMAP.md` still lists the location model as
undecided. Everything else depends on this.

### Then, in order

1. **OD-8b** — per-branch storage (not OD-8c; that is the end state).
2. **OD-1** — does opening valuation post, and to which equity account.
3. **OD-2 / OD-3** — Finance Owner and threshold.
4. **OD-4** — mandatory stock count.
5. **OD-5 / OD-6** — declare FX and fractional units out of scope for release 1.
6. **OD-7** — no overwrite of a non-zero average.

### What must remain blocked

- Any opening-valuation schema work.
- Any branch `branchId` migration.
- Any FX implementation.
- Any change to `averageCost` correction behaviour beyond the existing
  authorized void path.

### What is safe today

- Purchase receipts as the inbound valuation mechanism (**VERIFIED**).
- The zero-cost rule for genuinely free stock (**VERIFIED**).
- Purchase void recomputation of `averageCost` (**VERIFIED**, OPS-08 compliant).

**No claim of "COMPLETE" is made.** The report exists; the decisions do not.
