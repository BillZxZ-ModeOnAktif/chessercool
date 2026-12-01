. "$PSScriptRoot\e2e.ps1"
$dir = Join-Path $E2E 'My Apps'   # a folder with a space, like many real ones
New-Item -ItemType Directory -Force $dir | Out-Null
$exe = Join-Path $dir "ChessVisionAI-$env:A_VERSION-portable.exe"
Copy-Item (Join-Path $E2E 'A.exe') $exe
Protect-Sentinels
$r = Invoke-Selftest $exe 'A'
Assert-That ($null -ne $r) 'the portable .exe starts and writes a self-test report'
if ($r) {
  Assert-That ($r.version -eq $env:A_VERSION) "running version is $env:A_VERSION (got $($r.version))"
  Assert-That ($r.packaged -eq $true) 'the app runs as a packaged application'
  Assert-That (Same-Path $r.launcher.PORTABLE_EXECUTABLE_FILE $exe) "PORTABLE_EXECUTABLE_FILE = the .exe we started ($($r.launcher.PORTABLE_EXECUTABLE_FILE))"
  Assert-That (Same-Path $r.launcher.PORTABLE_EXECUTABLE_DIR $dir) "PORTABLE_EXECUTABLE_DIR = its folder ($($r.launcher.PORTABLE_EXECUTABLE_DIR))"
  Assert-That (-not (Same-Path $r.execPath $exe)) "process.execPath is the temporary unpacked copy, not the original ($($r.execPath))"
  Assert-That ($r.portable.ok -eq $true -and (Same-Path $r.portable.exePath $exe)) 'the updater resolves the original .exe correctly'
  Assert-That ($r.engine.state -eq 'ready') "Stockfish is ready (state: $($r.engine.state), $($r.engine.message))"
  Assert-That ("$($r.engine.name)" -like '*Stockfish*') "engine identifies itself: $($r.engine.name)"
  Assert-That ($r.engine.integrity -eq 'verified') "bundled engine SHA-256 matches the manifest (integrity: $($r.engine.integrity))"
  Assert-That ("$($r.analysis.bestMove)" -match '^[a-h][1-8][a-h][1-8][qrbn]?$') "a real search from the start position returned a legal-looking best move: $($r.analysis.bestMove) (depth $($r.analysis.depth))"
  Assert-That (Same-Path $r.userData $UD) "user data lives in %APPDATA%\Chess Vision AI ($($r.userData))"
}
Assert-That (Test-Sentinels) 'user-data sentinel files are unchanged after running the app'
Save-Results 's0' 'Portable EXE startup, original path, Stockfish'
