# Changelog

All notable changes are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/) and the project uses [Semantic Versioning](https://semver.org/).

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
- GitHub Releases updater (no downgrades, no silent install), portable single-file `ChessVisionAI-<version>-portable.exe` (no installer) with a **portable self-updater**: GitHub Releases check, verified download (SHA-256, size), helper that replaces the original `.exe` with backup, confirmed-start check and automatic rollback; manual Windows E2E workflow; releases are published as draft → verified → public, CI and release workflows (semver tag check, no overwrite of an existing release, lint, typecheck, all tests, real-engine tests, release notes from this file).
- ESLint, dependency validation, SECURITY.md.

### Fixed
- Board detection could miss a board depending on where it sat in a dark page (page background plus a dark square looked like a board); detection now requires a chequerboard and prefers the best-scoring window.
