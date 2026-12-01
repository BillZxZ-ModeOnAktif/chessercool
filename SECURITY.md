# Security policy

## Supported versions
Only the latest release receives fixes.

## Reporting a vulnerability
Please report privately through GitHub: **Security → Report a vulnerability** on this repository (private vulnerability reporting).
Do not open a public issue for a security problem, and never include passwords, tokens or personal data in a report.
You will get an acknowledgement as soon as a maintainer reads it; there is no guaranteed response time.

## What the app does and does not do
- It runs Stockfish and a pure-TypeScript board recogniser **locally**. No analysis, screenshot or position is sent anywhere.
- The only network destination is **this repository's GitHub Releases**, used by the updater. The feed is fixed in code and cannot be changed from the UI.
  Downloaded updates are checked against the SHA-512 in `latest.yml` before they can be installed; the user is asked before downloading and before restarting.
- The renderer is sandboxed (`contextIsolation` on, `nodeIntegration` off, strict Content-Security-Policy, private `app://` scheme). Every value crossing the
  preload bridge is validated with a zod schema in the main process.
- Live capture takes screenshots of a **window the user selects**; it refuses whole displays, requires a confirmation, and checks the window title (see [docs/FAIR-PLAY.md](docs/FAIR-PLAY.md)).
- The app stores settings, history and learned piece styles under `%APPDATA%\Chess Vision AI`. It stores no credentials.

## Known gaps (not security guarantees)
- The Windows installer is **not code-signed** (no certificate is configured), so SmartScreen may warn. Verify downloads with `SHA256SUMS.txt` from the release page.
- The window-title fair-play check is best effort; it is not a security boundary.

## For contributors
Never commit secrets (`.env`, tokens, certificates). CI and releases use only the repository's built-in `GITHUB_TOKEN`; no personal access token is needed or used.
