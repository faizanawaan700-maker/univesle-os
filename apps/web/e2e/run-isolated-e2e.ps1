# Isolated UBOS E2E environment runner.
#
# Keeps the normal development environment untouched:
#   normal:   web 127.0.0.1:3000 (.next)      api 127.0.0.1:4000
#   isolated: web 127.0.0.1:3001 (.next-e2e)  api 127.0.0.1:4001
#
# The web bundle is rebuilt into a separate output directory (NEXT_DIST_DIR)
# because NEXT_PUBLIC_API_URL is inlined at build time, and the normal `.next`
# build must not be overwritten. The API always runs against the dedicated
# `ubos_verify_*` database and refuses `ubos_development`.
#
# Prerequisites: `npm run build --prefix packages/database` and
#               `npm run build --prefix apps/api`.
# Usage (from apps/web): powershell -NoProfile -ExecutionPolicy Bypass -File e2e/run-isolated-e2e.ps1 [-Fresh] [playwright args...]
param(
  [switch]$Fresh,
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$PlaywrightArgs
)
$ErrorActionPreference = "Stop"
$root = Resolve-Path (Join-Path $PSScriptRoot "..\..\..")
$apiDir = Join-Path $root "apps\api"
$webDir = Join-Path $root "apps\web"
$webDistDir = ".next-e2e"
$webDistPath = Join-Path $webDir $webDistDir
$apiPort = 4001
$webPort = 3001
$webUrl = "http://127.0.0.1:$webPort"
$apiUrl = "http://127.0.0.1:$apiPort"
function Test-HttpReady([string]$Url) {
  # A 401 from /auth/me is a healthy API; any HTTP response below 500 counts.
  try {
    $null = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 3
    return $true
  } catch {
    $status = 0
    if ($_.Exception -and $_.Exception.Response) {
      $status = [int]$_.Exception.Response.StatusCode
    }
    return ($status -gt 0 -and $status -lt 500)
  }
}
function Wait-ForUrl([string]$Url, [int]$Seconds = 120) {
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    if (Test-HttpReady $Url) { return $true }
    Start-Sleep -Milliseconds 500
  }
  return $false
}
function Test-PortListening([int]$Port) {
  return [bool](Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
}
function Stop-ProcessTree($Process) {
  if (-not $Process) { return }
  Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq $Process.Id } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Stop-Process -Id $Process.Id -Force -ErrorAction SilentlyContinue
}
$npm = (Get-Command npm.cmd -ErrorAction SilentlyContinue).Source
if (-not $npm) { throw "npm.cmd was not found on PATH." }
# --- Database isolation gate -------------------------------------------------
$databaseUrl = $env:DATABASE_URL
if (-not $databaseUrl) {
  $rootEnv = Join-Path $root ".env"
  if (Test-Path $rootEnv) {
    Get-Content $rootEnv | ForEach-Object {
      if ($_ -match '^\s*DATABASE_URL\s*=\s*(.+)$') { $databaseUrl = $matches[1].Trim().Trim('"') }
    }
  }
}
if (-not $databaseUrl) { throw "DATABASE_URL is not configured; refusing to start the isolated API." }
$dbName = ([uri]$databaseUrl).AbsolutePath.TrimStart('/')
if ($dbName -notmatch '^ubos_verify_[a-z0-9][a-z0-9_]*$') {
  throw "Isolated E2E requires a ubos_verify_* database; got '$dbName'. Refusing to run mutating tests."
}
$dbCheck = @"
import { database } from "@ubos/database";
const rows = await database.`$queryRawUnsafe("SELECT current_database() AS database_name");
console.log(rows[0].database_name);
await database.`$disconnect();
"@
$dbCheckPath = Join-Path $apiDir ".ubos-e2e-dbcheck.mjs"
Set-Content -LiteralPath $dbCheckPath -Value $dbCheck -Encoding utf8
try {
  $actualDb = (& node $dbCheckPath) | Select-Object -Last 1
  Write-Output "runtime database_name=$actualDb (expected $dbName)"
  if ($actualDb -ne $dbName) { throw "Runtime database identity mismatch: $actualDb != $dbName" }
} finally {
  Remove-Item -LiteralPath $dbCheckPath -Force -ErrorAction SilentlyContinue
}
if (Test-PortListening $apiPort) { throw "Port $apiPort is already in use; refusing to reuse a server not started by this run." }
if (Test-PortListening $webPort) { throw "Port $webPort is already in use; refusing to reuse a potentially stale server." }
if (-not $env:WEBHOOK_SECRET_ENCRYPTION_KEY) {
  $keyBytes = New-Object byte[] 32
  $rng = New-Object Security.Cryptography.RNGCryptoServiceProvider
  $rng.GetBytes($keyBytes)
  $rng.Dispose()
  $env:WEBHOOK_SECRET_ENCRYPTION_KEY = [Convert]::ToBase64String($keyBytes)
}
$tempRoot = $env:TEMP
if (-not $tempRoot -or -not (Test-Path -LiteralPath $tempRoot -PathType Container)) {
  throw "A valid TEMP directory is required for isolated logs and Playwright output."
}
$runId = [guid]::NewGuid().ToString("N")
$apiOut = Join-Path $tempRoot "ubos-e2e-$runId-api.log"
$apiErr = Join-Path $tempRoot "ubos-e2e-$runId-api.err.log"
$webOut = Join-Path $tempRoot "ubos-e2e-$runId-web.log"
$webErr = Join-Path $tempRoot "ubos-e2e-$runId-web.err.log"
$env:PLAYWRIGHT_OUTPUT_DIR = Join-Path $tempRoot "ubos-playwright-$runId"
$env:PLAYWRIGHT_OUTPUT_DIR_PREFLIGHTED = "true"
$apiProcess = $null
$webProcess = $null
try {
  # --- Isolated API on 4001 --------------------------------------------------
  $env:API_PORT = "$apiPort"
  $env:API_HOST = "127.0.0.1"
  $env:FRONTEND_ORIGIN = $webUrl
  $apiProcess = Start-Process -FilePath $npm -ArgumentList "run", "start" -WorkingDirectory $apiDir -PassThru `
    -RedirectStandardOutput $apiOut -RedirectStandardError $apiErr
  if (-not (Wait-ForUrl "$apiUrl/auth/me" 90)) {
    Get-Content $apiErr -ErrorAction SilentlyContinue | Select-Object -Last 30
    throw "Isolated API did not become ready on $apiUrl (log: $apiErr)"
  }
  Write-Output "isolated API ready: $apiUrl (database $dbName)"
  # --- Isolated web build + server on 3001 -----------------------------------
  # The bundle is rebuilt into .next-e2e so the normal .next build is preserved.
  $env:NEXT_PUBLIC_API_URL = $apiUrl
  $env:NEXT_DIST_DIR = $webDistDir
  $env:NODE_ENV = "production"
  Push-Location $webDir
  try {
    if (Test-Path -LiteralPath $webDistPath) {
      # A Next.js production build requires an empty output directory.
      Remove-Item -LiteralPath $webDistPath -Recurse -Force
    }
    & $npm run build
    if ($LASTEXITCODE -ne 0) { throw "Isolated web production build failed." }
  } finally {
    Pop-Location
  }
  $webProcess = Start-Process -FilePath $npm -ArgumentList "run", "start", "--", "-H", "127.0.0.1", "-p", "$webPort" -WorkingDirectory $webDir -PassThru `
    -RedirectStandardOutput $webOut -RedirectStandardError $webErr
  if (-not (Wait-ForUrl $webUrl 90)) {
    Get-Content $webErr -ErrorAction SilentlyContinue | Select-Object -Last 30
    throw "Isolated web client did not become ready on $webUrl (log: $webErr)"
  }
  Write-Output "isolated web ready: $webUrl (distDir $webDistDir, API $apiUrl)"
  # --- Playwright ------------------------------------------------------------
  $env:PLAYWRIGHT_BASE_URL = $webUrl
  $env:API_BASE_URL = $apiUrl
  $playwright = Join-Path $webDir "node_modules\.bin\playwright.cmd"
  Push-Location $webDir
  try {
    & $playwright test @PlaywrightArgs
    $code = $LASTEXITCODE
  } finally {
    Pop-Location
  }
  Write-Output "Playwright artifacts: $env:PLAYWRIGHT_OUTPUT_DIR"
  Write-Output "API log: $apiOut"
  Write-Output "Web log: $webOut"
  exit $code
} finally {
  if ($webProcess) { Stop-ProcessTree $webProcess }
  if ($apiProcess) { Stop-ProcessTree $apiProcess }
}
