# PowerShell 5.1 backup script for the local UBOS development database.
param()

$ErrorActionPreference = "Stop"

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

$databaseName = [Uri]::UnescapeDataString($databaseUri.AbsolutePath.TrimStart("/"))
if ($databaseName -ne "ubos_development") {
    throw "Refusing to back up a database other than ubos_development."
}

$userInfo = $databaseUri.UserInfo -split ":", 2
if ($userInfo.Length -gt 0 -and $userInfo[0]) {
    $env:PGUSER = [Uri]::UnescapeDataString($userInfo[0])
}
if ($userInfo.Length -gt 1) {
    $env:PGPASSWORD = [Uri]::UnescapeDataString($userInfo[1])
}
if ([string]::IsNullOrWhiteSpace($env:PGUSER)) {
    throw "DATABASE_URL must provide a PostgreSQL username."
}
$port = if ($databaseUri.Port -gt 0) { $databaseUri.Port } else { 5432 }

$pgBin = "C:\Program Files\PostgreSQL\18\bin"
$pgDumpCommand = Get-Command pg_dump.exe -ErrorAction SilentlyContinue
$pgRestoreCommand = Get-Command pg_restore.exe -ErrorAction SilentlyContinue
$pgDumpPath = if ($pgDumpCommand) { $pgDumpCommand.Source } else { Join-Path $pgBin "pg_dump.exe" }
$pgRestorePath = if ($pgRestoreCommand) { $pgRestoreCommand.Source } else { Join-Path $pgBin "pg_restore.exe" }
if (-not (Test-Path -LiteralPath $pgDumpPath -PathType Leaf)) {
    throw "pg_dump.exe was not found."
}
if (-not (Test-Path -LiteralPath $pgRestorePath -PathType Leaf)) {
    throw "pg_restore.exe was not found."
}

$repositoryRoot = Split-Path -Parent $PSScriptRoot
$backupDirectory = Join-Path $repositoryRoot "backups"
if (-not (Test-Path -LiteralPath $backupDirectory -PathType Container)) {
    New-Item -ItemType Directory -Path $backupDirectory | Out-Null
}
$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$archiveName = "backup_ubos_development_{0}_{1}.backup" -f $timestamp, [Guid]::NewGuid().ToString("N")
$archivePath = Join-Path $backupDirectory $archiveName
if (Test-Path -LiteralPath $archivePath) {
    throw "Refusing to overwrite an existing backup archive."
}

# Create exclusively so a pre-existing path can never be overwritten.
$archiveHandle = [System.IO.File]::Open(
    $archivePath,
    [System.IO.FileMode]::CreateNew,
    [System.IO.FileAccess]::Write,
    [System.IO.FileShare]::None
)
$archiveHandle.Dispose()

$operator = [System.Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $operator.User) {
    throw "Could not resolve the current operator SID."
}
$archiveAcl = Get-Acl -LiteralPath $archivePath
$archiveAcl.SetAccessRuleProtection($true, $false)
$archiveAcl.SetOwner($operator.User)
$principals = @(
    $operator.User,
    (New-Object System.Security.Principal.SecurityIdentifier("S-1-5-32-544")),
    (New-Object System.Security.Principal.SecurityIdentifier("S-1-5-18"))
)
foreach ($principal in $principals) {
    $rule = New-Object System.Security.AccessControl.FileSystemAccessRule(
        $principal,
        [System.Security.AccessControl.FileSystemRights]::FullControl,
        [System.Security.AccessControl.AccessControlType]::Allow
    )
    $archiveAcl.SetAccessRule($rule)
}
Set-Acl -LiteralPath $archivePath -AclObject $archiveAcl

$dumpArgs = @(
    "-Fc",
    "-f", $archivePath,
    "--host", "127.0.0.1",
    "--port", "$port",
    "--username", $env:PGUSER,
    "--dbname", $databaseName
)
& $pgDumpPath @dumpArgs
if ($LASTEXITCODE -ne 0) {
    throw "pg_dump failed with exit code $LASTEXITCODE. The partial archive was preserved."
}

$archiveInfo = Get-Item -LiteralPath $archivePath
if ($archiveInfo.Length -le 0) {
    throw "pg_dump produced an empty archive."
}
$archiveList = & $pgRestorePath "-l" $archivePath
if ($LASTEXITCODE -ne 0 -or -not $archiveList) {
    throw "pg_restore could not read the generated archive."
}

$verifiedAcl = Get-Acl -LiteralPath $archivePath
if (-not $verifiedAcl.AreAccessRulesProtected -or @($verifiedAcl.Access).Count -ne 3) {
    throw "The backup archive ACL does not match the required three-principal policy."
}

Write-Host "Backup archive created and verified: $archivePath"
Write-Host "Archive size: $($archiveInfo.Length) bytes"
