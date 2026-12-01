# Windows installer end-to-end report

What was **really run** on a GitHub-hosted Windows runner (`windows-latest`), by `.github/workflows/e2e-installer.yml` (manual) and `scripts/e2e/n*.ps1`. Nothing here comes from unit tests or from a browser. The workflow builds two real NSIS installers (A = 1.0.0, B = 1.0.1 with `latest.yml` and `.blockmap`), installs A **silently** into `C:\Users\runneradmin\Custom Apps\Chess Vision AI` and drives the installed app. Installers from every run are attached to the run as the `windows-installers` artifact.

**Last full pass of the installer pipeline:** run [46642771257](https://github.com/BillZxZ-ModeOnAktif/chessercool/actions/runs/46642771257), commit `75ca537`: n0–n4 all passed (55 checks, 0 failures) on the final code after the portable updater was removed. An earlier run (`eaa171c`) found real problems in the *test scripts* only (version string `1.0.1.0` vs `1.0.1`, uninstall-entry name match); the app itself behaved the same.

| Scenario | What was checked | Result |
|---|---|---|
| n0 Fresh install | exit code 0; install into the custom folder; uninstaller present; 7 Stockfish files under `resources\engine`; licence notices; Start Menu and Desktop shortcut targets; Apps & features entry (version 1.0.0); user-data sentinels unchanged | ✅ |
| n1 Startup | start via Start Menu shortcut, Desktop shortcut and the exe; version/packaged; no portable launcher variables; Stockfish UCI `ready` from the install folder; engine files match their SHA-256 manifest; real search (depth 22) returns a legal best move; clean shutdown (exit code 0); sentinels unchanged | ✅ |
| n2 Update failures | `latest.yml` names 1.0.1 + installer + sha512; blockmap exists; **wrong sha512** → update detected, download rejected ("failed verification and was discarded"), still 1.0.0; **connection cut mid-download** → error, still 1.0.0; sentinels unchanged | ✅ |
| n3 Update 1.0.0 → 1.0.1 | the installed app detects 1.0.1 through electron-updater, downloads, verifies sha512, reports progress and speed, installs silently, version becomes 1.0.1, the app relaunches by itself, same folder and shortcuts, Windows lists 1.0.1, Stockfish works afterwards, update history says installed, sentinels intact | ✅ |
| n4 Uninstall | silent uninstall exit 0; app files, engine, Start Menu and Desktop shortcuts and Apps entry removed; `%APPDATA%\Chess Vision AI` (sentinels and database) kept | ✅ |

## Limits of this evidence
- The update feed was a **local HTTP server on 127.0.0.1** serving the real `latest.yml` and installer (enabled only in builds made with `CVA_E2E_BUILD=1`, which ship `resources\e2e-feed.json`; release builds are checked not to). **Detection of an update from a real GitHub Release has not been tested**: no release exists yet.
- The NSIS wizard was not looked at (silent mode); page order and wording rely on the electron-builder configuration. The Desktop shortcut is always created and the wizard has no Start-Menu-folder page.
- "Update failure recovery" covers a bad checksum and a cut connection; the retry that follows was proven by the successful n3 update on the same installation, not by retrying the same download. A failure of the installer itself after the app closed was not simulated.
- Runner is a clean VM (no SmartScreen prompt, no antivirus). Not tested on a physical Windows 10/11 PC.
- The installer is unsigned.
- Test data: only sentinel files and the app's own folder on the disposable runner were touched.

The earlier portable-exe E2E (run 46606206681) tested a design that no longer exists and is not relied upon.
