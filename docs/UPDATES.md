# Updates

> **Portable build (current release format).** The app ships as a single `ChessVisionAI-x.x.x-portable.exe`, and `electron-updater` cannot replace a portable file. In this build the in-app updater is therefore **disabled**: Settings → Application says so and shows the Releases URL. To update, download the newer `.exe` and replace the old one; settings and history in `%APPDATA%\Chess Vision AI` are kept. The in-app check/download/install flow below applies only if the project later ships an installer build again (the code and its tests are still in place).

## How it works
- The app uses `electron-updater` with the **GitHub provider fixed in code** (owner/repo from `repo.config.json`). There is no user-editable feed URL and no other host.
- It reads `latest.yml` from the repository's latest GitHub Release, compares versions as strict semver and only ever offers a **newer** version. Downgrades are disabled. Pre-releases are only offered if you opt in.
- It **asks before downloading** (unless you enable *Download updates automatically*) and **asks before restarting**; nothing is installed silently or on quit.
- The installer's SHA-512 listed in `latest.yml` is verified by electron-updater before installation.
- User data lives in `%APPDATA%\Chess Vision AI`, outside the install folder, and is not touched. Database changes between versions are append-only migrations.
- Updates are disabled in development builds and while the repository owner is still the placeholder `OWNER`.

## In the app: Settings → Application
* Shows the **current version**, the **latest version**, the update **status**, and the **Check for updates / Download / Restart and install** buttons. Opening Settings checks GitHub Releases (at most once every five minutes).
* Download shows a progress bar. A failed or interrupted download leaves the update offered: the button becomes **Retry download**, and the failure is recorded in the **update history**.
* Before the installer is launched the attempt is recorded. On the next start the app compares the version it is running with the recorded target: matching means **Installed**; still on the old version means **Did not install**, with a note that settings and history were not touched.
* There is no downgrade path. An older version advertised by a release is ignored.
* The installer is not code-signed; electron-updater still verifies the SHA-512 from `latest.yml` before it will install anything.
* The Chrome extension question does not arise: there is none ([EXTENSION.md](EXTENSION.md)). This updater only ever updates the desktop app.

## Publishing an update (maintainers)
1. Bump `version` in `package.json`, add a `## [X.Y.Z]` section to `CHANGELOG.md`.
2. `git tag vX.Y.Z && git push origin vX.Y.Z`.
3. The Release workflow (semver tag, no existing release for the tag, lint + typecheck + all tests first, nothing published if any step fails) builds and publishes `ChessVisionAI-X.Y.Z-portable.exe` and `SHA256SUMS.txt`.

## Testing an update end to end
Install version A from a release, publish version B (> A), start A → *Settings → Check for updates*. This has **not** been exercised against a real GitHub release yet (see [STATUS.md](STATUS.md)); the update *policy* is unit-tested with a fake updater.
