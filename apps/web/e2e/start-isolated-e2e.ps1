# Starts the isolated E2E servers (API 4001, Web 3001) WITHOUT building, so test
# batches can be run independently. The web build must already exist in
# .next-e2e (produced by run-isolated-e2e.ps1, or build it with:
#   $env:NEXT_PUBLIC_API_URL='http://127.0.0.1:4001'; $env:NEXT_DIST_DIR='.next-e2e'; npm run build)
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File e2e/start-isolated-e2e.ps1
$ErrorActionPreference = "Stop"
$root = Resolve-Path (Join-Path $PSScriptRoot "..\..\..")
$apiDir = Join-Path $root "apps\api"
$webDir = Join-Path $root "apps\web"
$apiPort = 4001
$webPort = 3001
$npm = (Get-Command npm.cmd -ErrorAction Stop).Source
function Test-HttpReady([string]$Url) {
  try { $null = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 3; return $true }
  catch {
    $status = 0
    if ($_.Exception -and $_.Exception.Response) { $status = [int]$_.Exception.Response.StatusCode }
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
if (Get-NetTCPConnection -LocalPort $apiPort -State Listen -ErrorAction SilentlyContinue) { throw "Port $apiPort already in use." }
if (Get-NetTCPConnection -LocalPort $webPort -State Listen -ErrorAction SilentlyContinue) { throw "Port $webPort already in use." }
if (-not (Test-Path (Join-Path $webDir ".next-e2e\BUILD_ID"))) { throw "Missing .next-e2e build; build it with NEXT_DIST_DIR=.next-e2e first." }
if (-not $env:WEBHOOK_SECRET_ENCRYPTION_KEY) {
  $keyBytes = New-Object byte[] 32
  $rng = New-Object Security.Cryptography.RNGCryptoServiceProvider
  $rng.GetBytes($keyBytes); $rng.Dispose()
  $env:WEBHOOK_SECRET_ENCRYPTION_KEY = [Convert]::ToBase64String($keyBytes)
}
$tempRoot = $env:TEMP
$env:API_PORT = "$apiPort"
$env:API_HOST = "127.0.0.1"
$env:FRONTEND_ORIGIN = "http://127.0.0.1:$webPort"
Start-Process -FilePath $npm -ArgumentList "run", "start" -WorkingDirectory $apiDir `
  -RedirectStandardOutput (Join-Path $tempRoot "ubos-iso-api.log") `
  -RedirectStandardError (Join-Path $tempRoot "ubos-iso-api.err.log")
if (-not (Wait-ForUrl "http://127.0.0.1:$apiPort/auth/me" 90)) { throw "API 4001 not ready." }
$env:NEXT_PUBLIC_API_URL = "http://127.0.0.1:$apiPort"
$env:NEXT_DIST_DIR = ".next-e2e"
$env:NODE_ENV = "production"
Start-Process -FilePath $npm -ArgumentList "run", "start", "--", "-H", "127.0.0.1", "-p", "$webPort" -WorkingDirectory $webDir `
  -RedirectStandardOutput (Join-Path $tempRoot "ubos-iso-web.log") `
  -RedirectStandardError (Join-Path $tempRoot "ubos-iso-web.err.log")
if (-not (Wait-ForUrl "http://127.0.0.1:$webPort" 90)) { throw "Web 3001 not ready." }
Write-Output "isolated API http://127.0.0.1:$apiPort and web http://127.0.0.1:$webPort are ready"
