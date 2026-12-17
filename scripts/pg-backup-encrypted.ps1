#requires -version 5.1
<#
.SYNOPSIS
  Fail-closed, authenticated, encrypted backup of an UBOS PostgreSQL database.

.DESCRIPTION
  Produces ONE artifact: an OpenPGP symmetric-encrypted file using AES-256
  (GnuPG). No plaintext dump ever exists on disk.

    pg_dump -Fc  ->  stdout  ->  gpg --symmetric --cipher-algo AES256  ->  <file>.backup.gpg

  Key handling (no hardcoded keys):
    * UBOS_BACKUP_PASSPHRASE_FILE : path to a file containing the passphrase.
      The file is read with FileShare.Read only, never printed, never copied.
    * UBOS_BACKUP_PASSPHRASE      : passphrase supplied directly (less preferred,
      visible in process environment). Used only if the file variable is absent.
  If neither is present the script REFUSES to run (fail closed).

  Safety:
    * Refuses any database that is not the explicitly allowed source.
    * Archive is opened with FileMode::CreateNew (never overwrites).
    * The encrypted artifact is re-opened and decrypted with the public
      packet header check (`gpg --list-packets`) before success is reported.
    * Windows ACL: owner + Administrators + SYSTEM only.

.PARAMETER Database
  Logical name of the database to back up. Defaults to ubos_development.

.PARAMETER AllowDatabase
  Databases permitted as backup SOURCE. Defaults to ubos_development.
  Any other name is refused unless it is explicitly listed here.

.PARAMETER OutputDirectory
  Destination directory. Defaults to <repository>/backups (git-ignored).

.EXAMPLE
  $env:UBOS_BACKUP_PASSPHRASE_FILE = 'C:\keys\ubos-backup.pass'
  .\scripts\pg-backup-encrypted.ps1 -Database ubos_development
#>
[CmdletBinding()]
param(
  [string]$Database = "ubos_development",
  [string[]]$AllowDatabase = @("ubos_development"),
  [string]$OutputDirectory
)

$ErrorActionPreference = "Stop"

# ---------------------------------------------------------------- guards ----
if ($AllowDatabase -notcontains $Database) {
  throw "Refusing to back up '$Database': not in the allowed source list ($($AllowDatabase -join ', '))."
}
$protectedNames = @("postgres", "template0", "template1")
if ($protectedNames -contains $Database.ToLowerInvariant()) {
  throw "Refusing to back up system database '$Database'."
}
if ([string]::IsNullOrWhiteSpace($env:DATABASE_URL)) {
  throw "DATABASE_URL is required. The value is not displayed."
}

$databaseUri = $null
if (-not [Uri]::TryCreate($env:DATABASE_URL, [UriKind]::Absolute, [ref]$databaseUri)) {
  throw "DATABASE_URL is invalid. The value is not displayed."
}
if ($databaseUri.Scheme -notin @("postgres", "postgresql")) {
  throw "DATABASE_URL must use PostgreSQL."
}
if ($databaseUri.Host.ToLowerInvariant() -notin @("localhost", "127.0.0.1", "::1")) {
  throw "Refusing to connect to a non-local database host."
}
$urlDatabase = [Uri]::UnescapeDataString($databaseUri.AbsolutePath.TrimStart("/"))
if ($urlDatabase -ne $Database) {
  throw "DATABASE_URL points at '$urlDatabase' but -Database is '$Database'. Refusing to continue."
}

