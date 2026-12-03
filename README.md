# Chess Vision AI

A Windows desktop chess **analysis** app: genuine **Stockfish 19** over UCI, a premium dark UI, PGN/FEN import, a variation explorer, and **board recognition from screenshots** with manual correction.

> **Analysis and training only.** Chess Vision AI is for studying positions, reviewing finished games and puzzles. It does not hook into any website, does not read a game in progress, and refuses to capture windows that look like live play. See [docs/FAIR-PLAY.md](docs/FAIR-PLAY.md).

- Repository: https://github.com/BillZxZ-ModeOnAktif/chessercool
- License: GPL-3.0-or-later (Stockfish and chessground are GPL-3.0). See [LICENSE](LICENSE) and [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
- Honest verification status of every feature: **[docs/STATUS.md](docs/STATUS.md)**

## Features

| Area | What it does |
|---|---|
| Engine | Stockfish 19 (WebAssembly build, run as a child process over UCI): MultiPV, fixed depth / fixed time / infinite, cancel, centipawn and mate scores, depth, nodes, nodes/s, time. Threads and hash configurable. Files are SHA-256-verified against a manifest before use. Optional: pick another UCI engine. |
| Board | Chessground board, drag or click to move, promotion picker, flip, last move, check marker, captured pieces and material. |
| Overlay | Arrows for the best N engine lines, highlighted squares, optional "opponent's threat" arrow; colours, thickness, opacity and count are settings. |
| Import | FEN (strictly validated), PGN (multi-game files, comments, NAGs, variations; broken PGN is reported, never crashes), screenshot (file, drag-and-drop, or paste). |
| Variations | Move list, side lines, "add engine line to explorer", promote/delete variation, compare candidate moves by evaluation, export PGN. |
| Screenshot recognition | Pure-TypeScript board finder and piece classifier (no OpenCV), automatic orientation, side-to-move from the last-move highlight, FEN validation, per-square confidence, manual calibration frame, editable grid, **"Learn from this board"** to adapt to a piece set it has never seen. Uncertain readings are never accepted silently. |
| Live capture | Lists browser windows (never whole screens) with thumbnails, **Test capture** checks window → access → page → size → board with a fix hint for each failure, then keeps the analysis in sync, reconnecting after a browser restart. Requires your confirmation and refuses live-play windows. |
| Training | **Train vs engine** with six levels (Beginner … Maximum Stockfish) set through the engine's own UCI strength options, and **Game review** with per-move ratings, accuracy, fact-based explanations and practice positions. See [docs/TRAINING.md](docs/TRAINING.md). |
| History | Recent analyses stored locally in SQLite. |
| Updates | *Settings → Application*: current and latest version, status, Check / Download / Install, progress, update history. Checks GitHub Releases, shows release date and changelog, asks before downloading and before restarting, verifies the download (SHA-512), never downgrades, never touches your data. |
| Languages | English and Bahasa Indonesia. Themes: dark, midnight, light. |

## Download and install

Download `ChessVisionAI-Setup-x.x.x.exe` from the repository's **Releases** page and run it (Windows 10/11, no administrator rights needed). The wizard lets you accept the license, choose the install folder (default `%LOCALAPPDATA%\Programs\Chess Vision AI`) and starts the app when it finishes; Start Menu and Desktop shortcuts are created. Updates are installed from inside the app: **Settings → Application → Check for updates → Download → Restart and install** ([docs/UPDATES.md](docs/UPDATES.md)). Settings and history live in `%APPDATA%\Chess Vision AI` and survive updates **and uninstalling**. The installer is **not code-signed**, so Windows SmartScreen may warn you ([docs/CODE-SIGNING.md](docs/CODE-SIGNING.md)). Details: [docs/INSTALL.md](docs/INSTALL.md). Usage: [docs/USER-MANUAL.md](docs/USER-MANUAL.md). Problems: [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md).

## Website (Vercel)

The app also runs in the browser, with Stockfish in WebAssembly and no server: see [docs/WEB.md](docs/WEB.md) (deploy settings, differences, fair-play limits).

## Build from source

Requirements: Node.js 22.13+ and npm. Building the installer needs Windows (or a Windows CI runner).

```bash
npm ci
npm run prepare:engine     # copies Stockfish 19 into resources/engine and writes its SHA-256 manifest
npm run validate:deps
npm run lint
npm run typecheck
npm test                   # unit + integration tests (engine-manager tests use a scripted UCI peer)
npm run test:real-engine   # runs the genuine Stockfish 19 over UCI (opt-in; also runs in CI)
npm run dev                # Vite + Electron with hot reload
npm run dist               # builds release/ChessVisionAI-Setup-<version>.exe + .blockmap + latest.yml (on Windows)
```

## Releasing

1. `npm run configure:repo -- <your-github-user>` once, and push to a public repository named `chessercool`.
2. Bump `version` in `package.json` and add a `## [x.y.z]` section to `CHANGELOG.md` (it becomes the release notes).
3. `git tag v<version> && git push origin v<version>`.

The **Release** workflow checks the tag is semver and matches `package.json`, refuses to run if a release for the tag already exists, then runs lint, typecheck and all tests (including the real-engine tests), builds the NSIS installer on a Windows runner and publishes `ChessVisionAI-Setup-<version>.exe`, its `.blockmap` and `latest.yml` to GitHub Releases (draft → asset check → publish). See [docs/UPDATES.md](docs/UPDATES.md).

## Project layout

```
electron/   main process: engine manager (UCI), updater policy, SQLite storage, IPC, logging, preload
shared/     pure TypeScript used by main and renderer: UCI parsing, FEN/PGN/move tree, position sync, vision pipeline, settings
src/        React renderer (Tailwind v4, Chessground), vision runs in a Web Worker
scripts/    engine preparation, template baking, icon, licences, release checks
tests/      Vitest suites (+ a fake UCI engine and a synthetic-board renderer used as test helpers only)
docs/       user and developer documentation
```

There is no Chrome extension or native messaging host in this project; see [docs/EXTENSION.md](docs/EXTENSION.md) for why and how one would have to be kept separate.

## Known limitations (please read)

- Screenshot recognition was measured on **synthetic** boards, not on real Chess.com screenshots; see [docs/VISION.md](docs/VISION.md). For a piece set it has not seen, review the position and press **Learn from this board** once.
- The installer is unsigned. Install, update (1.0.0 → 1.0.1 through a local feed), failure recovery and uninstall were run on a real Windows runner, but the wizard pages were not looked at by a person and nothing has been downloaded from a real GitHub release yet ([docs/STATUS.md](docs/STATUS.md), [docs/E2E-REPORT.md](docs/E2E-REPORT.md)).
- Windows 10/11 x64 only.
- Live capture has been exercised end to end only against a stand-in window source in a browser (real board detection, recognition and reconnect logic), not against a live Chess.com page on Windows ([docs/STATUS.md](docs/STATUS.md)).
