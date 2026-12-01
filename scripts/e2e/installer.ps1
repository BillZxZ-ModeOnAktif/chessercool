# Helpers for the NSIS installer E2E (dot-source after e2e.ps1).
. "$PSScriptRoot\e2e.ps1"
$global:InstallDir = Join-Path $env:USERPROFILE 'Custom Apps\Chess Vision AI'      # a custom folder with spaces
$global:AppExe = Join-Path $global:InstallDir 'Chess Vision AI.exe'
$global:StartMenuLnk = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Chess Vision AI.lnk'
$global:DesktopLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Chess Vision AI.lnk'

function Get-LnkTarget([string]$Lnk) { if (-not (Test-Path $Lnk)) { return $null }; return (New-Object -ComObject WScript.Shell).CreateShortcut($Lnk).TargetPath }
function Get-InstalledVersion { if (Test-Path $global:AppExe) { return (((Get-Item $global:AppExe).VersionInfo.ProductVersion -split '\.')[0..2] -join '.') } return $null }
function Get-UninstallEntry {
  Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue | ForEach-Object { Get-ItemProperty $_.PSPath } | Where-Object { $_.DisplayName -like 'Chess Vision AI*' } | Select-Object -First 1
}
function Start-Feed([string]$Dir, [int]$Port, [string]$Mode) {
  $p = Start-Process python -ArgumentList "`"$PSScriptRoot\feed_server.py`"", "`"$Dir`"", $Port, $Mode -PassThru -WindowStyle Hidden
  Start-Sleep -Seconds 2
  return $p
}
# Run the INSTALLED app's real updater against a local feed; returns the parsed report.
function Invoke-UpdateSelftest([int]$Port, [bool]$Install, [string]$Name) {
  Stop-App
  $out = Join-Path $global:E2E "update-$Name.json"; Remove-Item $out -ErrorAction SilentlyContinue
  $env:CVA_E2E_FEED_URL = "http://127.0.0.1:$Port"; $env:CVA_SELFTEST_UPDATE_OUT = $out; $env:CVA_SELFTEST_UPDATE_INSTALL = $(if ($Install) { '1' } else { '0' })
  Start-Process -FilePath $global:AppExe | Out-Null
  Remove-Item Env:CVA_E2E_FEED_URL, Env:CVA_SELFTEST_UPDATE_OUT, Env:CVA_SELFTEST_UPDATE_INSTALL
  $deadline = (Get-Date).AddMinutes(6)
  while (-not (Test-Path $out) -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 2 }
  if (-not (Test-Path $out)) { return $null }
  Start-Sleep -Seconds 1
  $raw = Get-Content $out -Raw; Write-Host $raw
  return ($raw | ConvertFrom-Json)
}
