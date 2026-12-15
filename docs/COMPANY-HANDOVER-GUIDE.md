# UBOS — Company Handover Guide

Last verified: 2026-12-12.
Read `docs/FINAL-RELEASE-REPORT.md` for the evidence behind every claim here.

---

## 1. What UBOS is

A multi-tenant business operating system: one organization per company, with
products, inventory, customers, suppliers, sales, purchases, payments,
accounting, branches, team permissions, audit history and a read-only AI
assistant.

- **Web:** Next.js 15.5.29 / React 19 (`apps/web`)
- **API:** NestJS 11 (`apps/api`)
- **Database:** PostgreSQL via Prisma 7 (`packages/database`)

Nothing in this guide describes a planned feature. If it is not here, it is not
implemented.

---

## 2. Prerequisites

| Tool                | Version used                                                 |
| ------------------- | ------------------------------------------------------------ |
| Node.js             | 24.x                                                         |
| npm                 | bundled with Node                                            |
| PostgreSQL          | 18 (scripts default to `C:\Program Files\PostgreSQL\18\bin`) |
| Playwright browsers | `npx playwright install chromium`                            |

---

## 3. First-time setup

```powershell
# 1. Dependencies (the repo has three packages, no workspace links)
npm install --prefix packages/database
npm install --prefix apps/api --install-links
npm install --prefix apps/web

# 2. Configuration
Copy-Item .env.example .env
#    Edit .env: set DATABASE_URL, and generate a webhook key:
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
#    Put that value in WEBHOOK_SECRET_ENCRYPTION_KEY.

# 3. Create the databases
#    (run once, as a PostgreSQL superuser)
createdb ubos_development
createdb ubos_verify_5ca8250138b7   # used by integration + E2E tests

# 4. Apply migrations
cd packages/database
npx prisma migrate deploy --schema prisma/schema.prisma
cd ../..

# 5. Build everything
npm run build --prefix packages/database
npm run build --prefix apps/api
npm run build --prefix apps/web
```

**Migration rule:** always `migrate deploy`. Never `migrate reset` — it destroys
data.

---

## 4. Running the system

### Normal development (ports 3000 / 4000)

```powershell
# Terminal 1 — API
npm run start:dev --prefix apps/api

# Terminal 2 — Web
npm run dev --prefix apps/web
```

Open <http://localhost:3000>. First visit shows **Create your workspace**;
registering creates the organization and its Owner role in one transaction.

### Production startup (fails closed)

```powershell
$env:NODE_ENV="production"   # requires the 4 variables in .env.example
npm run build --prefix packages/database
npm run build --prefix apps/api
npm run build --prefix apps/web
npm run start --prefix apps/api
npm run start --prefix apps/web -- -H 127.0.0.1 -p 3000
```

The API **refuses to start** when `NODE_ENV=production` and any of
`DATABASE_URL`, `FRONTEND_ORIGIN`, `NEXT_PUBLIC_API_URL`,
`WEBHOOK_SECRET_ENCRYPTION_KEY` is missing, or when `DATABASE_URL` contains
`ubos_development`. This was executed and verified (exit code 1 both times).

> **`NEXT_PUBLIC_API_URL` is inlined at build time.** Change it, then rebuild the
> web application. Changing it after a build has no effect on the browser.

### Health

- API readiness: any non-5xx response from `/auth/me` (401 when signed out).
- Web: HTTP 200 from `/`.

---

## 5. Accounts and access

1. Open the web app and choose **Create your workspace**.
2. Enter name, organization, email, password (**minimum 12 characters**).
   The first user becomes **Owner** with every permission.
3. To add people: **Team and Permissions → Invite a team member**. The one-time
   link is displayed **only once**; deliver it out of band.
4. The invitee opens the link and sets a password.
5. Roles are organization-scoped. An Owner can grant only permissions the Owner
   holds. The **last owner cannot be removed or demoted**.

Sessions: HttpOnly cookie `ubos_session`, 7 days by default
(`SESSION_TTL_DAYS`, 1–30). `httpOnly` always; `secure` in production;
`SameSite=Lax` (or `None` with HTTPS). Signing out deletes the server-side
session row, so the token is dead immediately.

---

## 6. What each module actually does

| Module        | Works end to end   | Notes                                                                                                |
| ------------- | ------------------ | ---------------------------------------------------------------------------------------------------- |
| Overview      | yes                | Persisted summary for the active organization                                                        |
| Products      | yes                | Create, edit, archive, restore; soft delete only                                                     |
| Inventory     | yes                | Adjustments + movement history; **one pooled stock row per product per organization**                |
| Customers     | yes                | Create, list, edit                                                                                   |
| Suppliers     | yes                | Create, list, edit                                                                                   |
| Sales         | yes                | Multi-line invoices; stock issued; accrual journal posted; COGS at moving average                    |
| Purchases     | yes                | Receiving updates stock + weighted average; journal posted                                           |
| Payments      | yes                | Must target exactly one document (`saleId XOR purchaseInvoiceId`), enforced by a DB CHECK constraint |
| Analytics     | yes                | Read-only, organization-scoped                                                                       |
| Audit History | yes                | Append-only; no editing is possible by design                                                        |
| Branches      | partial            | Directory create/rename only — see §9                                                                |
| Accounting    | yes (read-only UI) | Trial balance + posted journals; posting is UI-driven per document                                   |
| Team          | yes                | Members, roles, invitations, last-owner protection                                                   |
| AI Assistant  | yes                | Read-only answers + draft proposals; **approval never posts a financial document**                   |

---

## 7. Financial rules (OPS-08, locked 2026-11-08)

These are enforced in code and tests. Do not change them without a new owner decision.

