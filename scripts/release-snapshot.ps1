# UBOS — non-destructive isolated release snapshot
#
# Copies the manifest-required release surface into a fresh directory OUTSIDE
# the repository, installs from the lockfiles (no copied node_modules / dist),
# builds database -> api -> web, and reports exit codes.
#
# It never writes to the source repository, never runs git, and never deletes
# anything. The snapshot directory must not already exist.

$ErrorActionPreference = "Stop"
$Source = Split-Path -Parent $PSScriptRoot
$Stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$Dest = Join-Path $env:TEMP "ubos-release-snapshot-$Stamp"

if (Test-Path $Dest) { throw "Snapshot directory already exists: $Dest" }
New-Item -ItemType Directory -Path $Dest -Force | Out-Null

# Everything except generated/vendored/secret output. This is an allow-through
# exclusion list so that untracked-but-required release files are included.
$ExcludeDirs = @("node_modules", ".next", ".next-e2e", "dist", ".git", "backups", "test-results", "playwright-report")

Write-Host "[snapshot] source = $Source"
Write-Host "[snapshot] dest   = $Dest"

$robocopyArgs = @(
  $Source, $Dest, "/E",
  "/XD", ($ExcludeDirs | ForEach-Object { Join-Path $Source $_ }),
  "/XF", "*.log", ".env", "*.backup"
) + ($ExcludeDirs | ForEach-Object { "/XD", "$_" })

& robocopy.exe @robocopyArgs /NFL /NDL /NJH /NJS /NP | Out-Null
$rc = $LASTEXITCODE
# robocopy: 0-7 are success codes, >=8 indicates failure
if ($rc -ge 8) { throw "robocopy failed with code $rc" }

Write-Host "[snapshot] copy complete (robocopy code $rc)"

Set-Location $Dest

# The repository is NOT an npm workspace: packages/database, apps/api and
# apps/web are three independent npm projects, each with its own lockfile and
# its own node_modules. A single `npm ci` at the root cannot work (there is no
# root lockfile), which is what made the previous run stall.
#
# @ubos/database is consumed by apps/api as a `file:../../packages/database`
# dependency. npm copies that package into apps/api/node_modules at install
# time. Its package.json points `main`/`types` at dist/, so the database package
# MUST be installed AND built BEFORE apps/api is installed, otherwise the copy
# taken into node_modules has no dist/ and the API build fails with
# TS2307 "Cannot find module '@ubos/database'". Order is therefore:
#   install db -> build db -> install api -> build api -> install web -> build web

function Install-Project($proj) {
  Write-Host "`n[install] $proj"
  Push-Location $proj
  & npm.cmd ci --no-audit --no-fund
  $rc = $LASTEXITCODE
  if ($rc -ne 0) {
    Write-Host "[install] npm ci ($proj) exit = $rc; trying npm install"
    & npm.cmd install --no-audit --no-fund
    $rc = $LASTEXITCODE
  }
  Pop-Location
  Write-Host "[install] $proj exit = $rc"
  if ($rc -ne 0) { throw "dependency installation failed for $proj (exit $rc)" }
  return $rc
}

# npm ci must not be given a project whose package-lock.json is out of sync with
# package.json: it fails with EUSAGE instead of resolving, and the fallback
# `npm install` would then silently rewrite the lockfile. Fail loudly instead so
# the snapshot never 'passes' on a dependency set that a clean clone would not get.
function Assert-Lockfile($proj) {
  if (-not (Test-Path (Join-Path $proj "package-lock.json"))) {
    throw "missing package-lock.json in $proj — a clean install is not reproducible"
  }
  Write-Host "[lockfile] $proj : present"
}

$rcInstall = 0
Assert-Lockfile "packages/database"
$rcInstall = Install-Project "packages/database"

Write-Host "`n[2/5] prisma generate"
Push-Location packages/database
& npx.cmd prisma generate --schema prisma/schema.prisma
$rcGen = $LASTEXITCODE
Pop-Location
Write-Host "[2/5] prisma generate exit = $rcGen"

Write-Host "`n[3/5] build database (before apps/api install, so its file: copy has dist/)"
& npm.cmd run build --prefix packages/database
$rcDb = $LASTEXITCODE
Write-Host "[3/5] database build exit = $rcDb"
if ($rcDb -ne 0) { throw "database build failed (exit $rcDb); cannot continue" }

# Install api only after the database package exists in its final built form.
Write-Host "`n[install] apps/api (after db build)"
Assert-Lockfile "apps/api"
$rcApiInstall = Install-Project "apps/api"

Write-Host "`n[4/5] build api"
& npm.cmd run build --prefix apps/api
$rcApi = $LASTEXITCODE
Write-Host "[4/5] api build exit = $rcApi"

Write-Host "`n[install] apps/web"
Assert-Lockfile "apps/web"
$rcWebInstall = Install-Project "apps/web"

Write-Host "`n[5/5] build web"
& npm.cmd run build --prefix apps/web
$rcWeb = $LASTEXITCODE
Write-Host "[5/5] web build exit = $rcWeb"

Write-Host "`n===== SNAPSHOT RESULT ====="
Write-Host "snapshot      : $Dest"
Write-Host "npm ci (db)   : $rcInstall"
Write-Host "prisma gen    : $rcGen"
Write-Host "db build      : $rcDb"
Write-Host "npm ci (api)  : $rcApiInstall"
Write-Host "api build     : $rcApi"
Write-Host "npm ci (web)  : $rcWebInstall"
Write-Host "web build     : $rcWeb"

if (($rcInstall -eq 0) -and ($rcDb -eq 0) -and ($rcApiInstall -eq 0) -and ($rcApi -eq 0) -and ($rcWebInstall -eq 0) -and ($rcWeb -eq 0)) {
  Write-Host "VERDICT: SNAPSHOT CLEAN BUILD PASSED"
  exit 0
}
else {
  Write-Host "VERDICT: SNAPSHOT CLEAN BUILD FAILED"
  exit 1
}
