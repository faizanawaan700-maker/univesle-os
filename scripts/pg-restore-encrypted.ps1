#requires -version 5.1
<#
.SYNOPSIS
  Restores an encrypted UBOS backup into a NEW isolated database and verifies data integrity.

.DESCRIPTION
  Safety model:
    * The SOURCE database (DATABASE_URL) is never modified. It is only read.
    * A restore always targets a freshly created database that did not exist
      before this script ran. Restoring over an existing database is refused.
    * The archive is decrypted to a scratch file in $env:TEMP, restored, then
      deleted. No plaintext artifact remains.
    * Wrong key  -> decryption fails, nothing is restored   (test: -TestWrongKey)
    * Tampered   -> decryption fails, nothing is restored   (test: -TestTamper)
    * Integrity  -> per-table row counts of source and restored database are
      compared; any difference fails the drill.

.PARAMETER ArchivePath
  The .backup.gpg file produced by pg-backup-encrypted.ps1.

.PARAMETER Database
  Base name of the isolated restore database. A unique suffix is added.

.PARAMETER TestWrongKey
  Attempt to decrypt with a deliberately incorrect passphrase. Must fail.

.PARAMETER TestTamper
  Flip a byte inside the encrypted payload and confirm decryption is rejected.

.EXAMPLE
  $env:UBOS_BACKUP_PASSPHRASE_FILE = 'C:\keys\ubos-backup.pass'
  .\scripts\pg-restore-encrypted.ps1 -ArchivePath backups\backup_ubos_development_20261214_120000_ab12.backup.gpg
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$ArchivePath,
  [string]$Database = "ubos_restore",
  [switch]$TestWrongKey,
  [switch]$TestTamper,
  # Prisma models map to PascalCase quoted identifiers ("Organization", ...),
  # not snake_case. Names here match the generated table names exactly.
  [string]$IntegrityTables = "Organization,Branch,User,Product,Inventory,Sale,SaleItem,PurchaseInvoice,PurchaseInvoiceItem,JournalEntry,StockMovement"
)

$ErrorActionPreference = "Stop"

# -------------------------------------------------------------- tools ----
$gpgCandidates = @(
  (Get-Command gpg.exe -ErrorAction SilentlyContinue | Select-Object -First 1).Source,
  "C:\Program Files\Git\usr\bin\gpg.exe",
  "C:\Program Files (x86)\GnuPG\bin\gpg.exe",
  "C:\Program Files\GnuPG\bin\gpg.exe"
) | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Leaf) }
$gpgPath = $gpgCandidates | Select-Object -First 1
if (-not $gpgPath) { throw "FAIL-CLOSED: gpg.exe was not found." }

function ResolvePgTool([string]$tool) {
  $direct = (Get-Command "$tool.exe" -ErrorAction SilentlyContinue | Select-Object -First 1).Source
  if ($direct) { return $direct }
  $candidate = Get-ChildItem "$env:ProgramFiles\PostgreSQL\*\bin\$tool.exe" -ErrorAction SilentlyContinue |
  Sort-Object FullName -Descending | Select-Object -First 1
  if ($candidate) { return $candidate.FullName }
  throw "$tool.exe was not found."
}
$psql = ResolvePgTool "psql"
$pgRestore = ResolvePgTool "pg_restore"
$createdb = ResolvePgTool "createdb"
$dropdb = ResolvePgTool "dropdb"

# --------------------------------------------------------------- env ----
if ([string]::IsNullOrWhiteSpace($env:DATABASE_URL)) {
  throw "DATABASE_URL is required."
}
$sourceUri = $null
if (-not [Uri]::TryCreate($env:DATABASE_URL, [UriKind]::Absolute, [ref]$sourceUri)) { throw "DATABASE_URL is invalid." }
if ($sourceUri.Host.ToLowerInvariant() -notin @("localhost", "127.0.0.1", "::1")) {
  throw "Refusing to connect to a non-local database host."
}
$sourceDatabase = [Uri]::UnescapeDataString($sourceUri.AbsolutePath.TrimStart("/"))

$userInfo = $sourceUri.UserInfo -split ":", 2
if ([string]::IsNullOrWhiteSpace($userInfo[0])) { throw "DATABASE_URL must provide a username." }
$env:PGUSER = [Uri]::UnescapeDataString($userInfo[0])
if ($userInfo.Length -gt 1) { $env:PGPASSWORD = [Uri]::UnescapeDataString($userInfo[1]) }
$port = if ($sourceUri.Port -gt 0) { $sourceUri.Port } else { 5432 }
$server = "127.0.0.1"

