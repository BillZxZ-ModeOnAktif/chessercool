# Chess Vision AI

A Windows desktop chess **analysis** app: genuine **Stockfish 19** over UCI, a premium dark UI, PGN/FEN import, a variation explorer, and **board recognition from screenshots** with manual correction.

> **Analysis and training only.** Chess Vision AI is for studying positions, reviewing finished games and puzzles. It does not hook into any website, does not read a game in progress, and refuses to capture windows that look like live play. See [docs/FAIR-PLAY.md](docs/FAIR-PLAY.md).

- Repository: https://github.com/OWNER/chess-vision-ai *(replace `OWNER` with your GitHub account: `npm run configure:repo -- <your-user>`)*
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
| Live capture | Reads a browser window that shows an analysis board or finished game, keeps the analysis in sync with duplicate prevention. Requires your confirmation and refuses live-play windows. |
| History | Recent analyses stored locally in SQLite. |
| Updates | Checks GitHub Releases for new versions, asks before downloading, asks before restarting, never downgrades, never touches your data. |
| Languages | English and Bahasa Indonesia. Themes: dark, midnight, light. |

## Download and install

Download `CHESS-VISION-AI-Setup-x.x.x.exe` from the repository's **Releases** page and run it. The installer lets you choose the folder and whether to create a desktop shortcut. The installer is **not code-signed**, so Windows SmartScreen may warn you ([docs/CODE-SIGNING.md](docs/CODE-SIGNING.md)). Details: [docs/INSTALL.md](docs/INSTALL.md). Usage: [docs/USER-MANUAL.md](docs/USER-MANUAL.md). Problems: [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md).

## Build from source

Requirements: Node.js 22.13+ and npm. Building the installer needs Windows (or a Windows CI runner).

```bash
npm ci
npm run prepare:engine     # copies Stockfish 19 into resources/engine and writes its SHA-256 manifest
npm run typecheck
npm test                   # unit + integration tests (the engine is simulated by a fake UCI peer here)
npm run test:real-engine   # runs the genuine Stockfish 19 over UCI (opt-in; also runs in CI)
npm run dev                # Vite + Electron with hot reload
npm run dist               # builds release/CHESS-VISION-AI-Setup-<version>.exe (on Windows)
```

## Releasing

1. `npm run configure:repo -- <your-github-user>` once, and push to a public repository named `chess-vision-ai`.
2. Bump `version` in `package.json` and add a `CHANGELOG.md` entry.
3. `git tag v<version> && git push origin v<version>`.

The **Release** workflow runs all tests (including the real-engine tests), builds the installer on a Windows runner, verifies `latest.yml` against the installer's hash, and publishes `CHESS-VISION-AI-Setup-<version>.exe`, its `.blockmap`, `latest.yml` and `SHA256SUMS.txt` to GitHub Releases. Installed apps then find the update through `latest.yml`. See [docs/UPDATES.md](docs/UPDATES.md).

## Project layout

```
electron/   main process: engine manager (UCI), updater policy, SQLite storage, IPC, logging, preload
shared/     pure TypeScript used by main and renderer: UCI parsing, FEN/PGN/move tree, position sync, vision pipeline, settings
src/        React renderer (Tailwind v4, Chessground), vision runs in a Web Worker
scripts/    engine preparation, template baking, icon, licences, release checks
tests/      Vitest suites (+ a fake UCI engine and a synthetic-board renderer used as test helpers only)
docs/       user and developer documentation
```

## Known limitations (please read)

- Screenshot recognition was measured on **synthetic** boards, not on real Chess.com screenshots; see [docs/VISION.md](docs/VISION.md). For a piece set it has not seen, review the position and press **Learn from this board** once.
- The installer is unsigned. No update has been tested against a real published release yet ([docs/STATUS.md](docs/STATUS.md)).
- Windows 10/11 x64 only.
