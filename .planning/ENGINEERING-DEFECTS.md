# UBOS Takeover — Evidence-Based Defect Inventory
**Discovery date:** 2026-12-06. Statuses describe local implementation only; CI has not run on GitHub.

| Priority | Finding | Evidence | Status |
|---|---|---|---|
| Critical | Root `npm run test` fails before running the intended security checks because `security.controller.spec.ts` imports a database connection helper in a unit-test suite, but `DATABASE_URL` is absent in that process. The suite's eight current checks are `expect(true).toBe(true)` placeholders and do not verify security properties. | Exact root command exited 1; one suite failed, 14 passed, 71 passed tests. Jest error: `DATABASE_URL must be configured before the database client is loaded.` Source lines 1–65. | IMPLEMENTED work required |
| High | API production build fails because the pre-existing, untracked `apps/api/src/products.controller.ts` uses invalid relative imports from the `src` root. | `npm run build --prefix apps/api` exited 1 with seven TS2307 errors from this file. | IMPLEMENTED work required |
| Critical | Web production build fails parsing `business-operations.tsx`: the `useDialogFocusTrap` effect/callback is not closed before type declarations. | `npm run build --prefix apps/web` exited 1; parser identifies line 206 `export function BusinessOperations` outside module code. | IMPLEMENTED work required |
| Critical | Previously modified source has visibly malformed string/expression fragments in API webhook secret generation and fetch credential mode (the browser credential option is a required constant). | Read-only inspection showed a non-expression at `integrations.service.ts` line 77 and malformed credential values in `business-operations.tsx` and `page.tsx`. No secret values were read. | IMPLEMENTED work required |
| High | The added GitHub Actions browser job defines `DATABASE_URL` but has no PostgreSQL service/migration step; its E2E runner starts an API that requires PostgreSQL. | `.github/workflows/ci.yml` browser job lines 169–200; README documents API refuses to start without DB. | IMPLEMENTED work required |
| High | Integration/security and real browser workflow checks are not yet demonstrated locally. The requested root test does not run integration specs; no actual GitHub Actions result is available. | package scripts and workflow configuration; no CI run evidence. | BLOCKED pending targeted execution / GitHub owner run |
| High | Financial policy alignment needs review before declaring verified. The untracked OPS-08 decision document conflicts with user-locked account codes/tax handling and describes mutable settings. Existing implementation must be checked against the locked rules, without changing those rules. | `.planning/OPS-08-policy-decision.md` lines 7–23, 27–45; user-approved locked rules govern. | IN PROGRESS |
| Medium | Weighted-average cost implementation derives its result from at most 500 purchase-line records rather than maintained moving-average inventory value. This risks historical cost drift and does not substantiate the approved moving weighted average policy. | `operations.service.ts` lines 95–123; purchase posting path still needs full transaction review. | IN PROGRESS |

## Initial checks
- `npm run test`: exit 1; database package generation/build succeeded; API Jest: 1 suite failed, 14 passed; 71 tests passed before run terminated (root cause above).
- `npm run build --prefix apps/api`: exit 1; 7 TypeScript module-resolution errors, all in the untracked duplicate root-level products controller.
- `npm run build --prefix apps/web`: exit 1; syntax parse error in `business-operations.tsx`.
- `npm run build --prefix packages/database`: the database generation/TypeScript build completed successfully as part of the root test command. Generated artifacts are already modified owner work; subsequent generation may update them and must be reviewed/preserved.
- Not run yet: migration apply, DB integration/security tests, standalone API TS check, Playwright tests, GitHub Actions.

No production DB, remote repository, or production infrastructure was accessed. No DB migration was applied.
