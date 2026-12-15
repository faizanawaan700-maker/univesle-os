# Non-destructive release snapshot builder.
# Copies the release file set into $dst with NO node_modules, NO dist, NO .next, NO backups.
param(
  [string]$Src = "C:\Users\admin\OneDrive\Desktop\Univesle OS",
  [string]$Dst = "$env:TEMP\ubos-release-snapshot"
)

$ErrorActionPreference = "Stop"
if (Test-Path $Dst) { Remove-Item $Dst -Recurse -Force }
New-Item -ItemType Directory -Path $Dst | Out-Null

$exclude = @("node_modules", "dist", ".next", ".git", "backups", "test-results",
             "playwright-report", ".turbo", "coverage", "get-shit-done", ".next-cache")

$roboArgs = @($Src, $Dst, "/E", "/NFL", "/NDL", "/NJH", "/NJS", "/NP", "/XD")
foreach ($e in $exclude) { $roboArgs += "__ROOT__\$e" }
# also exclude nested occurrences
foreach ($e in $exclude) { $roboArgs += $e }

& robocopy @roboArgs | Out-Null
$code = $LASTEXITCODE
if ($code -ge 8) { Write-Error "robocopy failed: $code" }

# Remove env files that may contain secrets
Get-ChildItem -Path $Dst -Filter ".env*" -Recurse -Force -EA SilentlyContinue |
  Where-Object { $_.Name -notlike ".env.example*" } | Remove-Item -Force

Write-Output "SNAPSHOT_OK $Dst"
