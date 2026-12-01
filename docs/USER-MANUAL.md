# User manual

## The window
Left: navigation and recent analyses. Centre: board with evaluation bar and captured pieces; below it the **Moves / Variations / Position** tabs. Right: the **engine panel** (evaluation, depth, nodes, speed, MultiPV lines).

## Getting a position in
- **Enter FEN** – paste a FEN; problems are listed and *Analyse position* stays disabled until it is valid.
- **Import PGN** – open a `.pgn` file or paste text. Pick a game if the file has several. Unreadable games are reported, not fatal.
- **Import screenshot** – choose a file, drop an image, or paste (Ctrl+V). Check the detected board frame (drag to adjust), review the recognised grid (amber outline = low confidence), set orientation / side to move / castling if needed, tick the confirmation when asked, then **Analyse position**. Use **Learn from this board** after correcting a new piece set.
- **Live capture** – see below.
- Or simply move the pieces on the board.

## Analysing
Analysis starts automatically when the position changes (switch off in Settings). Each MultiPV line shows its evaluation from White's point of view and a principal variation. Click a line to show only its arrow; the branch button adds the line to the variation explorer. Results for finished depth-limited searches are cached, so going back to a position is instant. *Stop* cancels a search and keeps the best result so far.

Evaluation colours: light badge = better for White, dark badge = better for Black. `#3` means mate in 3.

## Arrows and highlights
Green = best move, blue = alternatives, red dashed = what the opponent would play if it were their move (threat). Count, thickness, opacity and colours are in **Settings → Board and overlay**.

## Variations
*Variations* tab: all continuations from the current position; *Compare alternatives* evaluates each candidate; promote a side line to main line or delete it. *Export PGN* saves the tree.

## Keyboard
`←` `→` previous/next move · `Home` start · `End` end of line · `F` flip board · `Esc` closes a dialog.

## Live capture (analysis boards and finished games only)
1. Open the analysis board or a game review in your browser and make that tab the **active** one (the window title is the active tab's title).
2. In **Live capture** tick the confirmation, press **Refresh sources** and pick the browser window. Whole screens are listed but cannot be chosen.
3. Press **Test capture**. It checks, in order: the source exists, it is a window, it can be captured, the page is an analysis/review page, the picture is large enough, and a board is found. A failure says what is wrong and how to fix it, and the preview shows what was captured with the board outlined.
4. Press **Start capture**. One frame is processed at a time at the interval set in Settings. If the browser is restarted the panel looks for the same page again; if the window is minimised it waits.
5. **Reset session** (or **New / reset**) clears the game, cached analysis and capture tracking, e.g. after testing a finished game.

## Train vs engine and Game review
See [TRAINING.md](TRAINING.md).

## Settings
Engine (search limit, depth/time, MultiPV, threads, hash, auto-analyse, lite engine, custom UCI engine), board and overlay, language, theme, updates, log folder, reset to defaults.
