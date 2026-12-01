. "$PSScriptRoot\installer.ps1"
# Start through the Start Menu shortcut (proves the shortcut works), then through the exe to check a clean shutdown.
$r = Invoke-Selftest $StartMenuLnk 'inst-startmenu'
Assert-That ($null -ne $r) 'the app starts from the Start Menu shortcut'
$r = Invoke-Selftest $DesktopLnk 'inst-desktop'
Assert-That ($null -ne $r) 'the app starts from the Desktop shortcut'
$r = Invoke-Selftest $AppExe 'inst-exe'
Assert-That ($null -ne $r) 'the app starts from the installed exe'
Assert-That ($global:LastExit -eq 0) "application shutdown is clean (exit code $($global:LastExit))"
if ($r) {
  Assert-That ($r.version -eq '1.0.0' -and $r.packaged -eq $true) 'version 1.0.0, packaged'
  Assert-That ($null -eq $r.launcher.PORTABLE_EXECUTABLE_FILE) 'not running as a portable file'
  Assert-That ($r.engine.state -eq 'ready') "Stockfish initialises over UCI from the custom install directory (state $($r.engine.state))"
  Assert-That ("$($r.engine.path)".ToLower().StartsWith($InstallDir.ToLower()) -or "$($r.engine.path)" -match 'resources') "engine path is inside the installation: $($r.engine.path)"
  Assert-That ($r.engine.integrity -eq 'verified') 'bundled engine matches its SHA-256 manifest'
  Assert-That ("$($r.analysis.bestMove)" -match '^[a-h][1-8][a-h][1-8]') "real search returned $($r.analysis.bestMove) at depth $($r.analysis.depth)"
}
Assert-That (Test-Sentinels) 'user-data sentinels unchanged'
Save-Results 'n1' 'Startup, shortcuts, Stockfish, shutdown'
