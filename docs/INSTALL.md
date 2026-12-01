# Running Chess Vision AI

There is **no installer**. The app is one portable file: `ChessVisionAI-x.x.x-portable.exe`.

## Requirements
Windows 10 or 11, 64-bit. Roughly 400 MB of free disk space. No administrator rights are needed.

## Run
1. Download `ChessVisionAI-x.x.x-portable.exe` from the **Releases** page of the project's GitHub repository.
2. (Optional) Compare its hash with `SHA256SUMS.txt` from the same release: `Get-FileHash .\ChessVisionAI-1.0.0-portable.exe -Algorithm SHA256`.
3. Put the file anywhere (Desktop, a folder, a USB stick) and double-click it. If Windows SmartScreen shows *"Windows protected your PC"*, see [CODE-SIGNING.md](CODE-SIGNING.md): the file is unsigned. Choose **More info → Run anyway** only if you downloaded it from the official release page.

The first start (and every start) unpacks the app into a temporary folder, so it opens a little slower than an installed app. Nothing is installed or registered with Windows; no shortcut is created (make one yourself by right-clicking the file → *Send to → Desktop*).

## Where things live
| What | Where |
|---|---|
| The program | the single `.exe` you downloaded |
| Your data (settings, history, learned piece templates, logs) | `%APPDATA%\Chess Vision AI` |

Your data is separate from the `.exe`. Replacing the file with a newer one keeps it; deleting the `.exe` does **not** delete it (delete the folder yourself for a full clean-up).

## Updates
A portable file cannot replace itself. Settings → Application tells you that, and a newer version is obtained by downloading the new `.exe` from Releases and replacing the old one. See [UPDATES.md](UPDATES.md).
