. "$PSScriptRoot\installer.ps1"
Stop-App
$un = Join-Path $InstallDir 'Uninstall Chess Vision AI.exe'
Assert-That (Test-Path $un) 'uninstaller present'
$hadDb = Test-Path (Join-Path $UD 'chessvision.db')
$p = Start-Process -FilePath $un -ArgumentList '/S', "_?=$InstallDir" -Wait -PassThru
Assert-That ($p.ExitCode -eq 0) "silent uninstall exits with code 0 (got $($p.ExitCode))"
Start-Sleep -Seconds 3
Assert-That (-not (Test-Path $AppExe)) 'the application executable was removed'
Assert-That (-not (Test-Path (Join-Path $InstallDir 'resources'))) 'the application resources (including the engine) were removed'
Assert-That (-not (Test-Path $StartMenuLnk)) 'the Start Menu shortcut was removed'
Assert-That (-not (Test-Path $DesktopLnk)) 'the Desktop shortcut was removed'
Assert-That ($null -eq (Get-UninstallEntry)) 'the Apps & features entry was removed'
Assert-That (Test-Sentinels) 'user data (%APPDATA%\Chess Vision AI) was NOT deleted by the uninstaller'
Assert-That ($hadDb -and (Test-Path (Join-Path $UD 'chessvision.db'))) 'the analysis-history database is still there'
Save-Results 'n4' 'Uninstallation'
