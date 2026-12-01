. "$PSScriptRoot\e2e.ps1"
Stop-App
Remove-Item -Recurse -Force $UPD -ErrorAction SilentlyContinue
$target = Join-Path $E2E "s1\ChessVisionAI-$env:A_VERSION-portable.exe"
New-Item -ItemType Directory -Force (Join-Path $E2E 's1'), (Join-Path $UPD $env:B_VERSION) | Out-Null
Copy-Item (Join-Path $E2E 'A.exe') $target
$src = Join-Path $UPD "$env:B_VERSION\ChessVisionAI-$env:B_VERSION-portable.exe"
Copy-Item (Join-Path $E2E 'B.exe') $src
$hashA = Get-Sha $target; $hashB = Get-Sha $src
Assert-That ($hashA -ne $hashB) 'A and B are different executables'
$dummy = New-DummyApp
$plan = New-PlanFile @{ v = 1; mode = 'replace'; targetPath = $target; sourcePath = $src; backupPath = "$target.bak"; expectedSha256 = $hashB; expectedSize = (Get-Item $src).Length; appPid = $dummy.Id; fromVersion = $env:A_VERSION; toVersion = $env:B_VERSION; updatesDir = $UPD }
Start-Helper $src $plan
$log = Wait-HelperLog 'update complete|rolling back|ROLLBACK FAILED|helper error|replace failed' 6
Write-Host $log
Assert-That ($log -match 'update complete') 'helper reports a complete update (the new app started and confirmed)'
Assert-That ((Get-Sha $target) -eq $hashB) 'the ORIGINAL .exe path now contains version B'
Assert-That (-not (Test-Path "$target.bak")) 'the backup was deleted only after the new app confirmed its start'
Assert-That (-not (Test-Path "$target.new")) 'no temporary copy is left next to the .exe'
Assert-That (Test-Sentinels) 'user-data sentinel files are unchanged after the update'
Stop-App
$r = Invoke-Selftest $target 'B-after-update'
Assert-That ($null -ne $r -and $r.version -eq $env:B_VERSION) "the updated .exe starts again and reports version $env:B_VERSION"
if ($r) {
  Assert-That ($r.engine.state -eq 'ready' -and "$($r.analysis.bestMove)" -match '^[a-h][1-8][a-h][1-8]') "Stockfish works from the updated .exe (best move $($r.analysis.bestMove))"
  Assert-That (Same-Path $r.launcher.PORTABLE_EXECUTABLE_FILE $target) 'PORTABLE_EXECUTABLE_FILE points at the updated original .exe'
}
Assert-That (Test-Sentinels) 'user-data sentinel files are still unchanged'
Save-Results 's1' 'Self-update E2E: A to B'