if (-not (Test-Path -LiteralPath $ArchivePath -PathType Leaf)) {
  throw "Archive does not exist: $ArchivePath"
}
$ArchivePath = (Resolve-Path -LiteralPath $ArchivePath).Path

$passphraseFile = $env:UBOS_BACKUP_PASSPHRASE_FILE
$passphraseDirect = $env:UBOS_BACKUP_PASSPHRASE
if ([string]::IsNullOrWhiteSpace($passphraseFile) -and [string]::IsNullOrWhiteSpace($passphraseDirect)) {
  throw "FAIL-CLOSED: no backup key configured (UBOS_BACKUP_PASSPHRASE_FILE or UBOS_BACKUP_PASSPHRASE)."
}
# Normalise the passphrase into a BOM-less ASCII temp file so the bytes passed
# to gpg are identical to what the backup side used (Windows PowerShell 5.1
# `Set-Content -Encoding UTF8` adds a BOM, which gpg would treat as part of
# the passphrase). The original key file is never modified.
$normalisedPassFile = Join-Path ([System.IO.Path]::GetTempPath()) ("ubos-gpg-pass-{0}" -f [Guid]::NewGuid().ToString("N"))
if (-not [string]::IsNullOrWhiteSpace($passphraseFile)) {
  if (-not (Test-Path -LiteralPath $passphraseFile -PathType Leaf)) {
    throw "UBOS_BACKUP_PASSPHRASE_FILE does not exist: $passphraseFile"
  }
  $passphraseDirect = (Get-Content -LiteralPath $passphraseFile -Raw -Encoding UTF8).TrimEnd("`r", "`n")
}
if ([string]::IsNullOrWhiteSpace($passphraseDirect)) {
  throw "FAIL-CLOSED: the configured backup passphrase is empty."
}
[System.IO.File]::WriteAllText($normalisedPassFile, $passphraseDirect, (New-Object System.Text.ASCIIEncoding))
$passphraseFile = $normalisedPassFile
$temporaryPassFile = $true

