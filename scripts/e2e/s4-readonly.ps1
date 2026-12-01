. "$PSScriptRoot\e2e.ps1"
Stop-App
$dir = Join-Path $E2E 'readonly app'
New-Item -ItemType Directory -Force $dir | Out-Null
$exe = Join-Path $dir "ChessVisionAI-$env:A_VERSION-portable.exe"
Copy-Item (Join-Path $E2E 'A.exe') $exe
$user = "$env:USERDOMAIN\$env:USERNAME"
icacls $dir /deny "${user}:(OI)(CI)(WD,AD)" | Out-Null
try {
  $blocked = $false
  try { Set-Content -Path (Join-Path $dir 'probe.txt') -Value 'x' -ErrorAction Stop } catch { $blocked = $true }
  Assert-That $blocked 'precondition: the folder really is write-protected for this user'
  if ($blocked) {
    $r = Invoke-Selftest $exe 'readonly'
    Assert-That ($null -ne $r) 'the .exe still starts from a write-protected folder'
    if ($r) {
      Assert-That ($r.portable.ok -eq $false) 'the updater refuses to update here (original .exe location not usable)'
      Assert-That ("$($r.portable.reason)" -match 'write-protected') "it explains why: $($r.portable.reason)"
      Assert-That ("$($r.portable.reason)" -match 'folder you can write to') 'and recommends a user-writable folder'
      Assert-That ($r.engine.state -eq 'ready') 'the app itself (Stockfish) works from the write-protected folder'
    }
  }
} finally {
  icacls $dir /remove:d $user | Out-Null
}
Assert-That (Test-Sentinels) 'user-data sentinel files are unchanged'
Save-Results 's4' 'Write-protected folder'
