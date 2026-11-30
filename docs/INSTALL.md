# Installation

## Requirements
Windows 10 or 11, 64-bit. Roughly 400 MB of free disk space. No administrator rights are needed for a per-user install.

## Install
1. Download `CHESS-VISION-AI-Setup-x.x.x.exe` from the **Releases** page of the project's GitHub repository.
2. (Optional) Compare its hash with `SHA256SUMS.txt` from the same release: `Get-FileHash .\CHESS-VISION-AI-Setup-1.0.0.exe -Algorithm SHA256`.
3. Run the installer. If Windows SmartScreen shows *"Windows protected your PC"*, see [CODE-SIGNING.md](CODE-SIGNING.md): the installer is unsigned. Choose **More info → Run anyway** only if you downloaded it from the official release page.
4. Choose the install folder and whether to create a desktop shortcut. A Start-menu entry is always created.

## Where things live
| What | Where |
|---|---|
| Program files | the folder you chose (default `%LOCALAPPDATA%\Programs\Chess Vision AI`) |
| Your data (settings, history, learned piece templates, logs) | `%APPDATA%\Chess Vision AI` |

Your data is separate from the program folder. Updating or reinstalling does not touch it, and **uninstalling does not delete it** (delete the folder yourself for a full clean-up).

## Uninstall
Windows Settings → Apps → *Chess Vision AI* → Uninstall.

## Updates
The app can check GitHub Releases for new versions; see [UPDATES.md](UPDATES.md).
