# PowerShell 5.1 compatible PostgreSQL restore verification script
# Requires explicit archive path parameter

param(
    [Parameter(Mandatory=$true)]
    [string]$ArchivePath
)

$ErrorActionPreference = "Stop"
$ForbiddenTargetNames = @(
    "postgres",
    "template0",
    "template1",
    "ubos_development",
    "ubos_production",
    "production",
    "prod",
    "staging",
    "ubos_staging"
)

# Never print credentials
if (-not (Test-Path $ArchivePath -PathType Leaf)) {
    Write-Error "Archive not found: $ArchivePath"
    exit 1
}

$databaseUrl = $env:DATABASE_URL
$databaseUri = $null
if ([string]::IsNullOrWhiteSpace($databaseUrl) -or
    -not [Uri]::TryCreate($databaseUrl, [UriKind]::Absolute, [ref]$databaseUri)) {
    Write-Error "A valid local DATABASE_URL is required. The value is not displayed."
    exit 1
}
if ($databaseUri.Scheme -notin @("postgres", "postgresql") -or
    $databaseUri.Host.ToLowerInvariant() -notin @("localhost", "127.0.0.1", "::1")) {
    Write-Error "Refusing to connect to a non-local database host."
    exit 1
}
$sourceDatabaseName = [Uri]::UnescapeDataString($databaseUri.AbsolutePath.TrimStart("/"))
if ($sourceDatabaseName -ne "ubos_development") {
    Write-Error "Refusing to restore from a source other than ubos_development."
    exit 1
}
$userInfo = $databaseUri.UserInfo -split ":", 2
if ($userInfo.Length -gt 0 -and $userInfo[0]) {
    $env:PGUSER = [Uri]::UnescapeDataString($userInfo[0])
}
if ($userInfo.Length -gt 1) {
    $env:PGPASSWORD = [Uri]::UnescapeDataString($userInfo[1])
}
if ([string]::IsNullOrWhiteSpace($env:PGUSER)) {
    Write-Error "DATABASE_URL must provide a PostgreSQL username."
    exit 1
}
$port = if ($databaseUri.Port -gt 0) { $databaseUri.Port } else { 5432 }
$localConnectionArgs = @(
    "--host", "127.0.0.1",
    "--port", "$port",
    "--username", $env:PGUSER
)

$pgRestorePath = "C:\Program Files\PostgreSQL\18\bin\pg_restore.exe"
$pgAdminPath = "C:\Program Files\PostgreSQL\18\bin\psql.exe"
if (-not (Test-Path $pgRestorePath)) {
    Write-Error "pg_restore.exe not found at $pgRestorePath"
    exit 1
}
if (-not (Test-Path $pgAdminPath)) {
    Write-Error "psql.exe not found at $pgAdminPath"
    exit 1
}

# Generate a cryptographically random, collision-resistant verification name.
$bytes = New-Object byte[] 16
$random = [System.Security.Cryptography.RandomNumberGenerator]::Create()
try {
    $random.GetBytes($bytes)
} finally {
    $random.Dispose()
}
$randomPart = [BitConverter]::ToString($bytes).Replace("-", "").ToLowerInvariant()
$tempDbName = "ubos_verify_{0}_{1}" -f (Get-Date -Format "yyyyMMdd_HHmmss"), $randomPart

# Refuse all known business/system databases, including the source database.
if ($ForbiddenTargetNames -contains $tempDbName.ToLowerInvariant() -or
    $tempDbName -eq $sourceDatabaseName) {
    Write-Error "Refusing to use a protected database as the restore target."
    exit 1
}

# Never restore over an existing database; create fresh temp db
$checkQuery = "SELECT 1 FROM pg_database WHERE datname = '$tempDbName';"
$result = & "$pgAdminPath" @localConnectionArgs -d postgres -t -A -v ON_ERROR_STOP=1 -c "$checkQuery" 2>&1
if ($LASTEXITCODE -ne 0) {
    Write-Error "Could not verify that the temporary database name is unused."
    exit 1
}
if (($result | Out-String).Trim() -eq "1") {
    Write-Error "Temporary database $tempDbName already exists."
    exit 1
}

