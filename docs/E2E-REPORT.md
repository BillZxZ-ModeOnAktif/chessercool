# Windows end-to-end validation report (pre-release)

Evidence: GitHub Actions run **46606206681** (workflow "E2E portable self-update (manual)", commit `78c4eaa`, runner `windows-latest`, result **success**): https://github.com/BillZxZ-ModeOnAktif/chessercool/actions/runs/46606206681
Artifact for manual testing: **`windows-portable-exes`** (in that run): `ChessVisionAI-1.0.0-portable.exe` (A), `ChessVisionAI-1.0.1-portable.exe` (B), `SHA256SUMS.txt`. Logs: artifact `e2e-logs`.
No user data of any real machine was touched: everything ran on the CI runner's own `%APPDATA%`; the scenarios only clear `%APPDATA%\Chess Vision AI\updates`.

## 1. Unit tests
Local: 203 passed, 8 skipped (opt-in real-engine file). Update logic (`tests/portable.test.ts`, 44 tests): semver, GitHub API responses, update detection, progress, SHA-256, wrong checksum, interrupted download, missing assets, original-path detection, helper execution, process exit wait, replacement, backup, rollback, relaunch, user-data preservation. Fake network (no real GitHub). Mutation check done: deliberately breaking rollback / the SHA check makes the matching tests fail.

## 2. Windows CI
CI workflow (lint, typecheck, tests, real-engine tests, build, Windows portable build, `windows-update-tests`): success on `8e2f16a`. In the E2E run both portable executables (A 1.0.0, B 1.0.1; each >50 MB, different SHA-256, PE "MZ" header) were built on Windows and the 44 update tests passed again on the Windows runner (this covers the **wrong SHA-256** and **interrupted download** cases, with fake downloads).

## 3. Portable EXE startup (real Windows run)
PASS: starts from a folder containing a space; reports version 1.0.0, packaged; `PORTABLE_EXECUTABLE_FILE` = the .exe that was started and `PORTABLE_EXECUTABLE_DIR` = its folder; `process.execPath` = the temporary unpacked copy (so it must not be used for updating: confirmed); the updater resolves the original file correctly; user data path = `%APPDATA%\Chess Vision AI`.

## 4. Stockfish integration (real Windows run)
PASS: from the portable .exe the bundled engine is found and verified (manifest SHA-256 "verified"), identifies as "Stockfish 19 WASM Multithreaded", and a real 600 ms search from the start position returned `e2e4` at depth 22. Same result from the updated B exe, the restored A exe and from a write-protected folder.
(A first run of this check failed because of a bug in the self-test code, which read the engine's initial "not started" status; fixed and re-run. The first and second runs are not counted as evidence.)

## 5. Self-update E2E (helper, real executables)
PASS: with the helper started the same way the app starts it (new verified .exe + `CVA_UPDATE_PLAN`): waits for the old process, moves the original to `.bak`, copies B in, verifies, relaunches, **the new app confirms its start**, backup deleted, original path contains B, B starts again with Stockfish working, no leftover files, sentinel files in `%APPDATA%\Chess Vision AI` byte-identical.
**Not covered:** clicking *Check for updates / Download / Update now* in the real app (the hand-over from the running app to the helper and the app quitting), and a download from a real GitHub release.

## 6. Rollback E2E
PASS: (a) new app does not confirm its start → helper noticed, restored the old file, no `.bak` left, old version starts and runs Stockfish; (b) original file cannot be renamed (held open without delete-sharing, `EBUSY`) → after the retry window the helper reports failure (never success), the original is unchanged and still starts; (c) write-protected folder (`icacls` deny) → the app still starts, the updater is disabled with "write-protected … move the .exe to a folder you can write to".
**Not covered:** antivirus holding the file, a full disk, power loss mid-replace.

## 7. Manual Windows verification — NOT DONE (needs you)
Download the artifact from the run above and check on a real PC:
1. Run A: it starts, Analysis works (Stockfish), Settings → Application shows the portable file path.
2. SmartScreen: the file is unsigned; note what Windows shows.
3. Live capture of a Chess.com window (never tested on real Windows).
4. Put A in `C:\Program Files\...` or another protected folder: Settings should explain why updating is blocked.
5. Full update through the UI requires a real release (tag) — only after you approve.

## Known limits
* The SHA-256 comes from the same GitHub release as the file: it detects corruption, not a compromised release. No code signing.
* Runner used software rendering (`CVA_DISABLE_GPU`); real GPUs were not exercised.
