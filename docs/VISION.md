# Screenshot recognition

## How it works

Everything is pure TypeScript (`shared/vision/`), so the same code runs in the app's Web Worker and in the tests. **OpenCV is not used** (a deliberate choice: no native module, same code in tests and app).

1. **Find the board** – the two most common flat colours form light/dark candidates; integral images locate windows where they alternate, a grid search scores 8×8 fits (patch consistency + grid-line sharpness), then the frame is snapped to the real grid lines.
2. **Per square** – the piece silhouette is separated from the square background (flood fill from the border), last-move tints and hint dots are masked out, and a 24×24 shape descriptor plus a size-normalised one are computed.
3. **Classify** – nearest-template match over built-in templates (baked from the cburnett set bundled with chessground) and any templates you learned. Colour comes from the luminance of the piece fill.
4. **Interpret** – orientation (kings and back-rank pieces sit near their own side), side to move (from the last-move highlight when visible), plausible castling rights, then **strict FEN validation** (king counts, pawns on first/last rank, promotion arithmetic, adjacent kings, side-not-to-move in check, …).
5. **Gate** – every square carries a confidence. If any square is below the threshold, the piece art is unfamiliar, orientation is ambiguous, or the FEN is invalid, the position is **not** analysed until you review it and tick a confirmation.

## Measured accuracy (synthetic boards, reproducible)

`npx tsx scripts/measure-vision.ts` renders 24 pseudo-random game positions (both orientations, several board colours, with and without move-hint dots) and compares the recognised pieces with the known truth:

| Test | Perfect boards | Piece errors | Confidently wrong |
|---|---|---|---|
| cburnett pieces (the set the templates were baked from) | 24/24 | 0 / 635 | 0 |
| flat recolour of the same silhouettes | 24/24 | 0 / 635 | 0 |
| font-glyph piece set the app has never seen, built-in templates only | 0/24 | 115 / 635 (18.1 %) | **0** |
| same set after "Learn from this board" on **one** board | 13/24 | 13 / 635 (2.1 %) | 0 |

How to read this honestly:

- The first two rows are **not** a generalisation claim: they use the training silhouettes.
- The third row is the realistic case for an unfamiliar piece set. Accuracy is poor, but the readings are flagged (style gate → every piece needs confirmation); none were "confidently wrong".
- These are **synthetic renders, not Chess.com screenshots**. Real screenshots (anti-aliasing, scaling, themes, animations, overlays) were not available to test here. Expect to use **Learn from this board** once per piece set/theme, then accuracy should resemble the fourth row or better.

## Making recognition work well

- Screenshot only the board region or the whole window; keep the board un-obscured (no menus or arrows on top).
- If the detected frame is off, drag it or its corner in the dialog; the position is re-read immediately.
- Fix wrong squares in the grid (click a square, click a piece or press the piece letter; `Delete` empties it), then **Learn from this board**.
- Coordinates inside squares and hint dots are tolerated; heavy arrows over pieces are not.

## Limits

3-D piece sets, pieces drawn with strong shadows/outlines that touch the square edge, boards smaller than ~200 px, and non-standard boards (e.g. chess variants) are not supported.
