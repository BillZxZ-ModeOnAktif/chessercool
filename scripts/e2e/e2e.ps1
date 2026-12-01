# Shared helpers for the Windows end-to-end workflow (dot-source this file). PowerShell 7 (pwsh).
$ErrorActionPreference = 'Stop'
$global:E2E = Join-Path $env:RUNNER_TEMP 'e2e'
$global:UD  = Join-Path $env:APPDATA 'Chess Vision AI'      # the real user-data folder of the app (%APPDATA%\Chess Vision AI)
$global:UPD = Join-Path $global:UD 'updates'
$global:Results = New-Object System.Collections.ArrayList
$global:Failed = $false
New-Item -ItemType Directory -Force (Join-Path $global:E2E 'results') | Out-Null

function Assert-That([bool]$Cond, [string]$Msg) {
  if ($Cond) { Write-Host "PASS: $Msg"; [void]$global:Results.Add("| PASS | $Msg |") }
  else { Write-Host "FAIL: $Msg"; [void]$global:Results.Add("| FAIL | $Msg |"); $global:Failed = $true }
}
function Save-Results([string]$Name, [string]$Title) {
  $body = "### $Title`n`n| Result | Check |`n|---|---|`n" + ($global:Results -join "`n") + "`n"
  Set-Content -Path (Join-Path $global:E2E "results\$Name.md") -Value $body -Encoding utf8
  if ($env:GITHUB_STEP_SUMMARY) { Add-Content -Path $env:GITHUB_STEP_SUMMARY -Value $body -Encoding utf8 }
  if ($global:Failed) { throw "${Title}: at least one check failed" }
}
function Get-Sha([string]$Path) { (Get-FileHash -Path $Path -Algorithm SHA256).Hash.ToLower() }
function Same-Path([string]$A, [string]$B) {
  if (-not $A -or -not $B) { return $false }
  return ([IO.Path]::GetFullPath($A).TrimEnd('\') -ieq [IO.Path]::GetFullPath($B).TrimEnd('\'))
}
function Stop-App {
  Get-Process | Where-Object { $_.ProcessName -match 'ChessVisionAI|Chess Vision AI' } | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 3
}
# Run an exe in self-test mode (real window start, real Stockfish search) and return the JSON report it wrote, or $null.
function Invoke-Selftest([string]$Exe, [string]$Name) {
  Stop-App
  $out = Join-Path $global:E2E "selftest-$Name.json"
  Remove-Item $out -ErrorAction SilentlyContinue
  $env:CVA_SELFTEST_OUT = $out
  $proc = Start-Process -FilePath $Exe -PassThru
  Remove-Item Env:CVA_SELFTEST_OUT
  $global:LastExit = $null
  $deadline = (Get-Date).AddSeconds(180)
  while (-not (Test-Path $out) -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 1 }
  if (-not (Test-Path $out)) { Write-Host "no self-test report from $Exe"; Stop-App; return $null }
  if ($proc -and $proc.WaitForExit(40000)) { $global:LastExit = $proc.ExitCode }   # clean shutdown: the app quits by itself after the self-test
  Start-Sleep -Seconds 1
  $raw = Get-Content $out -Raw
  Write-Host $raw
  Stop-App
  return ($raw | ConvertFrom-Json)
}
function Protect-Sentinels {
  New-Item -ItemType Directory -Force $global:UD | Out-Null
  $f = @{ 'e2e-sentinel-settings.json' = '{"sentinel":"settings","n":' + (Get-Random) + '}'; 'e2e-sentinel-history.txt' = 'history sentinel ' + (New-Guid) }
  $h = @{}
  foreach ($k in $f.Keys) { $p = Join-Path $global:UD $k; Set-Content -Path $p -Value $f[$k] -Encoding utf8 -NoNewline; $h[$k] = Get-Sha $p }
  $h | ConvertTo-Json | Set-Content (Join-Path $global:E2E 'sentinels.json')
}
function Test-Sentinels {
  $h = Get-Content (Join-Path $global:E2E 'sentinels.json') -Raw | ConvertFrom-Json
  $ok = $true
  foreach ($k in $h.PSObject.Properties.Name) {
    $p = Join-Path $global:UD $k
    if (-not (Test-Path $p) -or (Get-Sha $p) -ne $h.$k) { $ok = $false }
  }
  return $ok
}
function New-PlanFile([hashtable]$Plan) {
  New-Item -ItemType Directory -Force $global:UPD | Out-Null
  $file = Join-Path $global:UPD 'plan.json'
  $Plan | ConvertTo-Json | Set-Content -Path $file -Encoding utf8
  return $file
}
# Start the helper exactly like the app does: the new .exe, with CVA_UPDATE_PLAN in its environment.
function Start-Helper([string]$Exe, [string]$PlanFile) {
  $env:CVA_UPDATE_PLAN = $PlanFile
  Start-Process -FilePath $Exe | Out-Null
  Remove-Item Env:CVA_UPDATE_PLAN
}
function Wait-HelperLog([string]$Pattern, [int]$Minutes) {
  $log = Join-Path $global:UPD 'helper.log'
  $deadline = (Get-Date).AddMinutes($Minutes)
  while ((Get-Date) -lt $deadline) {
    if (Test-Path $log) { $t = Get-Content $log -Raw; if ($t -match $Pattern) { return $t } }
    Start-Sleep -Seconds 2
  }
  if (Test-Path $log) { return (Get-Content $log -Raw) }
  return ''
}
function New-DummyApp { return (Start-Process pwsh -ArgumentList '-NoProfile', '-Command', 'Start-Sleep 5' -PassThru) }
