# Ordered release build (source of truth for the dependency order).
#
#   1. npm ci            packages/database
#   2. prisma generate   packages/database
#   3. npm run build     packages/database
#   4. npm ci            apps/api
#   5. npm run build     apps/api
#   6. npm ci            apps/web
#   7. npm run build     apps/web
#
# Invoked from the release snapshot script and from CI. Every step is fatal:
# a non-zero exit stops the run. `prisma generate` is run explicitly so the
# generated client cannot be stale when the database package is compiled.
param(
  [string]$Root = (Get-Location).Path
)
$ErrorActionPreference = "Stop"
$npm = (Get-Command npm.cmd -EA Stop).Source

function Run([string]$Label, [string]$Dir, [string]$Exe, [string[]]$Args) {
  Write-Output "=== $Label ==="
  Push-Location -LiteralPath $Dir
  try {
    & $Exe @Args 2>&1 | ForEach-Object { Write-Output $_ }
    $code = $LASTEXITCODE; if ($null -eq $code) { $code = 0 }
  }
  finally { Pop-Location }
  if ($code -ne 0) {
    Write-Output "!!! $Label FAILED (exit $code)"
    throw "$Label failed with exit code $code"
  }
  Write-Output "--- $Label exit=0"
}

$db = Join-Path $Root "packages\database"
$api = Join-Path $Root "apps\api"
$web = Join-Path $Root "apps\web"

foreach ($p in @($db, $api, $web)) {
  if (-not (Test-Path (Join-Path $p "package-lock.json"))) { throw "missing package-lock.json in $p" }
}

Run "1-install_database" $db  $npm @("ci", "--no-audit", "--no-fund")
Run "2-prisma_generate"  $db  $npm @("run", "generate")
Run "3-build_database"   $db  $npm @("run", "build")
# The database build must be complete before the API installs: @ubos/database is
# a file: dependency copied into apps/api/node_modules at install time.
Run "4-install_api"      $api $npm @("ci", "--no-audit", "--no-fund")
Run "5-build_api"        $api $npm @("run", "build")
Run "6-install_web"      $web $npm @("ci", "--no-audit", "--no-fund")
# NEXT_PUBLIC_API_URL is inlined into the Next.js bundle at build time, so the
# web build needs a well-formed URL even when it will be rebuilt at deploy.
if (-not $env:NEXT_PUBLIC_API_URL) { $env:NEXT_PUBLIC_API_URL = "https://api.invalid.example" }
if (-not $env:NEXT_TELEMETRY_DISABLED) { $env:NEXT_TELEMETRY_DISABLED = "1" }
Run "7-build_web"        $web $npm @("run", "build")

Write-Output "RELEASE_BUILD_OK $Root"
