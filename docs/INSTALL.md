# Installing Chess Vision AI

## Requirements
Windows 10 or 11, 64-bit. About 500 MB of disk space. **No administrator rights needed**: the default is a per-user installation.

## Install
1. Download `ChessVisionAI-Setup-x.x.x.exe` from the **Releases** page of the project's GitHub repository.
2. (Optional) Check its SHA-256: `Get-FileHash .\ChessVisionAI-Setup-1.0.0.exe -Algorithm SHA256`.
3. Run it. The wizard shows: **Welcome → License (GPL-3.0) → Install location → Progress → Finish** with a *Run Chess Vision AI* checkbox.
   The default folder is `%LOCALAPPDATA%\Programs\Chess Vision AI`; use *Browse…* to choose any other folder (spaces are fine).
4. The installer creates a **Start Menu** entry and a **Desktop** shortcut and registers the app in *Settings → Apps*.

The installer is **not code-signed**, so SmartScreen may say "Unknown publisher" ([CODE-SIGNING.md](CODE-SIGNING.md)). Choose *More info → Run anyway* only if you downloaded it from the official release page.

Silent install for administrators: `ChessVisionAI-Setup-1.0.0.exe /S /D=C:\Path\To\Folder` (`/D` must be the last argument, without quotes).

## What is installed where
| What | Where |
|---|---|
| Program, Stockfish 19 (`resources\engine`), licence notices (`resources\licenses`) | the install folder |
| Your data: settings, history, learned piece templates, logs | `%APPDATA%\Chess Vision AI` |
| Shortcuts | Start Menu and Desktop |

The data is kept **outside** the install folder, so updating, reinstalling or moving the program never resets it.

## Update
In the app: Settings → Application → Check for updates ([UPDATES.md](UPDATES.md)). You can also just run a newer `ChessVisionAI-Setup-x.x.x.exe`; it upgrades the existing installation in place. Older installers do not downgrade a newer installation's data.

## Uninstall
*Settings → Apps → Chess Vision AI → Uninstall* (or `Uninstall Chess Vision AI.exe` in the install folder; `/S` for silent). This removes the program, shortcuts and registry entry. **It does not delete `%APPDATA%\Chess Vision AI`** (settings, history, learned styles). To remove that too, delete the folder yourself after uninstalling.

## Coming from the portable `.exe`
The portable build stored its data in the same `%APPDATA%\Chess Vision AI` folder, so the installed app picks it up automatically; nothing is copied or overwritten. Delete the old portable file by hand when you no longer need it.
