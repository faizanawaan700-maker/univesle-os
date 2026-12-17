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

# Windows PowerShell 5.1 turns a native command's stderr into a terminating
# NativeCommandError when $ErrorActionPreference is Stop (npm prints warnings
# such as the allowScripts notice to stderr). Run each build step through a
# Process with captured streams and use ONLY the exit code to decide failure.
function Invoke-Step([string]$Label, [string]$Dir, [string]$Exe, [string[]]$Arguments) {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  Write-Output "=== $Label ==="
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $Exe
  $psi.Arguments = (($Arguments | ForEach-Object {
      if ($_ -match '[\s"]') { '"' + ($_ -replace '"', '\"') + '"' } else { $_ }
    }) -join ' ')
  $psi.WorkingDirectory = $Dir
  $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.RedirectStandardInput = $true
  $psi.CreateNoWindow = $true
  $p = [System.Diagnostics.Process]::Start($psi)
  $p.StandardInput.Close()
  $errTask = $p.StandardError.ReadToEndAsync()
  $outText = $p.StandardOutput.ReadToEnd()
  $errText = $errTask.Result
  $p.WaitForExit()
  $tail = @(($outText + "`n" + $errText) -split "`r?`n" | Where-Object { $_ -ne '' })
  $take = if ($Label -like '*build_web*') { 25 } elseif ($Label -like '*build*') { 18 } else { 8 }
  $tail | Select-Object -Last $take | ForEach-Object { Write-Output $_ }
  Record $Label $p.ExitCode $sw.Elapsed.TotalSeconds
  if ($p.ExitCode -ne 0) { Fail $Label $p.ExitCode }
}

# ------------------------------------------------------------- 1. database
$dbDir = Join-Path $Dst "packages\database"
Invoke-Step "install_database" $dbDir $npm @("ci", "--no-audit", "--no-fund")
Invoke-Step "generate_prisma"  $dbDir $npm @("run", "generate")
Invoke-Step "build_database"   $dbDir $npm @("run", "build")

# ------------------------------------------------------------------ 2. api
$apiDir = Join-Path $Dst "apps\api"
Invoke-Step "install_api"  $apiDir $npm @("ci", "--no-audit", "--no-fund")
Invoke-Step "build_api"    $apiDir $npm @("run", "build")

# ------------------------------------------------------------------ 3. web
$webDir = Join-Path $Dst "apps\web"
Invoke-Step "install_web"  $webDir $npm @("ci", "--no-audit", "--no-fund")
# next build needs a well-formed public API URL (build-time only).
$env:NEXT_PUBLIC_API_URL = "https://api.invalid.example"
$env:NEXT_TELEMETRY_DISABLED = "1"
Invoke-Step "build_web"    $webDir $npm @("run", "build")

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
