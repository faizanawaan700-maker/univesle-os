# Read-only release integrity check (B-1 / B-2 closure).
# Lists lockfiles, deletion impact and required release files. Writes nothing
# to the source tree; all scratch files go to $env:TEMP.
$ErrorActionPreference = "Stop"
$Src = "C:\Users\admin\OneDrive\Desktop\Univesle OS"
Set-Location $Src

# git writes "did not match any files" to stderr; with $ErrorActionPreference=Stop
# a native command's stderr becomes a terminating NativeCommandError, so every
# git call goes through this helper which captures stderr instead.
function Invoke-GitTracked([string]$Path) {
  # Native commands with $ErrorActionPreference=Stop raise NativeCommandError when
  # they write to stderr. Run git through Process so stderr never enters the
  # PowerShell error stream at all; only the exit code matters here.
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = 'git'
  $psi.Arguments = 'ls-files --error-unmatch -- "' + $Path + '"'
  $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.WorkingDirectory = $Src
  $proc = [System.Diagnostics.Process]::Start($psi)
  $errTask = $proc.StandardError.ReadToEndAsync()
  $null = $proc.StandardOutput.ReadToEnd()
  $null = $errTask.Result
  $proc.WaitForExit()
  return ($proc.ExitCode -eq 0)
}

# Runs any git command without letting stderr (e.g. core.autocrlf "LF will be
# replaced by CRLF" warnings) reach the output or trip $ErrorActionPreference.
function Invoke-Git([string]$ArgString) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = 'git'
  $psi.Arguments = $ArgString
  $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.WorkingDirectory = $Src
  $proc = [System.Diagnostics.Process]::Start($psi)
  # Read stderr on a separate thread BEFORE draining stdout: if git emits more
  # stderr than the pipe buffer (e.g. many core.autocrlf warnings) and nobody
  # reads it, git blocks writing to stderr while we block reading stdout.
  $errTask = $proc.StandardError.ReadToEndAsync()
  $out = $proc.StandardOutput.ReadToEnd()
  $null = $errTask.Result
  $proc.WaitForExit()
  $lines = @($out -split "`n" | ForEach-Object { $_.TrimEnd("`r") } | Where-Object { $_ -ne '' })
  # Emit the array normally: an empty array produces no pipeline output, so
  # @(Invoke-Git ...) yields a real 0-element array. Do NOT use `return ,@()`
  # here - that emits the empty array as a single object and every caller ends
  # up with a nested Object[] instead of a flat list of lines.
  return $lines
}

Write-Output "=== LOCKFILES ==="
foreach ($p in @('.', 'packages\database', 'apps\api', 'apps\web')) {
  $f = if ($p -eq '.') { 'package-lock.json' } else { Join-Path $p 'package-lock.json' }
  $e = Test-Path $f
  $size = 0
  if ($e) { $size = (Get-Item $f).Length }
  $tracked = $false
  if ($e) { $tracked = Invoke-GitTracked $f }
  '{0,-22} exists={1,-5} tracked={2,-5} bytes={3}' -f $p, $e, $tracked, $size
}

Write-Output ""
Write-Output "=== RELEASE-REQUIRED FILES ==="
$required = @(
  'packages/database/prisma/schema.prisma',
  'packages/database/prisma.config.ts',
  'packages/database/src/index.ts',
  'apps/api/src/operations/inventory-cost.ts',
  'apps/api/src/operations/operations.service.ts',
  'apps/api/src/operations/analytics.service.ts',
  'apps/api/src/accounting/void.service.ts',
  'apps/api/src/common/env-validation.ts',
  '.env.example',
  'apps/web/next.config.ts',
  'docs/RELEASE-MANIFEST.md',
  'docs/RELEASE-HANDOVER-2026-12-14.md'
)
foreach ($f in $required) {
  $exists = Test-Path $f
  $tracked = Invoke-GitTracked $f
  $st = @(Invoke-Git ('status --porcelain=v1 -- "' + $f + '"'))
  # status --porcelain prints the raw path without the quotes -z would add, but
  # a path with spaces still arrives with surrounding quotes; trim those off.
  if ($st.Count -eq 0) {
    $stText = 'clean'
  } else {
    $stText = (($st | ForEach-Object { $_.Trim().Trim('"') }) -join '; ')
  }
  '{0,-60} exists={1,-5} tracked={2,-5} {3}' -f $f, $exists, $tracked, $stText
}

Write-Output ""
Write-Output "=== MIGRATIONS ON DISK ==="
Get-ChildItem 'packages/database/prisma/migrations' -Directory |
  Where-Object { $_.Name -like '2*' } |
  ForEach-Object {
    $rel = "packages/database/prisma/migrations/$($_.Name)/migration.sql"
    $tracked = Invoke-GitTracked $rel
    '{0,-55} tracked={1}' -f $_.Name, $tracked
  }

Write-Output ""
Write-Output "=== WORKING-TREE SUMMARY ==="
$porcelain = Invoke-Git 'status --porcelain=v1'
'status_lines=' + $porcelain.Count
'staged=' + (Invoke-Git 'diff --cached --name-only').Count
'unstaged=' + (Invoke-Git 'diff --name-only').Count
'untracked=' + (Invoke-Git 'ls-files --others --exclude-standard').Count

Write-Output ""
Write-Output "=== PRE-EXISTING DELETED PATHS ==="
$deleted = @($porcelain | Where-Object { $_ -match '^(\s?D)' })
'deleted_count=' + $deleted.Count
$deleted | ForEach-Object { $_ }

Write-Output ""
Write-Output "=== RESULT ==="
Write-Output "Read-only check complete. Nothing was staged, committed or written to the source tree."
Write-Output "See docs/RELEASE-MANIFEST.md for the authoritative release file list."