1. Invoice fixed tax posts to **account 2100**.
2. One invoice-level discount, **capped at subtotal**, posts to **account 4100**.
3. Posted documents are **immutable**.
4. Corrections use **VOIDED** status plus **reversal** entries.
5. Only **unpaid** documents may be voided; applicable stock is restored.
6. Every payment targets exactly one document (`saleId XOR purchaseInvoiceId`).
7. Costing is **moving weighted-average per product**.

### Zero-cost stock

A product can legitimately hold stock at an average cost of exactly **0.00**
(free stock, donation, or a quantity-only stock adjustment, which never writes
a cost). When **on-hand quantity is greater than zero**, that zero is treated as
the true cost: it is used for COGS and inventory valuation and is never replaced
by `product.costPrice`.

The product cost price is used only when a product has **no on-hand stock and has
never been priced** — i.e. the row is still at its creation default. In that case
the cost price is the opening basis.

Analytics reports the basis as `moving_weighted_average`.
8. **Accrual** accounting: a sale creates a receivable; a payment settles it.

---

## 8. Backup and restore

See `docs/BACKUP-RESTORE-POLICY.md` for the full policy.

```powershell
# Backup (source must be local + exactly ubos_development)
powershell -NoProfile -File scripts/pg-backup-phase9.ps1

# Restore-verify into a fresh, isolated ubos_verify_* database
$env:DATABASE_URL="postgresql://user:pass@127.0.0.1:5432/ubos_development"
powershell -NoProfile -File scripts/pg-restore-verify-phase9.ps1 -ArchivePath backups\<file>.backup
```

The restore script:

- refuses any protected target (`ubos_development`, `postgres`, templates, prod/staging),
- always creates a new `ubos_verify_*` database (never overwrites),
- fails when the restored table count, row count, or applied-migration count is
  zero or non-numeric,
- **never deletes** the verification database (cleanup is manual and authorized).

**Plaintext pipeline archives are NOT encrypted** — NTFS ACLs only. Do not treat
them as safe for off-host storage.

**Encrypted pipeline (verified 2026-12-15):** `scripts/pg-backup-encrypted.ps1` /
`scripts/pg-restore-encrypted.ps1` write and restore an OpenPGP AES-256 symmetric
archive (`.backup.gpg`) with no plaintext dump on disk. The isolated restore drill,
wrong-key rejection and tamper rejection all passed locally. Key custody, off-host
destination and RPO/RTO remain owner decisions (B-1…B-7).

---

## 9. Known limitations

1. **Branch architecture is not implemented.** Only `BranchAccess` has a
   `branchId`. Sales, purchases, inventory, payments, stock movements and journal
   entries are organization-wide. Inventory is one pooled row per product per
   organization. Branch-level stock, transfers and branch P&L **do not exist**.
   Requires owner decisions O-1…O-7 (`docs/BRANCH-ARCHITECTURE.md`).
2. **Backup encryption, off-host destination, retention and RPO/RTO are
   undecided** (B-1…B-7).
3. **Hosted GitHub Actions has never run.** `.github/workflows/ci.yml` is staged
   locally but not committed; the remote has no workflow.
4. **Three migrations exist only on disk** —
   `phase8_webhook_secret_encryption`, `inventory_moving_average`,
   `inventory_average_cost_precision` — as do the matching `schema.prisma`
   changes. They must be committed before any deploy from a clean clone.
5. Accounting UI is read-only; there is no period close, no manual journal,
   no bank reconciliation and no multi-currency.
6. The AI assistant is deterministic and read-only over an allowlist of intents;
   it is not a general language model.

---

## 10. Testing

```powershell
npm test                                  # API unit                  (89 tests)
npm run test:integration --prefix apps/api # DB integration            (52 tests)
node .github/scripts/verify-security-suite.cjs   # live HTTP security  (9 checks)
cd apps/web; npx playwright test          # browser E2E               (36 tests)
```

Integration and browser tests **must** run against a `ubos_verify_*` database.
The isolated E2E runner enforces this:

```powershell
cd apps/web
powershell -NoProfile -ExecutionPolicy Bypass -File e2e/run-isolated-e2e.ps1
```

It refuses a non-`ubos_verify_*` database, refuses to reuse a port it did not
start, builds the web app into `.next-e2e` (so the normal `.next` build is
preserved) and verifies the runtime database identity through the real Prisma
client before running anything.

---

## 11. Troubleshooting

| Symptom                                                                      | Cause                                      | Fix                                                                          |
| ---------------------------------------------------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------- |
| "The API is unavailable"                                                     | API not running                            | Start the API; check `FRONTEND_ORIGIN`                                       |
| Login succeeds, then 401 on every call                                       | Wrong `COOKIE_SAME_SITE` / `COOKIE_DOMAIN` | Use `Lax` for same-site ports                                                |
| 400 from CSS/JS chunks                                                       | Stale server serving an old `.next` build  | Restart the web server after a rebuild                                       |
| API exits at startup with "Missing required production environment variable" | `NODE_ENV=production` without secrets      | Set the 4 required variables                                                 |
| `prisma migrate deploy` fails                                                | Migration history out of sync              | Inspect with `npx prisma migrate status`; never `reset` a database with data |
| Playwright port already in use                                               | A stale server is bound                    | Stop it; the runner refuses to reuse it deliberately                         |

---

## 12. Handover checklist

- [ ] `.env` created from `.env.example`; secrets generated, never committed
- [ ] Databases created; `migrate deploy` applied 15 migrations
- [ ] `npm run build` succeeds for database, API and web
- [ ] API and web start; registration and login work
- [ ] `npm test` and integration suite pass
- [ ] One backup taken and one restore drill verified
- [ ] Owner has read §9 (known limitations) and decided B-1…B-7 and O-1…O-7
- [ ] Untracked migrations and `schema.prisma` committed before any clone-based deploy
