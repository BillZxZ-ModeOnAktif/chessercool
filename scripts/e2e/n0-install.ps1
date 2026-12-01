. "$PSScriptRoot\installer.ps1"
Stop-App
Protect-Sentinels
$inst = Join-Path $E2E 'feedA\ChessVisionAI-Setup-1.0.0.exe'
Assert-That (Test-Path $inst) 'installer ChessVisionAI-Setup-1.0.0.exe was produced'
$p = Start-Process -FilePath $inst -ArgumentList '/S', "/D=$InstallDir" -Wait -PassThru
Assert-That ($p.ExitCode -eq 0) "silent install exits with code 0 (got $($p.ExitCode))"
Assert-That (Test-Path $AppExe) "installed into the custom directory: $InstallDir"
Assert-That (Test-Path (Join-Path $InstallDir 'Uninstall Chess Vision AI.exe')) 'an uninstaller was installed'
$eng = Get-ChildItem (Join-Path $InstallDir 'resources\engine') -Recurse -ErrorAction SilentlyContinue
Assert-That (($eng | Measure-Object).Count -gt 0) "Stockfish files are inside the installation ($(($eng | Measure-Object).Count) files under resources\engine)"
Assert-That (Test-Path (Join-Path $InstallDir 'resources\licenses\THIRD_PARTY_LICENSES.md')) 'third-party license notices are installed'
Assert-That (Test-Path (Join-Path $InstallDir 'resources\licenses\LICENSE.txt')) 'the GPL license text is installed'
Assert-That ((Get-LnkTarget $StartMenuLnk) -ieq $AppExe) "Start Menu shortcut exists and points to the installed app ($StartMenuLnk)"
Assert-That ((Get-LnkTarget $DesktopLnk) -ieq $AppExe) "Desktop shortcut exists and points to the installed app ($DesktopLnk)"
$u = Get-UninstallEntry
Assert-That ($null -ne $u -and $u.DisplayVersion -eq '1.0.0') 'Windows lists the app (Apps & features) with version 1.0.0'
Assert-That (Test-Sentinels) 'user-data sentinel files in %APPDATA%\Chess Vision AI are unchanged by the installation'
Save-Results 'n0' 'Fresh installation into a custom directory'
