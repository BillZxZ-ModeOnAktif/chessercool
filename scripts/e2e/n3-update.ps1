. "$PSScriptRoot\installer.ps1"
$feed = Join-Path $E2E 'feedB'
Assert-That ((Get-InstalledVersion) -eq '1.0.0') 'precondition: version 1.0.0 is installed'
$srv = Start-Feed $feed 8801 'normal'
try {
  $r = Invoke-UpdateSelftest 8801 $true 'success'
  Assert-That ($null -ne $r -and $r.check.type -eq 'available' -and $r.check.version -eq '1.0.1') 'the installed 1.0.0 app detects 1.0.1 through its updater'
  Assert-That ($r.download.result.type -eq 'downloaded' -and $r.download.result.version -eq '1.0.1') 'the update downloads and passes sha512 verification'
  Assert-That ($r.download.progressEvents -gt 0 -and $r.download.sawSpeed) "download progress and speed were reported ($($r.download.progressEvents) progress events)"
  Assert-That ($r.installStarted -eq $true) 'Install update was started'
  $deadline = (Get-Date).AddMinutes(6); $v = $null
  while ((Get-Date) -lt $deadline) { $v = Get-InstalledVersion; if ($v -eq '1.0.1') { break }; Start-Sleep -Seconds 3 }
  Assert-That ($v -eq '1.0.1') "the installed app is now version $v"
  $deadline = (Get-Date).AddMinutes(3); $running = $false
  while ((Get-Date) -lt $deadline -and -not $running) { Start-Sleep -Seconds 3; $running = [bool](Get-Process | Where-Object { $_.ProcessName -eq 'Chess Vision AI' -and $_.Path -ieq $AppExe }) }
  Assert-That $running 'the updated app relaunched automatically'
} finally { Stop-Process -Id $srv.Id -Force -ErrorAction SilentlyContinue }
Assert-That ((Test-Path $AppExe) -and (Test-Path (Join-Path $InstallDir 'Uninstall Chess Vision AI.exe'))) 'the same custom installation directory was kept'
Assert-That ((Get-LnkTarget $StartMenuLnk) -ieq $AppExe) 'Start Menu shortcut still works'
$u = Get-UninstallEntry
Assert-That ($null -ne $u -and $u.DisplayVersion -eq '1.0.1') 'Windows lists version 1.0.1'
Assert-That (Test-Sentinels) 'user-data sentinels survive the update'
Stop-App
$r = Invoke-Selftest $AppExe 'inst-B'
Assert-That ($null -ne $r -and $r.version -eq '1.0.1') 'updated app starts and reports 1.0.1'
if ($r) { Assert-That ($r.engine.state -eq 'ready' -and "$($r.analysis.bestMove)" -match '^[a-h][1-8][a-h][1-8]') "Stockfish works after the update (best move $($r.analysis.bestMove))" }
$hist = Join-Path $UD 'update-history.json'
Assert-That ((Test-Path $hist) -and ((Get-Content $hist -Raw) -match '1\.0\.1') -and ((Get-Content $hist -Raw) -match 'installed')) 'update history records the installed update'
Assert-That (Test-Sentinels) 'user-data sentinels still unchanged'
Save-Results 'n3' 'Update 1.0.0 to 1.0.1 through electron-updater'
