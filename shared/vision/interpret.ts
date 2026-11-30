import { buildFen, plausibleCastling, rotate180, validateFen, type FenIssue, type Placement } from '../chess/fen';
import type { RecognitionResult } from './recognize';

export const CONFIDENCE_THRESHOLD = 0.45;

export interface Interpretation {
  orientation: 'white' | 'black';
  /** 0..1; low when both orientations look equally plausible. */
  orientationConfidence: number;
  orientationSource: 'user' | 'heuristic';
  placement: Placement;
  turn: 'w' | 'b';
  turnSource: 'last-move' | 'user' | 'assumed';
  castling: string;
  fen: string;
  issues: FenIssue[];
  /** FEN-order indices whose recognition is below threshold. */
  uncertain: number[];
  /** True when a human must confirm before the position is analysed. */
  needsReview: boolean;
  reasons: string[];
}

function imagePlacement(rec: RecognitionResult): Placement {
  return rec.squares.map((s) => s.piece);
}

/**
 * How plausible is it that `p` (FEN order, row 0 = rank 8) is a normal game position with White at the bottom?
 * Positive = looks like White is at the bottom. Pieces usually stand nearer their own back rank than the enemy's;
 * kings count most because they rarely wander far.
 */
export function whiteBottomScore(p: Placement): number {
  let s = 0;
  p.forEach((c, i) => {
    if (!c) return;
    const row = Math.floor(i / 8);
    const isWhite = c === c.toUpperCase();
    const t = c.toLowerCase();
    const weight = t === 'k' ? 3 : t === 'p' ? 0.5 : 1;
    // White: bigger row = closer to own home (bottom). Black: smaller row = closer to own home (top).
    s += weight * (isWhite ? row - 3.5 : 3.5 - row);
  });
  return s;
}

export function interpretRecognition(
  rec: RecognitionResult,
  opts: { orientation?: 'auto' | 'white' | 'black'; turn?: 'auto' | 'w' | 'b'; castling?: string } = {},
): Interpretation {
  const reasons: string[] = [];
  const img = imagePlacement(rec);

  let orientation: 'white' | 'black';
  let orientationConfidence = 1;
  let orientationSource: Interpretation['orientationSource'] = 'user';
  const want = opts.orientation ?? 'auto';
  if (want === 'white' || want === 'black') {
    orientation = want;
  } else {
    const a = whiteBottomScore(img);
    const b = whiteBottomScore(rotate180(img));
    orientation = a >= b ? 'white' : 'black';
    orientationConfidence = Math.min(1, Math.abs(a - b) / (Math.abs(a) + Math.abs(b) + 4));
    orientationSource = 'heuristic';
    if (orientationConfidence < 0.3) reasons.push('Board orientation is ambiguous — please confirm which side is at the bottom.');
  }
  const placement = orientation === 'white' ? img : rotate180(img);

  // Map image index → FEN index.
  const toFen = (i: number) => (orientation === 'white' ? i : 63 - i);
  const uncertain: number[] = [];
  for (const s of rec.squares) if (s.confidence < CONFIDENCE_THRESHOLD) uncertain.push(toFen(s.index));
  if (rec.unfamiliarStyle) reasons.push('The piece artwork is not familiar to the recogniser. Check every piece, then use “Learn from this board” so future screenshots of this theme are read accurately.');
  else if (uncertain.length) reasons.push(`${uncertain.length} square(s) were recognised with low confidence.`);

  // Side to move from the last-move highlight: the occupied tinted square holds the piece that just moved.
  let turn: 'w' | 'b' = 'w';
  let turnSource: Interpretation['turnSource'] = 'assumed';
  if (opts.turn === 'w' || opts.turn === 'b') {
    turn = opts.turn; turnSource = 'user';
  } else {
    const tinted = rec.squares.filter((s) => s.tinted);
    if (tinted.length >= 2 && tinted.length <= 3) {
      const occupied = tinted.filter((s) => s.piece);
      if (occupied.length === 1 && occupied[0].piece) {
        const moverWhite = occupied[0].piece === occupied[0].piece.toUpperCase();
        turn = moverWhite ? 'b' : 'w';
        turnSource = 'last-move';
      }
    }
    if (turnSource === 'assumed') reasons.push('Side to move could not be read from the screenshot; assuming White.');
  }

  const castling = opts.castling ?? plausibleCastling(placement);
  let fen = buildFen(placement, { turn, castling });
  let v = validateFen(fen);
  // If the position is only illegal because of an assumed side-to-move, try the other side.
  if (!v.ok && turnSource === 'assumed' && v.issues.every((i) => i.code === 'check')) {
    const alt = buildFen(placement, { turn: 'b', castling });
    const va = validateFen(alt);
    if (va.ok) { fen = alt; v = va; turn = 'b'; }
  }
  if (!v.ok) reasons.push(...v.issues.map((i) => i.message));

  const needsReview = reasons.length > 0 || turnSource === 'assumed';
  return { orientation, orientationConfidence, orientationSource, placement, turn, turnSource, castling, fen: v.fen ?? fen, issues: v.issues, uncertain, needsReview, reasons };
}
