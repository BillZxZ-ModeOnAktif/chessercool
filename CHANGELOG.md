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
- Live capture of analysis windows with attestation, window-title guard and position synchronisation.
- SQLite history, settings, English/Indonesian UI, dark/midnight/light themes.
- GitHub Releases updater (no downgrades, no silent install), NSIS installer, CI and release workflows.
