# Troubleshooting

**"Engine not found" / "Engine error".** Open Settings → Engine → *Restart engine*. If the message mentions a damaged file (SHA-256 mismatch), reinstall with the latest installer: the bundled engine files no longer match the manifest created when it was built. Antivirus software that quarantines `stockfish-19.wasm` can cause this; add an exception for the install folder.

**Analysis is slow.** Lower *Depth* or use *Fixed time*; check *CPU threads*; enable *Prefer the lite network*. The WebAssembly engine is slower than native Stockfish builds. You can select another UCI engine under Settings → Engine.

**The board was not found in my screenshot.** Use a cleaner crop, or drag the frame over the board in the dialog. Boards smaller than about 200 px are unreliable. See [VISION.md](VISION.md).

**Pieces are wrong or flagged "unfamiliar".** Correct them in the grid and press *Learn from this board*. Learned data is stored per user and survives updates.

**"Side to move could not be read".** Set it explicitly in the dialog; the app never guesses silently.

**Live capture lists no window, or greys one out.** Only *windows* are listed (never whole screens), and a window is selectable only if its title shows an analysis/review page; the reason a window is greyed out is shown under its name. Make the analysis tab the **active** tab (the window title is the active tab's title) and press *Refresh list*. See [FAIR-PLAY.md](FAIR-PLAY.md).

**Start over after testing.** Use the **New / reset** button (top right of the analysis view, or *Reset session* in the capture panel): it clears the game, the cached analysis and the capture tracking.

**Updates are unavailable.** Builds made without a configured GitHub owner, or dev builds, have updates disabled (Settings → Updates shows why). Only releases from the project's own GitHub repository are used.

**SmartScreen blocks the installer.** The file is unsigned: [CODE-SIGNING.md](CODE-SIGNING.md).

**Where are the logs?** Settings → Application → *Open log folder* (`%APPDATA%\Chess Vision AI\logs`). Logs are JSON lines and rotated. At the default level they record start-up, engine and error events; PGN text, screenshots and tokens are omitted and your Windows user name is masked in paths. Attach them when reporting a bug.

**Reset everything.** Close the app and delete `%APPDATA%\Chess Vision AI` (uninstalling never deletes it).

**An update failed or the app did not restart.** Settings → Application → *Update history* says what happened. Your data is untouched. Check your connection and try again, or download the newest `ChessVisionAI-Setup-x.x.x.exe` from the Releases page and run it: it upgrades the installation in place.

**The installer cannot write to the chosen folder.** Pick a folder you own (the default under `%LOCALAPPDATA%` always works) or run the installer as an administrator for a folder like `C:\Program Files`.