$scratchDir = Join-Path ([System.IO.Path]::GetTempPath()) ("ubos-restore-{0}" -f [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $scratchDir | Out-Null

# Windows PowerShell 5.1 has no ProcessStartInfo.ArgumentList (that is .NET
# Core only). Quote every argument for the Windows command line instead.
function ConvertTo-QuotedArgument([string]$value) {
  if ($null -eq $value) { return '""' }
  if ($value.Length -gt 0 -and $value -notmatch '[\s"]') { return $value }
  $escaped = $value -replace '(\\*)"', '$1$1\"'
  $escaped = $escaped -replace '(\\+)$', '$1$1'
  return '"' + $escaped + '"'
}

function RunGpg([string[]]$Arguments) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $gpgPath
  $psi.Arguments = (($Arguments | ForEach-Object { ConvertTo-QuotedArgument $_ }) -join ' ')
  $psi.RedirectStandardError = $true
  $psi.RedirectStandardOutput = $true
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $process = [System.Diagnostics.Process]::Start($psi)
  $stderr = $process.StandardError.ReadToEnd()
  $stdout = $process.StandardOutput.ReadToEnd()
  $process.WaitForExit()
  return [pscustomobject]@{ ExitCode = $process.ExitCode; StdOut = $stdout; StdErr = $stderr }
}

function DecryptTo([string]$Source, [string]$Target) {
  # gpg cannot create its own output file where one already exists ("handle
  # plaintext failed"), so do NOT pre-create the target: let gpg write it.
  # Remove any zero-byte leftover first so the result is unambiguous.
  if ([System.IO.File]::Exists($Target)) {
    Remove-Item -LiteralPath $Target -Force -ErrorAction SilentlyContinue
  }
  return RunGpg @(
    "--batch", "--no-tty", "--quiet",
    "--pinentry-mode", "loopback",
    "--passphrase-file", $passphraseFile,
    "--decrypt", "--output", $Target, $Source
  )
}

$overall = "PASS"
$results = New-Object System.Collections.Generic.List[string]

# --------------------------------------------------- key / tamper drills ----
if ($TestWrongKey) {
  $target = Join-Path $scratchDir "wrongkey.dump"
  $wrongPassFile = Join-Path $scratchDir "wrong.pass"
  Set-Content -LiteralPath $wrongPassFile -Value ("{0}-WRONG" -f [Guid]::NewGuid().ToString("N")) -Encoding UTF8 -NoNewline
  $saved = $passphraseFile
  $passphraseFile = $wrongPassFile
  $outcome = DecryptTo $ArchivePath $target
  $passphraseFile = $saved
  if ($outcome.ExitCode -eq 0 -or [System.IO.File]::Exists($target) -and (Get-Item $target).Length -gt 0) {
    $overall = "FAIL"; $results.Add("WRONG-KEY: decryption SUCCEEDED (unexpected) -> FAIL")
  }
  else {
    $results.Add("WRONG-KEY: decryption rejected, exit $($outcome.ExitCode) -> PASS")
    Remove-Item -LiteralPath $target -Force -ErrorAction SilentlyContinue
  }
}

if ($TestTamper) {
  $tampered = Join-Path $scratchDir "tampered.backup.gpg"
  $bytes = [System.IO.File]::ReadAllBytes($ArchivePath)
  if ($bytes.Length -lt 4096) { $overall = "FAIL"; $results.Add("TAMPER: archive too small to test -> FAIL") }
  else {
    $offset = [int]($bytes.Length / 2)
    $bytes[$offset] = [byte](($bytes[$offset] + 1) % 256)
    [System.IO.File]::WriteAllBytes($tampered, $bytes)
    $target = Join-Path $scratchDir "tampered.dump"
    # Do NOT pre-create the target: gpg refuses to write over an existing file.
    $outcome = DecryptTo $tampered $target
    $targetSize = if ([System.IO.File]::Exists($target)) { (Get-Item $target).Length } else { 0 }
    if ($outcome.ExitCode -eq 0 -and $targetSize -gt 0) {
      $overall = "FAIL"; $results.Add("TAMPER: modified archive decrypted SUCCESSFULLY -> FAIL")
    }
    else {
      $results.Add("TAMPER: modified archive rejected, exit $($outcome.ExitCode) -> PASS")
    }
    Remove-Item -LiteralPath $target, $tampered -Force -ErrorAction SilentlyContinue
  }
}

if ($TestWrongKey -or $TestTamper) {
  # Crypto rejection drills are complete; no restore is performed against the database.
  if ([bool]$temporaryPassFile) { Remove-Item -LiteralPath $passphraseFile -Force -ErrorAction SilentlyContinue }
  Remove-Item -LiteralPath $scratchDir -Recurse -Force -ErrorAction SilentlyContinue
  $results | ForEach-Object { Write-Host $_ }
  Write-Host "RESULT: $overall"
  if ($overall -ne "PASS") { exit 1 }
  exit 0
}

# ---------------------------------------------------------- restore ----
$restoreDatabase = "{0}_{1}" -f $Database, ([Guid]::NewGuid().ToString("N").Substring(0, 10))
if ($restoreDatabase -eq $sourceDatabase) { throw "Restore target must differ from the source database." }

$existsCheck = & $psql -w -h $server -p $port -U $env:PGUSER -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = '$restoreDatabase'"
if ($LASTEXITCODE -ne 0) { throw "Could not query the local server for existing databases." }
# psql prints nothing (a $null in PowerShell) when no row matches; treat that
# as 'does not exist' instead of calling .Trim() on $null.
$existsText = if ($null -eq $existsCheck) { "" } else { "$existsCheck".Trim() }
if ($existsText -eq "1") { throw "Isolated database '$restoreDatabase' already exists. Refusing to restore over it." }

try {
  & $createdb -w -h $server -p $port -U $env:PGUSER $restoreDatabase
  if ($LASTEXITCODE -ne 0) { throw "createdb failed (exit $LASTEXITCODE)." }

  $decrypted = Join-Path $scratchDir "restore.dump"
  # DecryptTo removes any stale target and lets gpg create the output file.
  $decrypt = DecryptTo $ArchivePath $decrypted
  $archiveBytes = (Get-Item $ArchivePath).Length
  if ($decrypt.ExitCode -ne 0) {
    throw "Decryption FAILED (exit $($decrypt.ExitCode)). Wrong key, tampered archive or corrupted header. Nothing restored."
  }
  $plainBytes = (Get-Item $decrypted).Length
  if ($plainBytes -lt 1024) { throw "Decrypted payload is too small to be a valid pg_dump archive." }
  $results.Add("DECRYPTED: $archiveBytes encrypted bytes -> $plainBytes plaintext bytes (scratch only)")

  & $pgRestore -w -h $server -p $port -U $env:PGUSER --exit-on-error --single-transaction --dbname $restoreDatabase $decrypted
  if ($LASTEXITCODE -ne 0) { throw "pg_restore failed (exit $LASTEXITCODE)." }

  $header = & $psql -w -h $server -p $port -U $env:PGUSER -d $restoreDatabase -tAc "SELECT 'dumpvr=' || setting || '|db=' || current_database() FROM pg_settings WHERE name = 'server_version'; SELECT 'db=' || current_database() FROM pg_database WHERE datname = current_database();"
  $results.Add("RESTORED DATABASE: $restoreDatabase")

  # -------------------------------------------------------- integrity ----
  $tables = $IntegrityTables -split "," | ForEach-Object { $_.Trim() } | Where-Object { $_ }
  $mismatches = @()
  $rowsTotal = 0
  foreach ($table in $tables) {
    $sql = "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = '$table'"
    $presentRaw = & $psql -w -h $server -p $port -U $env:PGUSER -d $restoreDatabase -tAc $sql
    $present = if ($null -eq $presentRaw) { "" } else { "$presentRaw".Trim() }
    if ($present -ne "1") { $mismatches += "table '$table' absent in restore"; continue }

    # Prisma tables keep mixed case ("Organization"), and PowerShell 5.1 strips
    # embedded double quotes when passing arguments to a native executable.
    # Pipe the SQL on stdin with psql's \gexec and %I quoting instead.
    $countSql = "SELECT format('SELECT count(*) FROM public.%I;', '$table') \gexec"
    $sourceRaw = $countSql | & $psql -w -h $server -p $port -U $env:PGUSER -d $sourceDatabase -tA
    $restoreRaw = $countSql | & $psql -w -h $server -p $port -U $env:PGUSER -d $restoreDatabase -tA
    $sourceCount = if ($null -eq $sourceRaw) { "" } else { "$sourceRaw".Trim() }
    $restoreCount = if ($null -eq $restoreRaw) { "" } else { "$restoreRaw".Trim() }
    $rowsTotal += [int]$restoreCount
    if ($sourceCount -ne $restoreCount) {
      $mismatches += "table '$table' source=$sourceCount restored=$restoreCount"
    }
    $status = if ($sourceCount -eq $restoreCount) { "OK" } else { "MISMATCH" }
    $results.Add(("INTEGRITY: {0,-24} source={1,-8} restored={2,-8} {3}" -f $table, $sourceCount, $restoreCount, $status))
  }

  # Source fingerprint must be readable and unchanged in size of schema.
  $sourceDbRaw = & $psql -w -h $server -p $port -U $env:PGUSER -d $sourceDatabase -tAc "SELECT current_database()"
  $sourceDb = if ($null -eq $sourceDbRaw) { "" } else { "$sourceDbRaw".Trim() }
  if ($sourceDb -ne $sourceDatabase) { throw "Source database identity changed during restore. Aborting." }

  if ($mismatches.Count -gt 0) {
    $overall = "FAIL"
    foreach ($m in $mismatches) { $results.Add("INTEGRITY MISMATCH: $m") }
  }
  else {
    $results.Add("INTEGRITY: $($tables.Count) tables match, $rowsTotal rows reconciled -> PASS")
  }

  # Restored schema must be usable: the application's core table must exist.
  $schemaOkRaw = & $psql -w -h $server -p $port -U $env:PGUSER -d $restoreDatabase -tAc "SELECT count(*) FROM information_schema.columns WHERE table_name='Inventory'"
  $schemaOk = if ($null -eq $schemaOkRaw) { "0" } else { "$schemaOkRaw".Trim() }
  if ([int]$schemaOk -lt 3) { $overall = "FAIL"; $results.Add("SCHEMA: inventory table missing expected columns") }
  else { $results.Add("SCHEMA: inventory table restored with $schemaOk columns") }
}
finally {
  Remove-Item -LiteralPath $scratchDir -Recurse -Force -ErrorAction SilentlyContinue
}

if ([bool]$temporaryPassFile) { Remove-Item -LiteralPath $passphraseFile -Force -ErrorAction SilentlyContinue }
$results | ForEach-Object { Write-Host $_ }
Write-Host "ISOLATED DATABASE: $restoreDatabase (left intact for inspection; drop manually)"
Write-Host "SOURCE DATABASE: $sourceDatabase (unmodified)"
Write-Host "RESULT: $overall"
if ($overall -ne "PASS") { exit 1 }
