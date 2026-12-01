# Updates (portable self-update)

Chess Vision AI is distributed as **one portable file**, `ChessVisionAI-x.x.x-portable.exe`. There is no installer. The app updates **its own original `.exe`** from GitHub Releases:

**Open the .exe → Settings → Application → Check for updates → Update now → the app restarts by itself.**

## What you see (Settings → Application)
Installed version · latest GitHub version · release date · changelog (reviewable before updating) · download progress, speed and size · SHA-256 verification status · installation status · buttons **Check for updates**, **Download update**, **Update now**, **Restart application**.
No newer release → "You are using the latest version." Newer release → "A new version is available."

## How it works
1. **Check** – `GET https://api.github.com/repos/<owner>/chessercool/releases/latest` (or the release list when pre-releases are enabled). The answer is validated: not a draft, not a pre-release (unless you opt in), a valid semantic version (compared as semver, never as a string; downgrades are never offered), and exactly the assets `ChessVisionAI-<version>-portable.exe` and `SHA256SUMS.txt` whose download URLs belong to this repository. GitHub rate limits, network errors, missing assets, a missing checksum and malformed metadata each produce a specific message.
2. **Download** – HTTPS only, only GitHub hosts (also for every redirect hop), into `%APPDATA%\Chess Vision AI\updates\<version>\…part`. The size and SHA-256 must match `SHA256SUMS.txt`, and the file must be a Windows executable; otherwise the file is deleted and nothing is installed. An interrupted download is deleted and can be retried.
3. **Update now** – the verified download is hashed again, a small plan file is written, and the **new, verified .exe is started as the update helper** (`CVA_UPDATE_PLAN` environment variable; it opens no window). The helper does not use any file of the running app. The app then quits.
4. **Helper** – waits until the old app has exited → renames the original `.exe` to `<name>.exe.bak` (this also proves nothing still has it open; it retries while the launcher releases the file) → copies the new file next to it → verifies size and SHA-256 → renames it into place → verifies again → **starts the new version** → waits for the new app to confirm a successful start (it writes `launch-ok.json` once its window has loaded) → only then deletes the backup.
5. **Recovery** – if any step fails, or the new version does not confirm within 90 s, the helper stops it, restores the backup, starts the previous version again and records the failure; the old app shows it in **Update history** and in a message. If even the restore fails, the previous version stays on disk as `<name>.exe.bak` and the message says so.

## The original portable file
electron-builder's portable target unpacks the real app into a temporary folder and runs it from there, so `process.execPath` is **not** the file the user started. The launcher provides `PORTABLE_EXECUTABLE_FILE` (original file) and `PORTABLE_EXECUTABLE_DIR`; only these are used. If they are missing or inconsistent, the file is not an `.exe`, it is inside the temp folder (for example started from inside a zip), or it no longer exists, updating is disabled with an explanation, and the temporary copy is never overwritten.

## Write-protected folders
If the folder of the `.exe` cannot be written to (for example `C:\Program Files`), the check still works but Download/Update now are disabled with a clear message: move the `.exe` to a folder you can write to (Documents, Desktop) and start it from there. The app never asks for administrator rights.

## Your data
Settings, analysis history, engine preferences and learned piece styles live in `%APPDATA%\Chess Vision AI`, never inside the temporary extraction folder or next to the `.exe`. Only the program file is replaced. (Tested: the helper tests check that files in the data folder are byte-identical after update and after rollback.)

## Security notes
* HTTPS only, official repository only, no user-supplied update URL, validated metadata, no path traversal (file names come from a strict pattern; the plan is validated: absolute paths, backup must be `<target>.bak`, source must be inside the updates folder and named for the target version).
* The helper never executes anything taken from release metadata. The only program it starts is the original `.exe` path taken from `PORTABLE_EXECUTABLE_FILE`, with no arguments.
* **SHA-256 limits:** the expected checksum is published in the *same* GitHub release as the file. It protects against corrupted or truncated downloads and against a mismatched asset; it does **not** protect against someone who can publish to the repository (they could publish a matching checksum too). The strong fix is Windows code signing or separately signed release metadata, which is **not configured** ([CODE-SIGNING.md](CODE-SIGNING.md)).
* The Chrome-extension question does not arise: there is none ([EXTENSION.md](EXTENSION.md)).

## Publishing an update (maintainers)
1. Bump `version` in `package.json`, add a `## [X.Y.Z]` section to `CHANGELOG.md`.
2. `git tag vX.Y.Z && git push origin vX.Y.Z`.
3. The Release workflow checks the tag (semver, equals package.json, release not yet existing), runs lint + typecheck + all tests, builds the portable `.exe` on Windows, writes `SHA256SUMS.txt` and `release-metadata.json`, creates the release as a **draft**, checks that all three assets arrived, and only then publishes it. A failure anywhere leaves nothing public.

## Testing
* `npx vitest run tests/portable.test.ts` – version comparison, GitHub API responses, update detection, download progress, SHA-256 validation, invalid checksum, interrupted download, missing assets, original-path detection, helper execution, process shutdown (a real child process), replacement, backup, rollback, relaunch, user-data preservation. These also run on a **Windows runner** in CI (`windows-update-tests`).
* The manual workflow **E2E portable self-update** (`e2e-portable-update.yml`) builds two real portable executables on Windows and exercises the helper with them (successful replacement + confirmed start; rollback when the new app does not confirm). It does not download from GitHub.
* **Not yet done:** a full run on a real Windows machine: install version A from a release, publish version B, click *Update now*. Until that has been done, do not treat the self-update as proven (see [STATUS.md](STATUS.md)).
