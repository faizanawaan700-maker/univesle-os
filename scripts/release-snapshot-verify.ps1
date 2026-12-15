# Non-destructive release snapshot builder + clean-install verifier (v2).
# Copies the release file set into $Dst with NO node_modules, NO dist, NO .next,
# NO backups and NO scratch artifacts, then installs from the per-package
# lockfiles and builds the three packages. Never touches the source tree.
#
# Root package.json declares NO npm workspaces, and each package carries its own
# package-lock.json. `npm ci` is therefore run ONCE PER PACKAGE. The previous
# B-2 stall was caused by invoking `npm ci` from a directory nested inside
# another npm package tree.
param(
  [string]$Src = "C:\Users\admin\OneDrive\Desktop\Univesle OS",
  [string]$Dst = "$env:TEMP\ubos-release-snapshot-verified"
)

$ErrorActionPreference = "Stop"
$results = [ordered]@{}

function Step([string]$Name, [scriptblock]$Body) {
  Write-Output "=== $Name ==="
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  & $Body
  $code = $LASTEXITCODE; if ($null -eq $code) { $code = 0 }
  $sw.Stop()
  $results[$Name] = [pscustomobject]@{ ExitCode = $code; Seconds = [math]::Round($sw.Elapsed.TotalSeconds,1) }
  Write-Output "--- $Name exit=$code ($([math]::Round($sw.Elapsed.TotalSeconds,1))s)"
}

# ---------------------------------------------------------------- snapshot
if (Test-Path $Dst) { Remove-Item $Dst -Recurse -Force }
New-Item -ItemType Directory -Path $Dst | Out-Null

$exclude = @("node_modules", "dist", ".next", ".next-cache", ".git", "backups",
  "test-results", "playwright-report", ".turbo", "coverage", ".venv",
  ".gsd-staging", "OS", "gsd-migration-journal", ".ai-stats")

$roboArgs = @($Src, $Dst, "/E", "/NFL", "/NDL", "/NJH", "/NJS", "/NP", "/XD")
foreach ($e in $exclude) { $roboArgs += "__ROOT__\$e" }
foreach ($e in $exclude) { $roboArgs += $e }
& robocopy @roboArgs | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy failed: $LASTEXITCODE" }
$global:LASTEXITCODE = 0

Get-ChildItem -Path $Dst -Filter ".env*" -Recurse -Force -EA SilentlyContinue |
  Where-Object { $_.Name -notlike ".env.example*" } | Remove-Item -Force

$scratch = @("cookies.txt","report.txt","test.txt","check-api.js","check-port.js",
  "check-port3000.js","test-api.js","test-health.js","test-health2.js",
  "test-request.js","test-request4000.js","test-server.js","verify-api.js",
  "verify-api2.js","verify-db.js","verify-db.py","verify-web.js",
  "run-auth-tests.bat","run-auth.bat","run-playwright-auth.js",
  "run-playwright-tests.js","ubos-approved-auth-qa.mjs","fix_accessibility.py",
  "node clean.js","=","phase2-readonly-diagnostics.ps1","set_vars.bat",
  "build-web.bat","start-api.bat","start-api4001.bat","start-web.bat")
foreach ($f in $scratch) { Remove-Item (Join-Path $Dst $f) -Force -EA SilentlyContinue }
Get-ChildItem -Path $Dst -Filter "*.png" -File -EA SilentlyContinue | Remove-Item -Force

$npm = (Get-Command npm.cmd -EA Stop).Source
$failed = $false

$packages = @(
  @{ Name = "install_database"; Path = Join-Path $Dst "packages\database" },
  @{ Name = "install_api";      Path = Join-Path $Dst "apps\api" },
  @{ Name = "install_web";      Path = Join-Path $Dst "apps\web" }
)
foreach ($p in $packages) {
  if (-not (Test-Path (Join-Path $p.Path "package-lock.json"))) {
    Write-Output "!!! missing package-lock.json in $($p.Path)"; $failed = $true; continue
  }
  Push-Location $p.Path
  try {
    Step $p.Name { & $npm ci --no-audit --no-fund 2>&1 | Select-Object -Last 6 | ForEach-Object { Write-Output $_ } }
  } finally { Pop-Location }
  if ($results[$p.Name].ExitCode -ne 0) { $failed = $true }
}

if (-not $failed) {
  Push-Location (Join-Path $Dst "packages\database")
  try { Step "build_database" { & $npm run build 2>&1 | Select-Object -Last 10 | ForEach-Object { Write-Output $_ } } } finally { Pop-Location }
  if ($results["build_database"].ExitCode -ne 0) { $failed = $true }
}
if (-not $failed) {
  Push-Location (Join-Path $Dst "apps\api")
  try { Step "build_api" { & $npm run build 2>&1 | Select-Object -Last 10 | ForEach-Object { Write-Output $_ } } } finally { Pop-Location }
  if ($results["build_api"].ExitCode -ne 0) { $failed = $true }
}
if (-not $failed) {
  Push-Location (Join-Path $Dst "apps\web")
  try { Step "build_web" { & $npm run build 2>&1 | Select-Object -Last 15 | ForEach-Object { Write-Output $_ } } } finally { Pop-Location }
  if ($results["build_web"].ExitCode -ne 0) { $failed = $true }
}

Write-Output ""
Write-Output "===== SNAPSHOT SUMMARY ====="
$results.Keys | ForEach-Object { "{0,-18} exit={1,-3} {2}s" -f $_, $results[$_].ExitCode, $results[$_].Seconds }
if ($failed) { Write-Output "SNAPSHOT_FAILED $Dst"; exit 1 }
Write-Output "SNAPSHOT_OK $Dst"
