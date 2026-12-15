# Non-destructive release snapshot + clean-install verifier (v3).
#
# Copies the intended release file set into a scratch directory OUTSIDE the
# source tree (no node_modules, dist, .next, backups, logs, scratch scripts),
# then performs ONE clean, dependency-ordered build:
#
#   1. install  packages/database  (npm ci)
#   2. generate Prisma client      (npm run generate)
#   3. build    packages/database  (tsc)
#   4. install  apps/api           (npm ci)
#   5. build    apps/api           (nest build)
#   6. install  apps/web           (npm ci)
#   7. build    apps/web           (next build)
#
# Root package.json declares NO npm workspaces and each package carries its own
# package-lock.json, so `npm ci` runs ONCE PER PACKAGE from that package's own
# directory. The original B-2 stall was caused by running `npm ci` from a
# directory nested inside another npm package tree; Push-Location to the exact
# package directory is therefore mandatory.
#
# Sources are enumerated explicitly (whole directories + named root files)
# rather than robocopy-mirroring the repository, so unrelated user files,
# scratch artifacts and secrets never enter the snapshot. Nothing is written
# to the source tree; everything happens under $Dst.
param(
  [string]$Src = "C:\Users\admin\OneDrive\Desktop\Univesle OS",
  [string]$Dst = "$env:TEMP\ubos-release-snapshot-verified"
)

$ErrorActionPreference = "Stop"
$results = New-Object System.Collections.Specialized.OrderedDictionary

function Record([string]$Name, [int]$Code, [double]$Seconds) {
  $results[$Name] = [pscustomobject]@{ ExitCode = $Code; Seconds = [math]::Round($Seconds, 1) }
  Write-Output "--- $Name exit=$Code ($([math]::Round($Seconds,1))s)"
}

function Fail([string]$Name, [int]$Code) {
  Write-Output "SNAPSHOT_FAILED step=$Name exit=$Code dst=$Dst"
  exit 1
}

# ------------------------------------------------------------ snapshot copy
if (Test-Path $Dst) { Remove-Item $Dst -Recurse -Force }
New-Item -ItemType Directory -Path $Dst | Out-Null

$dirs = @("packages\database", "apps\api", "apps\web", "e2e", "scripts",
  "docs", ".github", "monitoring")
$dirExcludes = @("node_modules", "dist", ".next", ".next-cache", ".turbo",
  "coverage", "test-results", "playwright-report", "backups", ".venv")

foreach ($d in $dirs) {
  $from = Join-Path $Src $d
  if (-not (Test-Path $from)) { Write-Output "!!! missing source dir $d"; continue }
  $to = Join-Path $Dst $d
  New-Item -ItemType Directory -Path $to -Force | Out-Null
  $xd = @(); foreach ($e in $dirExcludes) { $xd += , (Join-Path $from $e) }
  $null = & robocopy $from $to /E /NFL /NDL /NJH /NJS /NP /XD @xd
  if ($LASTEXITCODE -ge 8) { throw "robocopy failed copying $d : $LASTEXITCODE" }
}
$global:LASTEXITCODE = 0

$rootFiles = @("package.json", "package-lock.json", "tsconfig.base.json",
  ".env.example", ".gitignore", "docker-compose.yml", "Dockerfile.api",
  "Dockerfile.web", "README.md", "opencode.json")
foreach ($f in $rootFiles) {
  $from = Join-Path $Src $f
  if (Test-Path $from) { Copy-Item $from (Join-Path $Dst $f) -Force }
  else { Write-Output "!!! missing root file $f" }
}

# Never carry secrets or logs into the snapshot.
Get-ChildItem -Path $Dst -Recurse -Force -EA SilentlyContinue -Include ".env",
".env.local", ".env.production", ".env.development", "*.log" |
Remove-Item -Force -EA SilentlyContinue

$npm = (Get-Command npm.cmd -EA Stop).Source

# ----------------------------------------------------- required lockfiles
Write-Output "=== lockfile check ==="
$lockOk = $true
foreach ($p in @("packages\database", "apps\api", "apps\web")) {
  $lf = Join-Path $Dst (Join-Path $p "package-lock.json")
  $ok = Test-Path $lf
  if (-not $ok) { $lockOk = $false }
  "{0,-22} package-lock.json={1}" -f $p, $ok
}
if (-not $lockOk) { Fail "lockfile_check" 1 }
Record "lockfile_check" 0 0

