. "$PSScriptRoot\installer.ps1"
$feed = Join-Path $E2E 'feedB'
Assert-That ((Get-InstalledVersion) -eq '1.0.0') 'precondition: version 1.0.0 is installed'
$latest = Get-Content (Join-Path $feed 'latest.yml') -Raw
Assert-That ($latest -match 'version: 1\.0\.1' -and $latest -match 'ChessVisionAI-Setup-1\.0\.1\.exe' -and $latest -match 'sha512: ') 'latest.yml names version 1.0.1, the installer file and a sha512'
Assert-That (Test-Path (Join-Path $feed 'ChessVisionAI-Setup-1.0.1.exe.blockmap')) 'the .blockmap was generated'
# wrong sha512 in latest.yml
$srv = Start-Feed $feed 8802 'badsha'
try { $r = Invoke-UpdateSelftest 8802 $false 'badsha' } finally { Stop-Process -Id $srv.Id -Force -ErrorAction SilentlyContinue }
Assert-That ($null -ne $r -and $r.check.type -eq 'available') 'update 1.0.1 is detected'
Assert-That ($r.download.result.type -eq 'error' -and "$($r.download.result.message)" -match 'verification|discarded') "wrong checksum is rejected: $($r.download.result.message)"
Assert-That ((Get-InstalledVersion) -eq '1.0.0') 'installed version is still 1.0.0 (nothing installed)'
Stop-App
# download cut off halfway
$srv = Start-Feed $feed 8803 'truncate'
try { $r = Invoke-UpdateSelftest 8803 $false 'truncate' } finally { Stop-Process -Id $srv.Id -Force -ErrorAction SilentlyContinue }
Assert-That ($r.download.result.type -eq 'error') "interrupted download is reported as an error: $($r.download.result.message)"
Assert-That ((Get-InstalledVersion) -eq '1.0.0') 'installed version is still 1.0.0 after the interrupted download'
Stop-App
Assert-That (Test-Sentinels) 'user-data sentinels unchanged'
Save-Results 'n2' 'Update failure recovery (wrong checksum, interrupted download)'
