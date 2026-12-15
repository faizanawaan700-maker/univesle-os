# UBOS Hybrid Branch Architecture

Status: **SPECIFICATION — PARTIALLY IMPLEMENTABLE**
Owner decision: Option C (HYBRID) approved.
Document version: 1.0

This document records the approved architectural *direction* and the exact
boundary between what may be implemented now and what requires an explicit
owner decision. It is deliberately written before any schema change so that no
financial or historical rule is invented silently.

OPS-08 (approved 2026-11-08) remains locked and is not redesigned here.

---

## 1. Current verified state

Measured against `packages/database/prisma/schema.prisma` and
`apps/api/src/**`.

| Fact | Evidence |
|---|---|
| Only `BranchAccess` carries a `branchId` | schema scan: the sole `branchId` field is `BranchAccess.branchId` |
| No `branchId` on `Inventory`, `StockMovement`, `Sale`, `PurchaseInvoice`, `Payment`, `JournalEntry` | schema scan |
| No stock-transfer model exists | schema scan: no `Transfer` model |
| Inventory is pooled: one row per product per organization | `Inventory.productId String @unique` |
| Stock writes are organization-scoped only | `operations.service.ts`, `void.service.ts` (`inventory.updateMany` filtered by `organizationId`) |
| Weighted average is pooled per product | `Inventory.averageCost` with `@@unique([organizationId, productId])` |
| Branch membership exists but grants no record ownership | `team.service.ts` `branchAccess` assignment only |

Consequence: today a branch is a **label and a membership grant**, not a data
boundary. The hybrid direction is therefore a genuine data-model change, not a
configuration change.

---

## 2. Target model (approved direction)

1. **Consolidated accounting.** All journals remain organization-level. The
   ledger is never split per branch; branch attribution is a reporting
   dimension derived from source documents.
2. **Branch-owned inventory.** On-hand quantity and moving weighted-average
   cost are maintained **per (organization, product, branch)**.
3. **Branch-attributed operations.** Sales, purchase invoices, payments and
   stock movements carry the branch at which they occurred.
4. **Traceable transfers.** Stock moving between branches produces paired,
   auditable movement records with a shared transfer identity.
5. **Authorization.** Operating on a branch requires `BranchAccess` to that
   branch; organization administrators retain organization-wide authority.

---

## 3. Data ownership matrix

`O` = organization (consolidated), `B` = branch-owned, `—` = attribute only.

| Entity | Owner | Branch dimension | Notes |
|---|---|---|---|
| `Organization` | O | — | Root tenant boundary. Never branch-scoped. |
| `Branch` | O | — | Belongs to one organization. |
| `BranchAccess` | O | B | Grants a member access to one branch. |
| `Product` | O | — | Catalogue is shared; pricing is organization-wide. |
| `Inventory` | **B (target)** | B | Must become unique per `(organizationId, productId, branchId)`. |
| `StockMovement` | **B (target)** | B | Gains `branchId`; complements existing product/movement fields. |
| `Sale` | **B (target)** | B | Gains `branchId`; journal stays consolidated. |
| `SaleItem` | follows `Sale` | — | No independent branch meaning. |
| `PurchaseInvoice` | **B (target)** | B | Gains `branchId`. |
| `Payment` | follows target | — | Attribution policy unresolved (see §6). |
| `JournalEntry` / `JournalEntryLine` | O | — | Consolidated; branch is a reporting dimension only. |
| `AuditLog` | O | — | Append-only. Never rewritten. |
| AI proposals | O | — | Derived from append-only audit events. |

---

## 4. Costing treatment under the hybrid model

OPS-08 §7 fixes moving weighted-average cost **subject to** the approved branch
architecture. With branch-owned inventory the only arithmetically consistent
reading is:

- each `(organization, product, branch)` holds its own `quantity` and
  `averageCost`;
- receipts recompute `averageCost` from that branch's own prior quantity and
  cost;
- issues consume the issuing branch's `averageCost`;
- the organization's total inventory value is the sum over branches, and must
  reconcile to the consolidated `Inventory`-related ledger balances.

This is stated as the intended treatment. **It is not yet safe to implement**
because splitting today's pooled `averageCost` across branches cannot be
derived from existing data (see §6, O-1).

---

## 5. API compatibility

- Every new attribute is **additive and nullable** at first.
- A record with no branch must remain representable until backfill is
  authorized; forcing `branchId` non-null would break existing documents.
- Branch filters must never be introduced before the owner approves the
  backfill policy (they would silently hide legitimate history).

---

## 6. Unresolved owner decisions

These change financial results or historical meaning and are therefore not
decided by engineering.

| ID | Decision required | Why engineering must not decide | Blocks |
|---|---|---|---|
| **O-1** | How to split today's **pooled** `Inventory.averageCost` and quantity across branches. | The pooled average is the result of organization-wide receipts. Any split changes cost of goods sold and inventory valuation for documents already posted. | Branch-level costing |
| **O-2** | Whether existing posted sales/purchases/payments may be **assigned** to a branch retroactively. | Assigning historical revenue to a branch changes branch P&L that may already have been reported. | Historical attribution |
| **O-3** | Whether a transfer creates a **valuation adjustment** when sending and receiving branches have different average costs. | Two valid policies (carry sender cost vs. re-average at receiver) produce different consolidated totals. | Transfer costing |
| **O-4** | Branch-level **P&L** definition (direct-only vs. allocated overhead). | Allocation is a management-accounting policy. | Branch reporting |
| **O-5** | How historical `JournalEntry` rows acquire **branch attribution**. | Journal entries are already posted and consolidated; attribution is a reporting mapping, not a rename. | Branch accounting reports |
| **O-6** | Whether a **payment** is attributed to the paying branch or the branch of the settled document. | Both defensible; affects branch cash reporting. | Payment attribution |
| **O-7** | Permission set for **branch managers** (which of `sales.read`, `inventory.manage`, `reports.read` etc. they may hold on their own branch). | Authorization policy, not an engineering default. | Branch authorization enforcement |

Until O-1…O-7 are answered, the schema cannot be migrated safely and no branch
scoping may be enforced on financial or stock records.

---

## 7. Implementation status

| Component | Status |
|---|---|
| Consolidated accounting model | IMPLEMENTED (already organization-scoped) |
| Branch record + membership (`Branch`, `BranchAccess`) | VERIFIED (exists, organization-scoped) |
| Branch-owned inventory schema | BLOCKED — OWNER DECISION REQUIRED (O-1, O-2) |
| Stock transfer lifecycle | BLOCKED — OWNER DECISION REQUIRED (O-3) |
| Branch-authorization enforcement on records | BLOCKED — OWNER DECISION REQUIRED (O-7) |
| Branch-level P&L reporting | BLOCKED — OWNER DECISION REQUIRED (O-4, O-5, O-6) |
| Additive nullable `branchId` columns | Not started — pointless without O-1/O-2, and would add drift with no enforcement |

**No migration was created.** Creating nullable `branchId` columns now would
add schema drift that cannot be validated against any approved policy, which the
execution rules forbid.

---

## 8. Safe prerequisite work recommended once O-7 is decided

1. Add nullable `branchId` to `Inventory`, `StockMovement`, `Sale`,
   `PurchaseInvoice`, `Payment` in a single additive migration.
2. Backfill only under the approved O-2 policy.
3. Add a `StockTransfer` model with paired movements (O-3).
4. Add branch-scoped guards **after** backfill so no record is hidden.
5. Add reconciliation tests: sum of branch inventory value == consolidated
   ledger inventory balance.

Each step must be validated on a fresh `ubos_verify_*` database first.
