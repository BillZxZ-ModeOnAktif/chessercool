# Training and game review

Chess Vision AI is an analysis and training tool. This page describes the **Train vs engine** and **Game review** screens, what they
really do, and where their limits are.

> **Fair play.** Use them for offline practice, post-game study and sessions where bots are explicitly permitted. Do not use the app or
> engine moves in rated or live games against people. The app does not hide or disguise engine use and never will. Live capture refuses
> windows that look like a game in progress (see [FAIR-PLAY.md](FAIR-PLAY.md)).

## Train vs engine

Pick an opponent level and your colour, press **New game**, and play on the board. The engine answers each move.
**Take back** removes your last move and the engine's reply. **Resign** ends the game; **Review this game** opens the review.

| Preset | UCI_Elo | Skill Level (fallback) | Time per move |
|---|---|---|---|
| Beginner | 1320 | 0 | 150 ms |
| Casual | 1500 | 4 | 250 ms |
| Intermediate | 1800 | 9 | 400 ms |
| Advanced | 2200 | 13 | 700 ms |
| Expert | 2600 | 17 | 1000 ms |
| Maximum Stockfish | not limited | 20 | 1500 ms |

How it is done, and no more than this:

* Only options the engine **advertises** are used: `UCI_LimitStrength` and `UCI_Elo`, or `Skill Level` if there is no `UCI_Elo`.
  Values are clamped to the advertised range. If the build has neither, the engine plays at full strength and the panel says so.
* After every move the panel shows what was actually applied (for example "limited to about 1320 Elo (UCI_Elo), 150 ms per move").
* A search without a strength request always puts the engine back to full strength, so analysis after a training game is never weakened.
* The moves are Stockfish's own at that limit. Nothing is randomised or altered on top, and no evaluation is made up.
* **Limits to know.** Stockfish's Elo scale starts at 1320 and is calibrated for a specific time control, so "Beginner" is the weakest
  setting available and is still stronger than many beginners. Real playing strength varies with the time given.

While Train or Review is open, automatic analysis is paused so it cannot cancel the engine's reply or the review.

## Game review

Open **Game review** with a game loaded (a training game, or a PGN). **Analyse game** analyses every position of the main line one by one
at **full strength** (3 lines per position, depth 8–20 selectable), then rates each move.

* **Rating.** The win chance for the side that moved is computed before and after the move. The drop decides the class:
  Best (the engine's first choice), Good (under 10 points), Inaccuracy (10+), Mistake (20+), Blunder (30+).
  Win chance and per-move accuracy use the formulas published by Lichess. Game accuracy is the plain average of the move accuracies.
  These numbers are for self-study; they are **not** Chess.com's numbers.
* **Explanations.** For inaccuracies and worse the card lists facts taken from the board and the engine's own lines: a missed forced mate,
  a mate that was allowed, a piece that can be taken, a missed capture or check, or simply the engine's preferred move with the evaluation
  before and after. If none of those apply it says only what the engine prefers. Sentences are available in English and Indonesian.
* **Practice positions.** Each inaccuracy, mistake and blunder becomes an exercise: press **Try**, play your move from the position before
  the error, and it is graded against the engine's best move (and any alternative within 5 win-percentage points).
* Positions with no engine evaluation (the game is over) are marked "n/a" and left out of the accuracy.

## Tactical notes (Analysis screen)

Under the engine lines the panel can show chips such as *Forced mate in N*, *Wins a rook (Rxd5)*, *Check available*, *Promotion*,
*Only move*, plus the existing threat and loose-piece notes. They are read from the position and the engine's lines; they are not a
separate evaluation.

## How this is tested

* `tests/strength.test.ts` — which `setoption` commands the engine manager sends for each preset, clamping, fallback to Skill Level,
  "unsupported" reporting and reset to full strength. These use a **scripted UCI peer**, so they prove the commands and the reporting, not how Stockfish plays.
* `tests/review.test.ts` — rating maths, classification, fact-finding and practice grading on hand-written evaluations.
* `tests/engine.real.test.ts` (run with `npm run test:real-engine`) — against the **real** bundled Stockfish 19: it advertises the strength options,
  accepts them, and a Fool's Mate game is reviewed (the blunder is flagged with the allowed mate, the mating move is "best").
* Screens were exercised end to end in a browser against the real engine through `scripts/uiBridge.ts` (a dev tool; the packaged app does not use it).
  Not covered: a packaged Windows build and long games.