# Create the temporary database
$createQuery = "CREATE DATABASE `"$tempDbName`";"
& "$pgAdminPath" @localConnectionArgs -d postgres -v ON_ERROR_STOP=1 -c "$createQuery" 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) {
    Write-Error "Failed to create temporary database $tempDbName"
    exit 1
}

# Restore using pg_restore --exit-on-error
$restoreArgs = @(
    "--exit-on-error",
    "--no-owner",
    "--no-privileges",
    "--host", "127.0.0.1",
    "--port", "$port",
    "--username", $env:PGUSER,
    "-d", $tempDbName,
    (Resolve-Path -LiteralPath $ArchivePath).Path
)

try {
    $restoreResult = & $pgRestorePath $restoreArgs
    $restoreExitCode = $LASTEXITCODE
} catch {
    Write-Error "Failed to execute pg_restore."
    exit 1
}

if ($restoreExitCode -ne 0) {
    Write-Error "pg_restore --exit-on-error failed with exit code $restoreExitCode"
    # Do NOT drop the temporary database; leave it intact for explicit later cleanup.
    exit 1
}

# Verify restored schema objects - list public tables
try {
    $schemaQuery = "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public';"
    $tableCount = (& "$pgAdminPath" @localConnectionArgs -d "$tempDbName" -t -A -v ON_ERROR_STOP=1 -c "$schemaQuery" 2>&1 | Out-String).Trim()
    if ($LASTEXITCODE -ne 0) {
        throw "Could not verify restored schema."
    }
    if ($tableCount -notmatch '^\d+$' -or [int]$tableCount -le 0) {
        throw "Restored schema is empty or unreadable (value: '$tableCount')."
    }
    Write-Host "Verified restored schema: $tableCount public tables found."
} catch {
    Write-Error "Schema verification failed for ${tempDbName}: $_"
    exit 1
}

# Verify meaningful restored data/row counts
try {
    $rowQuery = "SELECT SUM(n_live_tup) FROM pg_stat_user_tables;"
    $rowCount = (& "$pgAdminPath" @localConnectionArgs -d "$tempDbName" -t -A -v ON_ERROR_STOP=1 -c "$rowQuery" 2>&1 | Out-String).Trim()
    if ($LASTEXITCODE -ne 0) {
        throw "Could not verify restored data."
    }
    if ($rowCount -notmatch '^\d+$' -or [long]$rowCount -le 0) {
        throw "Restored data is empty or unreadable (value: '$rowCount')."
    }
    Write-Host "Verified restored data: $rowCount estimated rows found."
} catch {
    Write-Error "Data verification failed for ${tempDbName}: $_"
    exit 1
}

# Verify restored migration history matches a successfully migrated schema.
try {
    $migrationQuery = "SELECT COUNT(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;"
    $migrationCount = (& "$pgAdminPath" @localConnectionArgs -d "$tempDbName" -t -A -v ON_ERROR_STOP=1 -c "$migrationQuery" 2>&1 | Out-String).Trim()
    if ($LASTEXITCODE -ne 0) {
        throw "Could not verify restored migration history."
    }
    if ($migrationCount -notmatch '^\d+$' -or [int]$migrationCount -le 0) {
        throw "Restored migration history is empty (value: '$migrationCount')."
    }
    Write-Host "Verified restored migration history: $migrationCount applied migrations."
} catch {
    Write-Error "Migration verification failed for ${tempDbName}: $_"
    exit 1
}

# Report the generated temporary database name for explicit later cleanup
# Do NOT automatically DROP the temporary database
Write-Host "Verification database name: $tempDbName"
Write-Host "Backup verification completed successfully."
exit 0
