# Move ratings (Chess.com style)

The **Game review** screen rates every move with ten classes and shows a coloured badge on the board and in the move list:

| Class | Symbol | Rule |
|---|---|---|
| Brilliant | `!!` | best or nearly best (≤ 0.02 expected points lost) **and** a piece sacrifice the engine does not win back, the mover not already winning without it and not worse afterwards |
| Great | `!` | best or nearly best **and** the only good move: the second-best move gives away ≥ 0.15 expected points; not a recapture, not a mate |
| Best | ★ | the engine's top move (or < 0.3% win-probability lost) |
| Excellent | 👍 | ≤ 0.02 expected points lost |
| Good | ✓ | ≤ 0.05 |
| Book | 📖 | the position is in opening theory (and the engine says the move costs ≤ 10%) |
| Inaccuracy | `?!` | ≤ 0.10 |
| Mistake | `?` | ≤ 0.20 |
| Miss | ✗ | an inaccuracy/mistake that fails to punish the opponent's error (opponent just lost ≥ 10%, mover was clearly better ≥ 0.65 and drops below 0.60) |
| Blunder | `??` | > 0.20 |

## Where the numbers come from
- **Cut-offs for Best … Blunder** are Chess.com's published *Expected Points* table (support article "How are moves classified?"): 0.00 / 0.02 / 0.05 / 0.10 / 0.20.
- **Expected points** = win probability of the side that moved, from the engine's centipawn score with the logistic curve published by Lichess (`1 / (1 + e^(-0.00368208·cp))`), mates capped at ±1000 cp. Chess.com says its own model also depends on the player's rating, but it does **not** publish the formula, so this app uses one curve for everyone.
- **Brilliant, Great, Miss**: Chess.com only describes them in words (and says they are more generous for lower-rated players). The thresholds above are our documented approximations of those words, not Chess.com's numbers. Expect disagreements with Chess.com on borderline moves.
- **Book** uses the Lichess `chess-openings` database (CC0, 3 865 named lines, 7 981 positions, `shared/data/openings.json`, rebuilt by `scripts/build-openings.mjs`). Chess.com's own book is larger and not public.
- **Accuracy %** is still the Lichess per-move formula averaged; it is not Chess.com's CAPS score.

## Checked against a real engine
`tests/engine.real.test.ts` reviews Morphy's *Opera Game* with the bundled Stockfish 19: the first three moves are Book and 16.Qb8+ (the queen sacrifice) is rated Brilliant; the final mating move is only "Best". Reviews are only as strong as the search depth you choose (default 12–14); at low depth, classes can shift.

## Estimated rating and live analysis
- **Estimated rating** = `3100 · e^(−0.01 · ACPL)` per side (a heuristic from Lichess forum discussions, **not validated** against real rating data). ACPL uses per-move centipawn loss capped at 400, book moves excluded. It is shown with a range, labelled "internal ChessVisionAI estimate", and is `n/a` when there are too few non-book moves. It is not FIDE or Chess.com rating.
- **Live analysis** during a Train game uses the single engine instance only while it is idle (the human's turn); the engine's own move search takes priority. So the live numbers can lag, and the final review fills in whatever was not analysed. A second engine instance was deliberately not added.
- *Miss* is shown as "Missed Win" in the UI.
- Verified in headless Chrome with the real WASM Stockfish: a Train game resigned after four plies produced the review automatically (accuracy, per-class counts, badges on board and move list); an imported PGN review was restored after a page reload without re-running the analysis.
