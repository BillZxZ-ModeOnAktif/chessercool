# Updates

Chess Vision AI is installed with a normal Windows installer (`ChessVisionAI-Setup-x.x.x.exe`). The installed app updates itself from this project's **GitHub Releases** with [electron-updater](https://www.electron.build/auto-update):

**Settings → Application → Check for updates → read the changelog → Download → Restart and install.** The app closes, the installer runs silently in the *same folder you installed to*, and the new version starts by itself.

## What you see (Settings → Application)
Current version · latest version · release date · changelog · download progress, size and speed · installation status · buttons *Check for updates*, *Download update*, *Restart and install* · the last update attempts (installed / failed / interrupted).
The app checks automatically a few seconds after start (switch off with *Check for updates at startup*) and whenever you press the button. It asks before downloading (unless you enable automatic download) and before restarting.

## How it works
1. **Check** – electron-updater reads `latest.yml` from the newest release of this repository (the GitHub provider is fixed in code; there is no user-supplied feed). The offered version is compared as semver: same or older versions and pre-releases (unless you opted in) are ignored; **downgrades never happen**.
2. **Download** – the installer `ChessVisionAI-Setup-<version>.exe` is downloaded over HTTPS (the whole file; differential download is switched off) and its **SHA-512 is checked against `latest.yml`**. A mismatch discards the file: *"The downloaded update failed verification and was discarded. Nothing was installed."*
3. **Install** – the attempt is written to the update history, then `quitAndInstall(silent, relaunch)` runs the NSIS installer without showing the wizard again. It reuses the installation directory and shortcuts and relaunches the app.
4. **After the restart** – the history entry becomes *installed* when the running version is the new one, or *failed* if the app is still on the old version.

## Failures
| Situation | What happens |
|---|---|
| No network / GitHub unreachable | message "Could not reach GitHub…", nothing changes, retry later |
| Download interrupted | error + *Retry download*; the incomplete file is not installed |
| Wrong checksum / damaged file | file discarded, error shown, installed version untouched |
| Invalid or missing `latest.yml` / missing installer asset | specific error, nothing installed |
| Installer fails after the app closed | old files stay (the NSIS installer does not remove the old version before it can write the new one); the history shows *failed* and the app can be started again |

## Your data
Settings, history, learned piece styles and logs live in `%APPDATA%\Chess Vision AI`, not in the installation folder. Installing a new version, reinstalling and **uninstalling never delete them**. Updates never reset settings.

## Releases (maintainers)
Pushing a tag `vX.Y.Z` runs `.github/workflows/release.yml`: it checks the tag matches `package.json`, refuses to run if the release already exists, requires a `CHANGELOG.md` section, runs lint, typecheck and all tests, builds the NSIS installer on Windows, verifies `latest.yml`/blockmap/installer are consistent (`scripts/verify-release-assets.mjs`), creates the release as a **draft** with exactly `ChessVisionAI-Setup-X.Y.Z.exe`, `ChessVisionAI-Setup-X.Y.Z.exe.blockmap` and `latest.yml`, checks that all three uploaded, and only then publishes it. Existing releases are never overwritten.

## What this does not guarantee
The installer is **not code-signed**; the SHA-512 comes from the same release, so it detects corrupted or truncated downloads, not a compromised release ([CODE-SIGNING.md](CODE-SIGNING.md)). The Chrome extension idea in [EXTENSION.md](EXTENSION.md) does not exist and is not updated by this updater.

## Coming from the portable build
The earlier portable `.exe` kept its data in the same `%APPDATA%\Chess Vision AI` folder, so after installing, your settings and history are simply there. The installer does not touch or delete an old portable file; delete it yourself. The portable build and its self-updater have been removed: there is only one update system.
