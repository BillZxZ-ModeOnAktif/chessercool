# Verification status

This page lists what was **actually run** while building this version, and what was **not**. Nothing here is marked done on the strength of "the code looks right".

Environment used for development: a Linux sandbox. It could run Node, Vitest, headless Chrome and the **real Stockfish 19 (WASM) over UCI**. It could not run the Electron binary or build the Windows installer; those were done on GitHub Actions `windows-latest` runners (see the rows below). Nothing was tested on a physical PC.

Legend: ✅ run and passing · 🟡 partly verified · ❌ not verified here · — not applicable

| Area | Status | Evidence / what is missing |
|---|---|---|
| Lint, typecheck (renderer, main, shared) | ✅ | `npm run lint` (0 warnings) and `npm run typecheck` clean |
| Unit/integration tests | ✅ | `npx vitest run`: 203 passed, 8 skipped (the opt-in real-engine file) |
| **Genuine Stockfish 19 over UCI** | ✅ | `npm run test:real-engine` (`CVA_REAL_ENGINE=1`): 8 passed — manifest check, handshake, analysis with MultiPV, mate score, cancel, fixed time, **strength options advertised and applied**, **game review of a Fool's Mate**. Ran on the Lite WASM build in the sandbox (Linux, Node). Not yet run on Windows or with the full-size build |
| UCI parsing, MultiPV bookkeeping, mate/cp scores | ✅ | `tests/uci.test.ts` |
| EngineManager (handshake, queueing, cancel, stale-info discard, crash restart, watchdog) | 🟡 | `tests/engineManager.test.ts` against a **scripted UCI peer** (test helper only; never used by the app) plus the real-engine tests above |
| Strength presets | 🟡 | `tests/strength.test.ts` (scripted peer): which `setoption` commands are sent, clamping, fallback to Skill Level, "unsupported", reset to full strength. Real engine: accepts the options without error. **Not measured:** the actual playing strength of each preset (no games were played to calibrate it) |
| Review maths, classification, explanations, practice grading | ✅ | `tests/review.test.ts` (hand-written evaluations) and one real-engine game |
| Train vs engine, Game review screens | 🟡 | driven in headless Chrome against the **real engine through a dev-only bridge** (`scripts/uiBridge.ts`): play a game, engine replies with the applied strength shown, take back, resign, Maximum, Black side, review of a Fool's Mate (accuracy, blunder + "allows mate in 1", practice drill graded). Not covered: long games, Electron |
| FEN validation, PGN parse/export, move tree, position sync | ✅ | `tests/chess.test.ts` |
| Settings corruption fallback, DB migrations, logging | ✅ | `tests/app.test.ts` |
| electron-updater policy (GitHub provider, no downgrade, SHA-512 error mapping, silent install flags, release date, no differential download) | ✅ (logic) | tested with a fake electron-updater (`tests/app.test.ts`); the real thing is covered by the Windows installer E2E below |
| Update history / failed-install detection | ✅ (logic) | `tests/updateHistory.test.ts`; the Electron wiring that writes `update-history.json` is typechecked only |
| Settings → Application panel (current/latest, date, changelog, progress/speed, install status, Check/Download/Install, bad checksum, retry) | 🟡 | driven in headless Chrome with a scripted updater; not clicked in the real installed app |
| **NSIS installer on Windows** (silent install into a custom folder with spaces, files, Stockfish and licences in the install dir, Start Menu + Desktop shortcut targets, Apps & features entry, user-data sentinels) | ✅ | GitHub Actions run [46639644110](https://github.com/BillZxZ-ModeOnAktif/chessercool/actions/runs/46639644110) (commit `fa7e8c3`), scenario n0. See [E2E-REPORT.md](E2E-REPORT.md). Installer wizard pages were **not looked at by a person**; the run used the silent mode |
| **Start from shortcuts, Stockfish UCI from the install dir, clean shutdown** | ✅ | same run, scenario n1: Start Menu, Desktop and exe starts; Stockfish "ready", integrity verified, real search (depth 22); exit code 0 |
| **In-app update 1.0.0 → 1.0.1 on Windows** (real electron-updater inside the installed app, local HTTP feed with real `latest.yml`/installer) | ✅ | same run, scenario n3: detected, downloaded, sha512 verified, progress+speed events, silent install, relaunch, same folder, shortcuts, Windows lists 1.0.1, Stockfish works, data intact. **The feed was a local server on 127.0.0.1, not GitHub** |
| **Update failure recovery** (wrong sha512 in `latest.yml`, interrupted download) | ✅ | same run, scenario n2: error shown, version still 1.0.0, data intact. A successful retry after the failure was exercised by the n3 update on the same installation |
| **Uninstall on Windows** | ✅ | same run, scenario n4: app files, engine, shortcuts and Apps entry removed; `%APPDATA%\Chess Vision AI` (sentinels, database) kept |
| Release pipeline (`release.yml`: draft → asset check → publish) and GitHub Releases as the real update feed | ❌ | no release/tag exists yet; **automatic update detection from a real GitHub Release is unverified** until the first two releases exist. The workflow was not run |
| Differential (blockmap) downloads | — | switched off in the app (`disableDifferentialDownload`); the `.blockmap` is published only as electron-updater metadata |
| Custom Start Menu folder / optional Desktop shortcut page in the wizard | — | not offered: the standard electron-builder wizard has no such page; the Desktop shortcut is always created (delete it if unwanted) |
| Migration from the portable build | ✅ (by design) / ❌ (not run with a real portable file) | both builds use `%APPDATA%\Chess Vision AI`; the sentinel checks show the installer, update and uninstall leave that folder alone. No real portable→installer run was done |
| Fair-play capture guard | ✅ | unit tests (`tests/capture.test.ts`, `tests/app.test.ts`) |
| Capture helpers (source ids, errors, titles, frame checks) | ✅ | `tests/capture.test.ts` |
| Live Capture panel | 🟡 | headless Chrome with **stand-in window sources and a rendered screenshot**: list, refusal reasons, Test capture checklist, preview with board frame, start, recognition → board, browser restart → reconnect, minimised → waits, window gone → clear error. The real recogniser and detector ran on the picture. **Not tested: Electron's `desktopCapturer`, a real Chrome window, or a real Chess.com page on Windows** |
| Board detection | ✅ | a placement sweep test; a position-dependent miss in dark pages was found and fixed this round |
| Vision pipeline accuracy | 🟡 | measured on **synthetic** boards only: see [VISION.md](VISION.md). Real Chess.com screenshots: ❌ |
| Renderer production build | ✅ | `vite build`; CI and a test check that no UI-test code or relaxed CSP is in the bundle |
| IPC surface consistency (preload ↔ main), app:// path safety | ✅ | `tests/renderer.test.ts` |
| Electron main process launching, `app://`, engine start | ✅ on a Windows CI runner (installed app) | scenario n1 (window start, real Stockfish). `desktopCapturer` is ❌: not exercised |
| Native messaging host registration | — | there is none; see [EXTENSION.md](EXTENSION.md) |
| GitHub repository | ✅ | pushed, commit verified via API |
| Actions runs | ✅ | CI and the installer E2E workflow ran on GitHub; the **Release** workflow has not run |
| Code signing | — | **not signed**, by design ([CODE-SIGNING.md](CODE-SIGNING.md)) |

## GitHub
The public repository `BillZxZ-ModeOnAktif/chessercool` exists and `main` was pushed and verified through the API. No Release or tag exists yet (v1.0.0 waits for explicit approval); check the Actions tab for the real state.

## First things to do on a Windows machine
1. `npm ci && npm run prepare:engine && npm run lint && npm test && npm run test:real-engine`.
2. `npm run dev` — launches the Electron app; try Live capture on an analysis board, Train, Review.
3. `npm run configure:repo -- <your-github-user>`, push to GitHub, let **CI** build the installer; install it on a clean machine and look at the wizard.
4. After approval: tag `v1.0.0`; confirm the Release assets; tag `v1.0.1` and test the in-app update against the real GitHub feed.
