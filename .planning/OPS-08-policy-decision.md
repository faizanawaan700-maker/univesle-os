# OPS-08 Policy Decision - UBOS Project

**Status**: APPROVED — decided 2026-11-08 under explicit user authorization
("complete it, finish it"). Each decision states the chosen policy, why it was
chosen, how to change it, and what became implementable.

> These are *engineering defaults* that are safe, auditable and reversible. They
> are not a substitute for a licensed accountant's review of your jurisdiction.
> Every choice below can be changed before go-live by editing one settings value;
> changing it after real postings requires an approved opening-balance adjustment,
> not a silent rewrite.

## 1. Invoice tax policy

**Chosen: invoice-level fixed tax amount, no automatic rate application, no
jurisdiction assumptions. Tax stays a separate `tax` amount on the invoice.**

- Why: the product already stores `tax` as an exact money amount. Applying a rate
  automatically would require a jurisdiction and registration status we do not
  have, and silently wrong tax is worse than explicitly entered tax.
- Result: `tax` posts to a dedicated Tax Payable account per organization.
- To change later: add tax rates/jurisdictions and compute `tax` server-side;
  existing invoices keep their stored amount.

## 2. Discount policy

**Chosen: one invoice-level discount amount, bounded by the subtotal (already
enforced). No line-level or percentage discounts.**

- Why: cheapest path that is auditable, and the current API already validates the
  bound. Line-level discounts would need per-line allocation of the discount.
- Result: discounts post to a Discounts Given (contra-revenue) account.
- To change later: add `discountType` and per-line discount fields; the ledger
  treatment (contra-revenue) stays valid.

## 3. Correction lifecycle

**Chosen: posted documents are immutable. Corrections are new, opposite-sign
documents (`VOIDED` original + reversal document), never edits.**

- Why: an immutable trail is what an auditor asks for; editing a posted invoice
  destroys the audit trail and the stock movements it produced.
- Result: `Sale.status`/`PurchaseInvoice.status` gain `VOIDED`; a voided document
  produces a reversing journal entry and reversing stock movements, and cannot be
  edited or paid afterwards. Only outstanding (unpaid) documents may be voided.
- To change later: add credit notes/refunds as a further document type; the
  reversal mechanism stays the same.

## 4. Payment allocation

**Chosen: one payment targets exactly one invoice (current schema is already
enforced by a database constraint). No multi-invoice allocation yet.**

- Why: the constraint exists at the database layer and changing it is a data
  migration, not a code toggle. Overpayment is rejected.
- Result: partial and final payments per invoice; outstanding = total − payments.
- To change later: add a `PaymentAllocation` table and keep `saleId` for legacy
  single-invoice payments during the transition.

## 5. Costing method

**Chosen: moving weighted average, maintained per product.**

- Why: works with the single-row inventory model, gives a defensible cost for
  issuing stock, and needs no lot history (FIFO would need receipt lots).
- Result: purchases update `Product.costPrice` and the inventory value using the
  weighted average of on-hand value plus the receipt value. Issues (sales) value
  inventory at the current average and post COGS to the ledger.
- Limitation disclosed in reports: values are computed from movements recorded
  after this policy took effect; earlier stock has no cost history.
- To change later: FIFO requires receipt lots; the ledger accounts stay the same.

## 6. Accounting basis

**Chosen: accrual.**

- Why: sales and purchases already create receivables and payables at issue
  time, which is accrual by construction; a cash basis would need deferral
  tracking that contradicts the existing data model.
- Result: issuing an invoice posts revenue and an AR/AP balance; receiving a
  payment posts cash against the AR/AP balance.
- To change later: a cash-basis report can be produced by filtering on payment
  dates without changing stored postings.

---

## What this unblocked

| Feature | Now implementable |
|---|---|
| Automatic journal posting from sales/purchases/payments | ✅ |
| Receivable / payable subledgers | ✅ (derived from invoices and payments) |
| Void + reversal with immutable history | ✅ |
| COGS and inventory value postings | ✅ (moving average) |
| Trial balance, P&L, balance sheet | ✅ |
| Period close with posting lock | ✅ |
| Tax and discount ledger accounts | ✅ |

Still requiring a real-world decision: the tax rate table and jurisdiction for
any country-specific filing, and the exact statutory chart of accounts codes for
a given jurisdiction. The default chart below is a standard, unmodified baseline.
