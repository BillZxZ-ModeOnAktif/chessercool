# Recognising a real board from photos

Open **Foto papan asli / Photo of a real board** in the sidebar (desktop app and website).

## How it works
1. **Corners.** Drag the handles onto the corners of the 8×8 playing area. Folding boards that bend in the middle need the
   "folding board" switch (6 handles: each half gets its own perspective correction).
2. **Rectify.** A homography turns the photo into a top-down 8×8 grid, with a one-square margin because real pieces lean over neighbouring squares.
3. **Per-square features.** Empty / white / black is decided from exposure-independent statistics (clutter, dark and bright share relative to the board's own two colours) with nearest-neighbour matching; piece **type** uses gradient-histogram (HOG) shape vectors.
4. **Several photos.** Add top, front, back and side photos. Each has its own corners; results are rotated to a common orientation and combined by confidence × view-quality weighted voting. Low-angle photos get less weight.
5. **You confirm.** Tap a square and a piece to correct. The position can only be analysed when it has exactly one king per side and no unknown squares.

## Calibration (important)
There is no pretrained network here, so the recogniser learns **your** pieces and board:
- Photograph the **starting position** once (white at the bottom after rotating) and press *Calibrate from starting position* – 32 labelled pieces and 32 labelled empty squares for free.
- Press *Save my corrections as examples* after fixing a position; corrections are learned (up to 40 examples per class; stored in `localStorage`, key `cva.photoExemplars`).
- Without calibration every square is "unknown": the app does not guess.

## Measured accuracy (honest)
`tests/photo.test.ts` uses two real photographs of the same board and position (top-down and wide). Ground truth is
**occupancy and colour only** (14 black, 15 white pieces, read by eye; piece types were not confirmed by the owner, so they are not tested).
Calibrating on one photo and testing on the other gave, with hand-placed corners:
- top → wide: 48/64 squares (75%) · wide → top: 55/64 squares (86%) for empty/white/black.
- The weakest case is **black pieces on dark squares** (matte black board vs black plastic).
These are two photos of one board; they say nothing about other sets, lighting or cameras. Treat the result as a draft and check it.

## Limits
- Low side views (almost level with the board) cannot be rectified reliably; they only act as weak supporting evidence.
- Corner finding is manual (no auto-detection yet).
- Piece types are only as good as the calibration; confusable pairs (pawn/bishop, queen/king) need the correction step.
- Not for live human games; this is for analysing and reviewing positions.
