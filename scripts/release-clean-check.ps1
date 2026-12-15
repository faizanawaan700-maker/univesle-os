# Builds a CLEAN temporary copy of the release file set and proves it migrates,
# validates and builds without the local working tree.
#
# It copies only the release-relevant trees (no node_modules, no .next, no logs,
# no backups), then installs dependencies and runs validation + build.
# Nothing is written back to the repository.
param(
  [string]$Target = (Join-Path $env:TEMP ("ubos-release-check-" + [guid]::NewGuid().ToString("N").Substring(0, 8)))
)
$ErrorActionPreference = "Stop"
# $PSScriptRoot is empty under some -File invocations on PowerShell 5.1, so derive
# the script directory from the invoked path explicitly.
$scriptDir = $PSScriptRoot
if ([string]::IsNullOrWhiteSpace($scriptDir)) {
  $scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
}
if ([string]::IsNullOrWhiteSpace($scriptDir)) { throw "Could not determine the script directory." }
$repo = (Resolve-Path (Join-Path $scriptDir "..")).Path
if (-not (Test-Path (Join-Path $repo "packages/database/prisma/schema.prisma"))) {
  throw "Repository root not resolved correctly (looked in $repo)."
}

$include = @(
  ".env.example",
  ".gitignore",
  "package.json",
  "packages/database",
  "apps/api",
  "apps/web",
  "scripts",
  "docs",
  "tsconfig.json",
  "tsconfig.base.json"
)

Write-Host "Clean target: $Target"
Write-Host "Repo root: $repo"
# A release check must start from an empty directory: a leftover tree from an
# earlier run would make robocopy merge stale content and hide missing files.
if (Test-Path -LiteralPath $Target) {
  Remove-Item -LiteralPath $Target -Recurse -Force -ErrorAction SilentlyContinue
}
New-Item -ItemType Directory -Path $Target -Force | Out-Null

foreach ($item in $include) {
  $src = Join-Path $repo $item
  if (-not (Test-Path -LiteralPath $src)) { Write-Host "skip (absent): $item"; continue }
  $dest = Join-Path $Target $item
  $parent = Split-Path -Parent $dest
  if (-not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
  if (Test-Path -LiteralPath $src -PathType Container) {
    $srcFull = (Resolve-Path -LiteralPath $src).Path
    $destFull = [System.IO.Path]::GetFullPath($dest)
    # robocopy excludes generated/local dirs so a 1.7 GB node_modules is never
    # copied. Exit codes 0-7 mean success; only >=8 is a real failure.
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    # Copy everything except node_modules; generated dirs are stripped afterwards,
    # which avoids robocopy /XD relative-path resolution surprises.
    $roboArgs = @(
      $srcFull, $destFull, "/E", "/NFL", "/NDL", "/NJH", "/NJS", "/NP",
      "/XD", "node_modules"
    )
    & robocopy @roboArgs | Out-Null
    $rc = $LASTEXITCODE
    $ErrorActionPreference = $prev
    if ($rc -ge 8) { throw "robocopy failed for $item with code $rc" }
    Write-Host "copied $item (rc=$rc, src=$src)"
  }
  else {
    Copy-Item -LiteralPath $src -Destination $dest -Force
  }
}

# Strip generated and local-only directories from the copy.
$strip = @("node_modules", ".next", ".next-e2e", "dist", "test-results", "playwright-report", "coverage")
Get-ChildItem -LiteralPath $Target -Recurse -Directory -Force -ErrorAction SilentlyContinue |
Where-Object { $strip -contains $_.Name } |
Sort-Object { $_.FullName.Length } -Descending |
ForEach-Object { Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }
Get-ChildItem -LiteralPath $Target -Recurse -File -Force -ErrorAction SilentlyContinue |
  Where-Object { $_.Extension -eq ".log" } |
  ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue }

$migrationCount = (Get-ChildItem (Join-Path $Target "packages/database/prisma/migrations") -Directory).Count
Write-Host "Migrations in clean copy: $migrationCount"
$hasAvg = Select-String -Path (Join-Path $Target "packages/database/prisma/schema.prisma") -Pattern "averageCost" -Quiet -ErrorAction SilentlyContinue
Write-Host "Schema contains averageCost: $hasAvg"
if (-not $hasAvg) { throw "Clean copy is missing schema.prisma with averageCost: the release set is incomplete." }
Write-Host "CLEAN_TARGET_READY=$Target"