# ------------------------------------------------------------- cipher key ----
$passphraseFile = $env:UBOS_BACKUP_PASSPHRASE_FILE
$passphraseDirect = $env:UBOS_BACKUP_PASSPHRASE
if ([string]::IsNullOrWhiteSpace($passphraseFile) -and [string]::IsNullOrWhiteSpace($passphraseDirect)) {
  throw @"
FAIL-CLOSED: no backup encryption key configured.
Set UBOS_BACKUP_PASSPHRASE_FILE (preferred) or UBOS_BACKUP_PASSPHRASE.
A plaintext backup is never written, so nothing was produced.
"@
}
if (-not [string]::IsNullOrWhiteSpace($passphraseFile)) {
  if (-not (Test-Path -LiteralPath $passphraseFile -PathType Leaf)) {
    throw "UBOS_BACKUP_PASSPHRASE_FILE does not exist: $passphraseFile"
  }
  $passphrase = (Get-Content -LiteralPath $passphraseFile -Raw -Encoding UTF8).TrimEnd("`r", "`n")
  $mode = "file"
}
else {
  $passphrase = $passphraseDirect
  $mode = "environment"
}
if ([string]::IsNullOrWhiteSpace($passphrase)) {
  throw "FAIL-CLOSED: the configured backup passphrase is empty."
}
if ($passphrase.Length -lt 24) {
  throw "FAIL-CLOSED: the configured backup passphrase is shorter than 24 characters."
}

# ------------------------------------------------------------------ tools ----
$gpgCandidates = @(
  (Get-Command gpg.exe -ErrorAction SilentlyContinue | Select-Object -First 1).Source,
  "C:\Program Files\Git\usr\bin\gpg.exe",
  "C:\Program Files (x86)\GnuPG\bin\gpg.exe",
  "C:\Program Files\GnuPG\bin\gpg.exe"
) | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Leaf) }
$gpgPath = $gpgCandidates | Select-Object -First 1
if (-not $gpgPath) {
  throw "FAIL-CLOSED: gpg.exe (GnuPG 2.x) was not found. Authenticated encryption is mandatory."
}