# ------------------------------------------------------------- 1. database
Push-Location (Join-Path $Dst "packages\database")
try {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  Write-Output "=== install_database ==="
  & $npm ci --no-audit --no-fund 2>&1 | Select-Object -Last 8 | ForEach-Object { Write-Output $_ }
  Record "install_database" $LASTEXITCODE $sw.Elapsed.TotalSeconds
  if ($LASTEXITCODE -ne 0) { Fail "install_database" $LASTEXITCODE }

  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  Write-Output "=== generate_prisma ==="
  & $npm run generate 2>&1 | Select-Object -Last 10 | ForEach-Object { Write-Output $_ }
  Record "generate_prisma" $LASTEXITCODE $sw.Elapsed.TotalSeconds
  if ($LASTEXITCODE -ne 0) { Fail "generate_prisma" $LASTEXITCODE }

  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  Write-Output "=== build_database ==="
  & $npm run build 2>&1 | Select-Object -Last 10 | ForEach-Object { Write-Output $_ }
  Record "build_database" $LASTEXITCODE $sw.Elapsed.TotalSeconds
  if ($LASTEXITCODE -ne 0) { Fail "build_database" $LASTEXITCODE }
}
finally { Pop-Location }

# ------------------------------------------------------------------ 2. api
Push-Location (Join-Path $Dst "apps\api")
try {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  Write-Output "=== install_api ==="
  & $npm ci --no-audit --no-fund 2>&1 | Select-Object -Last 8 | ForEach-Object { Write-Output $_ }
  Record "install_api" $LASTEXITCODE $sw.Elapsed.TotalSeconds
  if ($LASTEXITCODE -ne 0) { Fail "install_api" $LASTEXITCODE }

  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  Write-Output "=== build_api ==="
  & $npm run build 2>&1 | Select-Object -Last 15 | ForEach-Object { Write-Output $_ }
  Record "build_api" $LASTEXITCODE $sw.Elapsed.TotalSeconds
  if ($LASTEXITCODE -ne 0) { Fail "build_api" $LASTEXITCODE }
}
finally { Pop-Location }

# ------------------------------------------------------------------ 3. web
Push-Location (Join-Path $Dst "apps\web")
try {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  Write-Output "=== install_web ==="
  & $npm ci --no-audit --no-fund 2>&1 | Select-Object -Last 8 | ForEach-Object { Write-Output $_ }
  Record "install_web" $LASTEXITCODE $sw.Elapsed.TotalSeconds
  if ($LASTEXITCODE -ne 0) { Fail "install_web" $LASTEXITCODE }

  # next build needs a well-formed public API URL (build-time only).
  $env:NEXT_PUBLIC_API_URL = "https://api.invalid.example"
  $env:NEXT_TELEMETRY_DISABLED = "1"
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  Write-Output "=== build_web ==="
  & $npm run build 2>&1 | Select-Object -Last 25 | ForEach-Object { Write-Output $_ }
  Record "build_web" $LASTEXITCODE $sw.Elapsed.TotalSeconds
  if ($LASTEXITCODE -ne 0) { Fail "build_web" $LASTEXITCODE }
}
finally { Pop-Location }

# ------------------------------------------------------- artifact evidence
Write-Output ""
Write-Output "=== build artifacts ==="
$artifacts = @(
  @{ Name = "database_dist"; Path = "packages\database\dist\index.js" },
  @{ Name = "prisma_client"; Path = "packages\database\src\generated\client\client.ts" },
  @{ Name = "api_dist_main"; Path = "apps\api\dist\main.js" },
  @{ Name = "web_next_build"; Path = "apps\web\.next\BUILD_ID" }
)
$artifactOk = $true
foreach ($a in $artifacts) {
  $p = Join-Path $Dst $a.Path
  $ok = Test-Path $p
  if (-not $ok) { $artifactOk = $false }
  "{0,-24} exists={1}" -f $a.Name, $ok
}

Write-Output ""
Write-Output "===== SNAPSHOT SUMMARY ====="
foreach ($k in $results.Keys) { "{0,-18} exit={1,-3} {2}s" -f $k, $results[$k].ExitCode, $results[$k].Seconds }
if (-not $artifactOk) { Fail "artifact_check" 1 }
Write-Output "SNAPSHOT_OK $Dst"
exit 0
