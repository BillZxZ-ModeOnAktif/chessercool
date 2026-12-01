. "$PSScriptRoot\e2e.ps1"
Stop-App
Remove-Item -Recurse -Force $UPD -ErrorAction SilentlyContinue
# Replacement failure: the original .exe is held open WITHOUT delete-sharing, so it cannot be renamed. The helper must give up
# after its retry window, change nothing, and start the old version again.
$target = Join-Path $E2E "s3\ChessVisionAI-$env:A_VERSION-portable.exe"
New-Item -ItemType Directory -Force (Join-Path $E2E 's3'), (Join-Path $UPD $env:B_VERSION) | Out-Null
Copy-Item (Join-Path $E2E 'A.exe') $target
$hashA = Get-Sha $target
$src = Join-Path $UPD "$env:B_VERSION\ChessVisionAI-$env:B_VERSION-portable.exe"
Copy-Item (Join-Path $E2E 'B.exe') $src
$hashB = Get-Sha $src
$lock = [System.IO.File]::Open($target, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::Read)
try {
  $dummy = New-DummyApp
  $plan = New-PlanFile @{ v = 1; mode = 'replace'; targetPath = $target; sourcePath = $src; backupPath = "$target.bak"; expectedSha256 = $hashB; expectedSize = (Get-Item $src).Length; appPid = $dummy.Id; fromVersion = $env:A_VERSION; toVersion = $env:B_VERSION; updatesDir = $UPD }
  Start-Helper $src $plan
  $log = Wait-HelperLog 'result: ok=' 5
  Write-Host $log
  Assert-That ($log -match 'replace failed') 'helper reports that the replacement failed'
  Assert-That ($log -match 'result: ok=False') 'helper reports an unsuccessful result (nothing was claimed as updated)'
  Assert-That (-not ($log -match 'update complete')) 'helper did not claim success'
} finally { $lock.Close() }
Start-Sleep -Seconds 3
Assert-That ((Get-Sha $target) -eq $hashA) 'the original .exe is unchanged (still version A)'
Assert-That (-not (Test-Path "$target.bak")) 'no backup/leftover file'
Assert-That (-not (Test-Path "$target.new")) 'no temporary copy left'
Assert-That (Test-Sentinels) 'user-data sentinel files are unchanged'
Stop-App
$r = Invoke-Selftest $target 'A-after-failure'
Assert-That ($null -ne $r -and $r.version -eq $env:A_VERSION) 'the original .exe still starts normally after the failed update'
Save-Results 's3' 'Replacement failure (locked original .exe)'
