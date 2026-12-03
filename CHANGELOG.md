# Changelog

All notable changes are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/) and the project uses [Semantic Versioning](https://semver.org/).

## [1.0.2] - 2026-12-03

- Importing a PGN now opens Game review and analyses the game automatically; the move ratings and badges then also show in the Analysis move list and on the board. Previously badges only appeared after a Train game or after pressing "Analyse game".
- Fixed: the automatic review could hang on the first position, because switching to the review screen stopped the engine search the review had just started.
- A review search interrupted by another search now shows a message instead of staying on "Analysing" forever.

## [1.0.1] - 2026-12-03

- Move ratings like Chess.com: Brilliant, Great, Best, Excellent, Good, Book, Inaccuracy, Mistake, Miss, Blunder, with badges on the board and in the move list; opening book from the Lichess CC0 database. See `docs/RATINGS.md` for exactly what is and is not Chess.com's own numbers.
- Automatic game review: when a Train game ends the review starts by itself (no button) and is saved (localStorage `cva.reviews`) so reopening the same game shows it instantly. During the game, positions are analysed in the background while the engine is idle; the final review reuses that cache.
- New Game Review screen: header and status, totals (moves, brilliant, mistakes, blunders), per-side accuracy and *estimated rating* (internal ChessVisionAI estimate from average centipawn loss, labelled as such, with a range and "n/a" for samples that are too small), class counts, and a per-move card (eval before/after, best move, engine line, explanation).
- Photo of a real board: 4/6-corner rectification (folding boards), calibration from the starting position, multi-photo fusion, correction learning. See `docs/PHOTO.md` for measured accuracy and limits.

## [1.0.0] - Unreleased

First version. See [docs/STATUS.md](docs/STATUS.md) for what has and has not been verified.

### Added
- Stockfish 19 over UCI with MultiPV, depth/time/infinite search, cancel, mate and centipawn scores, SHA-256 verification of the bundled engine.
- Chessground board with arrows, highlights, check marker, captured pieces, promotion picker, flip.
- FEN (strict validation) and PGN (multi-game, variations, comments) import; PGN export.
- Variation explorer with candidate comparison.
- Screenshot recognition with calibration, editable grid, uncertainty gating and "Learn from this board".
- Live capture of analysis windows with attestation, window-title guard and position synchronisation: window list with thumbnails and refusal reasons (never whole screens),
  Test capture checklist with fix hints, preview with the detected board, connection and recognition status, single in-flight capture loop, reconnect after a browser restart, New / reset.
- Train vs engine (Beginner, Casual, Intermediate, Advanced, Expert, Maximum Stockfish) using only UCI strength options the engine advertises, reported on every move.
- Game review: per-move rating, accuracy (Lichess formulas), fact-based explanations (en/id), practice positions; tactical chips in the engine panel.
- Settings → Application: current/latest version, status, Check / Download / Install, progress, retry, update history with failed-install detection.
- SQLite history, settings, English/Indonesian UI, dark/midnight/light themes.
- Windows installer (NSIS, per-user, `ChessVisionAI-Setup-<version>.exe`): welcome, license, install folder, Start Menu and Desktop shortcuts, finish with "Run Chess Vision AI", clean uninstall that keeps your data in `%APPDATA%\Chess Vision AI`.
- In-app updates through electron-updater and GitHub Releases (`latest.yml`, SHA-512 check, no downgrades, release date and changelog, progress and speed, silent install and automatic restart into the same folder, update history).
- Release pipeline: semver tag check, no overwrite of an existing release, lint, typecheck, all tests, real-engine tests, installer build, consistency check of installer/blockmap/`latest.yml`, draft → asset verification → publish, release notes from this file.
- Website build for Vercel (`npm run build:web`, `vercel.json`): the same UI with Stockfish 19 lite in a Web Worker, browser storage, tab/window sharing for Live capture (same fair-play guard), phone-width layout. See docs/WEB.md.
- Windows installer end-to-end workflow (install into a custom folder, shortcuts, Stockfish, shutdown, update, failure recovery, uninstall, data preservation).
- ESLint, dependency validation, SECURITY.md.

### Fixed
- Board detection could miss a board depending on where it sat in a dark page (page background plus a dark square looked like a board); detection now requires a chequerboard and prefers the best-scoring window.