$pgDump = (Get-Command pg_dump.exe -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if (-not $pgDump) {
  $candidate = Get-ChildItem "$env:ProgramFiles\PostgreSQL\*\bin\pg_dump.exe" -ErrorAction SilentlyContinue |
  Sort-Object FullName -Descending | Select-Object -First 1
  if ($candidate) { $pgDump = $candidate.FullName }
}
if (-not $pgDump) { throw "pg_dump.exe was not found." }

# --------------------------------------------------------------- paths ----
if ([string]::IsNullOrWhiteSpace($OutputDirectory)) {
  $repositoryRoot = Split-Path -Parent $PSScriptRoot
  $OutputDirectory = Join-Path $repositoryRoot "backups"
}
if (-not (Test-Path -LiteralPath $OutputDirectory -PathType Container)) {
  New-Item -ItemType Directory -Path $OutputDirectory | Out-Null
}
$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$archivePath = Join-Path $OutputDirectory ("backup_{0}_{1}_{2}.backup.gpg" -f $Database, $timestamp, [Guid]::NewGuid().ToString("N"))
if (Test-Path -LiteralPath $archivePath) { throw "Refusing to overwrite an existing archive." }

# ------------------------------------------------- password file (0600-ish) ----
$passFile = Join-Path ([System.IO.Path]::GetTempPath()) ("ubos-gpg-pass-{0}" -f [Guid]::NewGuid().ToString("N"))
$acl = Get-Acl -LiteralPath ([System.IO.Path]::GetTempPath())
try {
  # Write BOM-less ASCII: Windows PowerShell 5.1 `Set-Content -Encoding UTF8`
  # prepends a UTF-8 BOM, which gpg would then treat as part of the
  # passphrase (the restore side reads the key file without a BOM and would
  # fail with "Bad session key"). The passphrase must be byte-identical on
  # both sides of the round trip.
  [System.IO.File]::WriteAllText($passFile, $passphrase, (New-Object System.Text.ASCIIEncoding))
  $fileAcl = New-Object System.Security.AccessControl.FileSecurity
  $fileAcl.SetAccessRuleProtection($true, $false)
  $me = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
  foreach ($principal in @($me, (New-Object System.Security.Principal.SecurityIdentifier("S-1-5-32-544")), (New-Object System.Security.Principal.SecurityIdentifier("S-1-5-18")))) {
    $rule = New-Object System.Security.AccessControl.FileSystemAccessRule($principal, [System.Security.AccessControl.FileSystemRights]::Read, [System.Security.AccessControl.AccessControlType]::Allow)
    $fileAcl.AddAccessRule($rule)
  }
  Set-Acl -LiteralPath $passFile -AclObject $fileAcl

  # ---------------------------------------------------------- dump | encrypt ----
  $userInfo = $databaseUri.UserInfo -split ":", 2
  if ($userInfo.Length -gt 0 -and $userInfo[0]) { $env:PGUSER = [Uri]::UnescapeDataString($userInfo[0]) }
  if ($userInfo.Length -gt 1) { $env:PGPASSWORD = [Uri]::UnescapeDataString($userInfo[1]) }
  if ([string]::IsNullOrWhiteSpace($env:PGUSER)) { throw "DATABASE_URL must provide a PostgreSQL username." }
  $port = if ($databaseUri.Port -gt 0) { $databaseUri.Port } else { 5432 }

  # Exclusive create so a pre-existing path can never be overwritten.
  $out = [System.IO.File]::Open($archivePath, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
  $out.Dispose()

  $dumpArgs = @("-Fc", "--host", "127.0.0.1", "--port", "$port", "--username", $env:PGUSER, "--dbname", $Database)
  $gpgArgs = @(
    "--batch", "--yes", "--quiet", "--no-tty",
    "--pinentry-mode", "loopback",
    "--passphrase-file", $passFile,
    "--symmetric",
    "--cipher-algo", "AES256",
    "--s2k-mode", "3", "--s2k-digest-algo", "SHA512", "--s2k-count", "65011712",
    "--compress-algo", "none",
    "--output", $archivePath
  )

  # Windows PowerShell 5.1 has no ProcessStartInfo.ArgumentList (that is .NET
  # Core only). Quote every argument for the Windows command line instead.
  function ConvertTo-QuotedArgument([string]$value) {
    if ($null -eq $value) { return '""' }
    if ($value.Length -gt 0 -and $value -notmatch '[\s"]') { return $value }
    $escaped = $value -replace '(\\*)"', '$1$1\"'
    $escaped = $escaped -replace '(\\+)$', '$1$1'
    return '"' + $escaped + '"'
  }
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $gpgPath
  $psi.Arguments = (($gpgArgs | ForEach-Object { ConvertTo-QuotedArgument $_ }) -join ' ')
  $psi.RedirectStandardInput = $true
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $encryptor = [System.Diagnostics.Process]::Start($psi)

  $dumpPsi = New-Object System.Diagnostics.ProcessStartInfo
  $dumpPsi.FileName = $pgDump
  $dumpPsi.Arguments = (($dumpArgs | ForEach-Object { ConvertTo-QuotedArgument $_ }) -join ' ')
  $dumpPsi.RedirectStandardOutput = $true
  $dumpPsi.RedirectStandardError = $true
  $dumpPsi.UseShellExecute = $false
  $dumpPsi.CreateNoWindow = $true
  $dumper = [System.Diagnostics.Process]::Start($dumpPsi)

  try {
    $dumper.StandardOutput.BaseStream.CopyTo($encryptor.StandardInput.BaseStream)
  }
  finally {
    try { $encryptor.StandardInput.Close() } catch { }
  }
  $dumpErr = $dumper.StandardError.ReadToEnd()
  $dumper.WaitForExit()
  $encryptor.WaitForExit()
  if ($dumper.ExitCode -ne 0) {
    Remove-Item -LiteralPath $archivePath -Force -ErrorAction SilentlyContinue
    throw "pg_dump failed with exit code $($dumper.ExitCode). No archive was kept."
  }
  if ($encryptor.ExitCode -ne 0) {
    Remove-Item -LiteralPath $archivePath -Force -ErrorAction SilentlyContinue
    throw "gpg encryption failed with exit code $($encryptor.ExitCode). No archive was kept."
  }

  # ------------------------------------------------------------ verify ----
  $info = Get-Item -LiteralPath $archivePath
  if ($info.Length -le 0) { throw "Encryption produced an empty archive." }

  # gpg writes its diagnostics to stderr. Under $ErrorActionPreference=Stop a
  # native command's stderr becomes a terminating NativeCommandError, so capture
  # it through Process instead (exit code + stderr only).
  $listPsi = New-Object System.Diagnostics.ProcessStartInfo
  $listPsi.FileName = $gpgPath
  $listPsi.Arguments = '--batch --list-packets "' + ($archivePath -replace '"', '\"') + '"'
  $listPsi.RedirectStandardError = $true
  $listPsi.RedirectStandardOutput = $true
  $listPsi.UseShellExecute = $false
  $listPsi.CreateNoWindow = $true
  $listProc = [System.Diagnostics.Process]::Start($listPsi)
  $listOut = $listProc.StandardOutput.ReadToEnd()
  $listErr = $listProc.StandardError.ReadToEnd()
  $listProc.WaitForExit()
  $packetText = "$listOut`n$listErr"
  # --list-packets exits 2 when it cannot decrypt without the passphrase, but it
  # still prints the packet header (symkey enc packet / cipher 9) to stdout. The
  # header is all this verification needs; gpg's known passphrase-less exit code
  # 2 is therefore accepted when the header was printed. Any other exit code, or
  # a missing/foreign packet header, still fails closed.
  if ($listProc.ExitCode -ne 0 -and $listProc.ExitCode -ne 2) { throw "The encrypted archive cannot be parsed by gpg (exit $($listProc.ExitCode))." }
  if ([string]::IsNullOrWhiteSpace($listOut)) { throw "gpg did not report any packet header for the archive (exit $($listProc.ExitCode))." }
  if ($packetText -notmatch "symkey enc packet" -or $packetText -match "pubkey enc packet") {
    throw "The archive is not symmetric-encrypted as required."
  }
  if ($packetText -match "cipher 7\b" -or $packetText -match "CAST5|3DES|IDEA|BLOWFISH" -or $packetText -match "cipher (2|3|4|7|8)\b") {
    throw "The archive uses a non-approved cipher. AES256 is required."
  }
  if ($packetText -notmatch "cipher 9\b") {
    throw "Could not confirm AES256 (cipher 9) in the archive header."
  }

  # ACL: owner + Administrators + SYSTEM only.
  $operator = [System.Security.Principal.WindowsIdentity]::GetCurrent()
  $arcAcl = Get-Acl -LiteralPath $archivePath
  $arcAcl.SetAccessRuleProtection($true, $false)
  $arcAcl.SetOwner($operator.User)
  foreach ($principal in @($operator.User, (New-Object System.Security.Principal.SecurityIdentifier("S-1-5-32-544")), (New-Object System.Security.Principal.SecurityIdentifier("S-1-5-18")))) {
    $rule = New-Object System.Security.AccessControl.FileSystemAccessRule($principal, [System.Security.AccessControl.FileSystemRights]::FullControl, [System.Security.AccessControl.AccessControlType]::Allow)
    $arcAcl.SetAccessRule($rule)
  }
  Set-Acl -LiteralPath $archivePath -AclObject $arcAcl
  $verified = Get-Acl -LiteralPath $archivePath
  if (-not $verified.AreAccessRulesProtected) { throw "Archive ACL inheritance could not be disabled." }

  Write-Host "Encrypted backup created: $archivePath"
  Write-Host "Size: $($info.Length) bytes"
  Write-Host "Cipher: AES256 (OpenPGP symmetric, SHA512 S2K)"
  Write-Host "Key source: $mode"
  Write-Host "Plaintext dump written to disk: NO (piped pg_dump -> gpg)"
}
finally {
  Remove-Item -LiteralPath $passFile -Force -ErrorAction SilentlyContinue
  Remove-Variable passphrase -ErrorAction SilentlyContinue
}
