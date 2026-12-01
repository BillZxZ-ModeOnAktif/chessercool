. "$PSScriptRoot\e2e.ps1"
Stop-App
Remove-Item -Recurse -Force $UPD -ErrorAction SilentlyContinue
# B reports its real version, but the plan says it should be 9.9.9: the new app never confirms a successful start of "9.9.9".
$fake = '9.9.9'
$target = Join-Path $E2E "s2\ChessVisionAI-$env:A_VERSION-portable.exe"
New-Item -ItemType Directory -Force (Join-Path $E2E 's2'), (Join-Path $UPD $fake) | Out-Null
Copy-Item (Join-Path $E2E 'A.exe') $target
$hashA = Get-Sha $target
$src = Join-Path $UPD "$fake\ChessVisionAI-$fake-portable.exe"
Copy-Item (Join-Path $E2E 'B.exe') $src
$hashB = Get-Sha $src
$dummy = New-DummyApp
$plan = New-PlanFile @{ v = 1; mode = 'replace'; targetPath = $target; sourcePath = $src; backupPath = "$target.bak"; expectedSha256 = $hashB; expectedSize = (Get-Item $src).Length; appPid = $dummy.Id; fromVersion = $env:A_VERSION; toVersion = $fake; updatesDir = $UPD }
Start-Helper $src $plan
$log = Wait-HelperLog 'previous version restored|ROLLBACK FAILED|helper error|update complete' 6
Write-Host $log
Assert-That ($log -match 'replacement verified') 'the new file was really copied in and verified before the rollback'
Assert-That ($log -match 'did not report a successful start') 'helper noticed that the new app did not confirm its start'
Assert-That ($log -match 'previous version restored') 'helper restored the previous version'
Start-Sleep -Seconds 5
Assert-That ((Get-Sha $target) -eq $hashA) 'the ORIGINAL .exe path contains the OLD version (A) again'
Assert-That (-not (Test-Path "$target.bak")) 'no backup file is left after the restore'
Assert-That (Test-Sentinels) 'user-data sentinel files are unchanged after the rollback'
Stop-App
$r = Invoke-Selftest $target 'A-after-rollback'
Assert-That ($null -ne $r -and $r.version -eq $env:A_VERSION) "the restored .exe starts and reports version $env:A_VERSION"
if ($r) { Assert-That ($r.engine.state -eq 'ready' -and "$($r.analysis.bestMove)" -match '^[a-h][1-8][a-h][1-8]') 'Stockfish works from the restored .exe' }
Save-Results 's2' 'Rollback E2E'
