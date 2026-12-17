# UBOS — Production Configuration & Deployment Procedure

Status: prepared and locally executable checks verified. Hosted CI and HTTPS
production smoke tests are **not yet executed** — they require owner approval
to push (see §7).

## 1. Artefacts

| Component | Build | Start |
| --- | --- | --- |
| Database package | `npm ci`, `npm run generate`, `npm run build` in `packages/database` | (library) |
| API | `npm ci`, `npm run build` in `apps/api` | `node apps/api/dist/main.js` (or `npm run start --prefix apps/api`) |
| Web | `npm ci`, `npm run build` in `apps/web` | `npm run start --prefix apps/web` |

Dependency order is enforced by `scripts/release-build.ps1` and
`.github/workflows/ci.yml`: **db install → prisma generate → db build → api
install → api build → web install → web build**. `@ubos/database` is a `file:`
dependency copied into `apps/api/node_modules` at install time, so the API
install must happen *after* the database package is built.

## 2. Required production environment

API (`apps/api`):

| Variable | Requirement |
| --- | --- |
| `NODE_ENV` | `production` |
| `DATABASE_URL` | PostgreSQL URL to a **dedicated production database**. The API refuses to start against `ubos_development` in production. |
| `WEBHOOK_SECRET_ENCRYPTION_KEY` | 32-byte key, base64 (44 chars) — **no hardcoded default**. Missing, short or malformed → process exits (fail-closed). |
| `FRONTEND_ORIGIN` | Exact HTTPS origin of the web app, e.g. `https://app.example.com`. No wildcard. |
| `NEXT_PUBLIC_API_URL` | HTTPS origin of the API, e.g. `https://api.example.com` (also baked into the web bundle at build time). |
| `COOKIE_SAME_SITE` | `none` when the web and API are on different sites (requires HTTPS); the session cookie is `Secure` in production. |
| `API_PORT` / `API_HOST` | Bind address (typically behind a TLS-terminating reverse proxy). |

Web (`apps/web`): `NEXT_PUBLIC_API_URL` set at **build** time (inlined).

Never commit `.env`; inject secrets from the platform secret store.

## 3. Database preparation

```powershell
cd packages/database
$env:DATABASE_URL = "<production url>"
npm ci
npm run generate
npm run build
npm run migrate:deploy
```

`migrate:deploy` applies committed migrations only; it never uses `migrate dev`.

## 4. Local executable security / startup checks (verified 2026-12-17)

Run against the clean snapshot build (`$env:TEMP\ubos-rc-snapshot-20261215`):

| Check | Result |
| --- | --- |
| `NODE_ENV=production` with `DATABASE_URL` → `ubos_development` | refused (exit ≠ 0) |
| `WEBHOOK_SECRET_ENCRYPTION_KEY` missing | refused (exit ≠ 0) |
| `WEBHOOK_SECRET_ENCRYPTION_KEY` weak/short | refused (exit ≠ 0) |
| HTTPS origins + strong key + dedicated DB | starts; `/health/live` 200, `/health/ready` 200; unauthenticated `/auth/me` → 401; CORS `Access-Control-Allow-Origin` equals `FRONTEND_ORIGIN` |
| Security headers suite | `.github/scripts/verify-security-suite.cjs` (runs in hosted CI against the started API) — **not run here** |

## 5. Deployment steps (after approval)

1. CI green on the release commit (unit, integration, Playwright, security suite).
2. Provision managed PostgreSQL; restrict network access; enable TLS.
3. Build artefacts per §1 on the release commit.
4. Run `npm run migrate:deploy` from `packages/database`.
5. Start API and web behind TLS-terminating reverse proxy (HTTPS only).
6. Run the HTTPS production smoke tests (§6).
7. Enable the encrypted backup schedule (§ backup policy).

## 6. HTTPS production smoke tests (prepared, not executed)

Run after deploy with the production base URLs:

```bash
API=https://api.example.com
WEB=https://app.example.com
curl -fsS "$API/health/live"            # expect 200
curl -fsS "$API/health/ready"           # expect 200
curl -sS -o /dev/null -w '%{http_code}' "$WEB"                 # expect 200
curl -sS -o /dev/null -w '%{http_code}' "$API/auth/me"         # expect 401
curl -sSI "$API/health/live" | grep -i strict-transport-security  # HSTS present
curl -sSI "$WEB" | grep -i strict-transport-security              # HSTS present
```

Confirm the session cookie on login carries `Secure; SameSite=None` (or
`SameSite=Lax` if same-site).

## 7. Hosted CI (prepared, not executed)

`.github/workflows/ci.yml` runs the dependency-ordered clean build, unit +
integration tests, Playwright, and the HTTP security suite on push. It has not
been executed for this release because nothing has been pushed. Owner approval
is required to commit, push and trigger it.

## 8. Backup / recovery

See `docs/BACKUP-RESTORE-POLICY.md`. Encrypted backup/restore scripts:
`scripts/pg-backup-encrypted.ps1`, `scripts/pg-restore-encrypted.ps1` (GnuPG
symmetric AES with authenticated decryption; fail-closed without a key;
BOM-less passphrase normalisation fixed in this release). Store the passphrase
outside the backup host (secret manager / HSM), file ACL restricted to the
service account.
