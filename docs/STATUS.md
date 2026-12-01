# Verification status

This page lists what was **actually run** while building this version, and what was **not**. Nothing here is marked done on the strength of "the code looks right".

Environment used for development: a Linux sandbox. It could run Node, Vitest, headless Chrome and the **real Stockfish 19 (WASM) over UCI**. It could not run the Electron binary, build the Windows .exe, capture a real window, or publish to GitHub (see below). A real Windows machine and the CI workflows are needed to close the gaps.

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
| electron-updater policy (installer-style updater; NOT used by the portable build, kept for unpackaged builds) | 🟡 | tested with a fake electron-updater |
| Update history / failed-install detection | ✅ (logic) | `tests/updateHistory.test.ts`; the Electron wiring that writes `update-history.json` is typechecked only |
| Settings → Application panel (incl. portable: date, changelog, size/speed, SHA-256 status, Update now/Restart, write-protected, bad checksum) | 🟡 | driven in headless Chrome with a scripted updater |
| **Portable self-update: release metadata, semver, asset/URL validation, SHA256SUMS parsing** | ✅ | `tests/portable.test.ts` (rate limit, 404, bad JSON, drafts, pre-releases, foreign URLs, missing assets/checksum) |
| **Portable self-update: original-exe detection** (`PORTABLE_EXECUTABLE_FILE`, not `process.execPath`; temp dir, write-protected folder) | ✅ (logic) | tests with Windows-style paths. The real launcher variables are **not yet observed on Windows** |
| **Portable self-update: verified download** (progress, speed, SHA-256, size, MZ header, interrupted, redirect/host allow-list) | ✅ | tests with fake `fetch` streams. Not against real GitHub |
| **Update helper: wait for exit, backup, replace, verify, relaunch, confirm, rollback, user data untouched** | ✅ | `tests/portable.test.ts` with real files and real child processes (incl. rename-retry for a locked file, copy failure, no-confirmation → rollback); also run once as compiled production code with real spawn. The same tests **passed on a real Windows runner** (CI job `windows-update-tests`, commit `8e2f16a`) |
| **Portable self-update on Windows with real executables** (startup, original path, Stockfish, A→B, rollback, locked file, write-protected folder) | ✅ (helper level) | GitHub Actions run 46606206681 passed; see [E2E-REPORT.md](E2E-REPORT.md). **Still not done:** clicking Update now in the real app, a download from a real release, manual verification on a real PC |
| Fair-play capture guard | ✅ | unit tests (`tests/capture.test.ts`, `tests/app.test.ts`) |
| Capture helpers (source ids, errors, titles, frame checks) | ✅ | `tests/capture.test.ts` |
| Live Capture panel | 🟡 | headless Chrome with **stand-in window sources and a rendered screenshot**: list, refusal reasons, Test capture checklist, preview with board frame, start, recognition → board, browser restart → reconnect, minimised → waits, window gone → clear error. The real recogniser and detector ran on the picture. **Not tested: Electron's `desktopCapturer`, a real Chrome window, or a real Chess.com page on Windows** |
| Board detection | ✅ | a placement sweep test; a position-dependent miss in dark pages was found and fixed this round |
| Vision pipeline accuracy | 🟡 | measured on **synthetic** boards only: see [VISION.md](VISION.md). Real Chess.com screenshots: ❌ |
| Renderer production build | ✅ | `vite build`; CI and a test check that no UI-test code or relaxed CSP is in the bundle |
| IPC surface consistency (preload ↔ main), app:// path safety | ✅ | `tests/renderer.test.ts` |
| Electron main process launching, `app://` in Electron, `desktopCapturer` | ❌ | the Electron binary could not be run here; main-process code is typechecked and its pure parts are tested |
| Portable exe (`ChessVisionAI-x.x.x-portable.exe`) build and start | ✅ built, ✅ started on a CI runner | GitHub Actions CI (`package` job on `windows-latest`) built it successfully for commit `8e2f16a` (artifact `windows-exe`, ~187 MB zipped). **Nobody has launched it yet**: unverified that it starts, that the bundled engine files are found after self-extraction, and what `PORTABLE_EXECUTABLE_FILE` really contains |
| Native messaging host registration | — | there is none; see [EXTENSION.md](EXTENSION.md) |
| GitHub repository | ✅ | pushed, commit verified via API |
| Actions runs, Release | ❌ | not observed / not created yet |
| Code signing | — | **not signed**, by design ([CODE-SIGNING.md](CODE-SIGNING.md)) |

## GitHub
The public repository `BillZxZ-ModeOnAktif/chessercool` exists and `main` was pushed and verified through the API. No Actions run had been observed and no Release or tag exists yet when this was written; check the Actions tab for the real state.

## First things to do on a Windows machine
1. `npm ci && npm run prepare:engine && npm run lint && npm test && npm run test:real-engine`.
2. `npm run dev` — launches the Electron app; try Live capture on an analysis board, Train, Review.
3. `npm run configure:repo -- <your-github-user>`, push to GitHub, let **CI** build the portable .exe; run it on a clean machine.
4. Tag `v1.0.0`; confirm the Release assets; tag `v1.0.1` and test the in-app update.
