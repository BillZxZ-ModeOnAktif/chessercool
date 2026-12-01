# Contributing

Thanks for helping. This is a GPL-3.0-or-later project that must stay an **analysis tool**: contributions that add live-game assistance, hide the app from a game site, or bypass the capture guard will not be accepted ([docs/FAIR-PLAY.md](docs/FAIR-PLAY.md)).

## Setup

```bash
npm ci
npm run prepare:engine
npm run lint && npm run typecheck && npm test
npm run dev
```

## Rules of the road

- **Never simulate engine output** in the app. The only fake engine lives in `tests/helpers/fakeEngine.ts` and is used by tests of the engine *manager*; anything that claims to test Stockfish itself must use `npm run test:real-engine`.
- Don't mark a feature done in `docs/STATUS.md` unless it was implemented *and* tested; say what was not verified.
- Validate every value that crosses the IPC boundary with a zod schema in `shared/ipc.ts`; keep `contextIsolation` on and `nodeIntegration` off. The preload is a single sandboxed file that may only `import type` from the project.
- Don't add network destinations. The updater is fixed to this repository's GitHub Releases.
- Keep user data (`%APPDATA%\Chess Vision AI`) forward-compatible: database changes are append-only migrations (`electron/db.ts`).
- Add or update tests with each change; keep `npm run lint` (no warnings) and `npm run typecheck` clean.
- Training strength must use only UCI options the engine advertises, and the UI must show what was applied. No fabricated evaluations or accuracy numbers.
- Never put a token, password or key in code, tests or docs.
- Recognition changes: run `npx tsx scripts/measure-vision.ts` and report the before/after numbers.

## Commit and PR style

Short imperative subject, explain *why* in the body. One logical change per PR.
