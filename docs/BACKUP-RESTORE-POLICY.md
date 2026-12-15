# UBOS Backup and Restore Policy

Status: **IMPLEMENTED (local) / ENCRYPTION: VERIFIED LOCALLY (AES-256 GPG) / KEY CUSTODY, OFF-HOST & RPO-RTO: OWNER DECISION REQUIRED**

## 1. Current implementation (verified)

| Item                 | Value                                                                                             | Evidence                  |
| -------------------- | ------------------------------------------------------------------------------------------------- | ------------------------- |
| Backup script        | `scripts/pg-backup-phase9.ps1`                                                                    | executed 2026-12-12       |
| Restore script       | `scripts/pg-restore-verify-phase9.ps1`                                                            | executed twice 2026-12-12 |
| Archive format       | `pg_dump -Fc` (custom format)                                                                     | `-Fc` in script           |
| Source restriction   | local host **and** database name exactly `ubos_development`                                       | guard in both scripts     |
| Target restriction   | restore always creates a fresh `ubos_verify_<ts>_<rand32>` database                               | CSPRNG-generated name     |
| Protected targets    | `postgres`, `template0/1`, `ubos_development`, `ubos_production`, `production`, `prod`, `staging` | `$ForbiddenTargetNames`   |
| Overwrite protection | archive opened with `FileMode::CreateNew` + `FileShare::None`                                     | script                    |
| Archive ACL          | owner + Administrators + SYSTEM only, inheritance disabled                                        | verified post-write       |
| Integrity check      | size > 0 and `pg_restore -l` succeeds                                                             | script                    |
| Credential handling  | never printed; `DATABASE_URL` read from environment                                               | script                    |
| Auto-cleanup         | none — verification DBs are left for explicit removal                                             | by design                 |

### Encryption status

**IMPLEMENTED AND VERIFIED (2026-12-15) — local.** The separate encrypted
pipeline `scripts/pg-backup-encrypted.ps1` → `scripts/pg-restore-encrypted.ps1`
now works end-to-end and was exercised against `ubos_development`:

| Item | Value |
| --- | --- |
| Encryption | OpenPGP symmetric, AES256 (cipher 9), SHA512 S2K, count 65011712 |
| Plaintext on disk | never — `pg_dump -Fc` is piped straight into `gpg` |
| Archive | `backups/backup_ubos_development_<ts>_<guid>.backup.gpg`, 1,312,201 bytes |
| Key handling | `UBOS_BACKUP_PASSPHRASE_FILE` (preferred) or `UBOS_BACKUP_PASSPHRASE`; fail-closed if absent or < 24 chars |
| Archive ACL | owner + Administrators + SYSTEM only, inheritance disabled |
| Restore drill | fresh `ubos_restore_<rand10>`; 11 tables, 5,980 rows reconciled, 6 Inventory columns → **PASS** |
| Wrong key | decryption rejected (exit 2) → **PASS** |
| Tampered archive | modified archive rejected (exit 2) → **PASS** |

The untouched plaintext pipeline (`pg-backup-phase9.ps1` / `pg-restore-verify-phase9.ps1`)
still exists and remains plaintext + NTFS ACL only; its archives are **not** encrypted.
Claiming otherwise would be false.

Defects fixed in the encrypted scripts on 2026-12-15 (all surfaced by trying to use them):

- `ProcessStartInfo.ArgumentList` does not exist in Windows PowerShell 5.1 → arguments are now quoted for the Windows command line.
- `gpg --list-packets` diagnostics on stderr aborted the backup under `$ErrorActionPreference=Stop` → the call is now captured via `Process`.
- `psql` returns `$null` when no row matches → `.Trim()` calls made null-safe.
- Integrity check used snake_case table names (`organizations`, `users`, …) that do not exist; Prisma tables are PascalCase (`Organization`, `User`, …), and PowerShell 5.1 strips embedded double quotes from arguments to native programs → queries now run on stdin via `\gexec` + `format(…, %I)`.

### Storage location

`<repository>/backups/` — local disk, inside the repository tree. `backups/`
is git-ignored so archives are never committed.

## 2. Drill evidence (2026-12-12)

| Step                                     | Result                                             |
| ---------------------------------------- | -------------------------------------------------- |
| Source fingerprint (md5 of 500 user ids) | `2d1d4256…` (recorded before and after)            |
| Backup duration                          | 1.8 s, 1,314,048 bytes                             |
| Archive integrity                        | `pg_restore -l` OK                                 |
| Restore duration                         | 3.3 s (drill 1) / 2.8 s (drill 2, hardened checks) |
| Restored tables                          | 33                                                 |
| Restored rows                            | 45,372                                             |
| Restored migrations                      | 15 applied                                         |
| Restored user/org/sale counts            | 1761 / 1477 / 135 — exact match to source          |
| Restored data fingerprint                | `2d1d4256…` — identical to source                  |
| Source unchanged after drill             | yes (fingerprint identical)                        |
| Drill databases                          | removed after verification                         |

Measured restore time **≈3 s** for this dataset. This is the only measured
figure; it must not be extrapolated to production data volumes.

## 3. Restore verification hardening (implemented)

The previous script printed row/table counts but asserted nothing, so a
truncated restore could have "passed". The script now fails unless:

- the public table count is numeric and > 0,
- the row count is numeric and > 0,
- `_prisma_migrations` contains at least one successfully applied,
  non-rolled-back migration.

## 4. Owner decisions required

| ID      | Decision                                                                                              | Consequence if undecided                                                |
| ------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| **B-1** | Backup destination outside the repository/host                                                        | A disk or ransomware event destroys backups with the source.            |
| **B-2** | Encryption mechanism and key custody (e.g. OS-level volume encryption, KMS, age/GPG with offline key) | Archives are readable by anyone with disk access.                       |
| **B-3** | Retention period and cleanup authority                                                                | Unbounded growth, or accidental deletion of the only good backup.       |
| **B-4** | **RPO** (acceptable data-loss window)                                                                 | Backup frequency cannot be justified.                                   |
| **B-5** | **RTO** (acceptable recovery time)                                                                    | Recovery objective cannot be stated; measured ~3 s is not a commitment. |
| **B-6** | Who may execute restore, and who authorizes dropping verification DBs                                 | Verification databases accumulate.                                      |
| **B-7** | Monitoring / failure notification channel                                                             | Silent backup failure goes unnoticed.                                   |

## 5. Rules

1. Never point backup or restore at `ubos_development` as a **restore target**,
   nor at any production database.
2. Never run `pg_restore` against an existing database; always a fresh
   `ubos_verify_*`.
3. Never delete a verification database without explicit authorization
   (owner decision B-6).
4. Never store credentials in scripts, logs, or archives.
5. A production backup implementation must add encryption (B-2) before it is
   used for disaster recovery.

## 6. Known limitation

Backup/restore has been proven **locally only**, on a local PostgreSQL 18
instance — both the plaintext and the encrypted pipeline. It has not been
exercised against a hosted/managed PostgreSQL service. Off-host storage, key
custody, retention and RPO/RTO remain owner decisions (B-1…B-7).
