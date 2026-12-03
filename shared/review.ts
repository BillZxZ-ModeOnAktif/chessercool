import { Chess } from 'chess.js';
import type { Color, PieceSymbol, Square } from 'chess.js';
import { PIECE_VALUE, applyUci, hangingPieces } from './chess/position';
import { isBookPosition, openingName } from './openings';
import type { EngineLine, Score } from './types';

/**
 * Post-game review maths and fact-finding. Pure functions: every number comes from engine scores passed in, every sentence
 * from the board (captures, checks, mates, hanging pieces) or from those scores. Nothing is invented.
 *
 * Win% and accuracy use the formulas published by Lichess (win% = logistic of centipawns; accuracy = exponential of the win%
 * drop). They are an approximation for self-study, NOT Chess.com's CAPS or Lichess's exact game accuracy.
 */

export const MATE_CP = 1000;

/** Score as centipawns from the same point of view, capped so that mates do not dominate. */
export function scoreToCp(s: Score): number {
  if (s.kind === 'mate') return s.value > 0 ? MATE_CP : -MATE_CP;
  return Math.max(-MATE_CP, Math.min(MATE_CP, s.value));
}

export const negate = (s: Score): Score => ({ kind: s.kind, value: -s.value }) as Score;

/** Win probability in percent (0-100) for the side the centipawn value is from. */
export function winPercent(cp: number): number {
  const c = Math.max(-MATE_CP, Math.min(MATE_CP, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
}

/** Per-move accuracy (0-100) from the win% the mover gave away. */
export function moveAccuracy(winLoss: number): number {
  const a = 103.1668 * Math.exp(-0.04354 * Math.max(0, winLoss)) - 3.1669;
  return Math.max(0, Math.min(100, a));
}

/**
 * Chess.com-style move classes. The first six come from the *expected points* the move gives away (cut-offs published by
 * Chess.com: Excellent <=0.02, Good <=0.05, Inaccuracy <=0.10, Mistake <=0.20, Blunder above). Brilliant, Great, Miss and Book use
 * the rules Chess.com describes in words; their exact numeric thresholds are not published, so ours are documented approximations
 * (see docs/RATINGS.md).
 */
export type MoveClass = 'brilliant' | 'great' | 'best' | 'excellent' | 'good' | 'book' | 'inaccuracy' | 'mistake' | 'miss' | 'blunder';
export const MOVE_CLASSES: MoveClass[] = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder'];
/** Classes that count as a weak move (practice positions, "mistakes" in summaries). */
export const WEAK_CLASSES: MoveClass[] = ['inaccuracy', 'mistake', 'miss', 'blunder'];

/** Expected points (0..1) for the side the centipawn value is from. */
export const expectedPoints = (cp: number): number => winPercent(cp) / 100;

/** Point-loss classes. `winLoss` is in win% (= expected points × 100). */
export function classifyLoss(winLoss: number, playedIsBest: boolean): MoveClass {
  if (playedIsBest || winLoss < 0.3) return 'best';
  const loss = winLoss / 100;
  if (loss <= 0.02) return 'excellent';
  if (loss <= 0.05) return 'good';
  if (loss <= 0.10) return 'inaccuracy';
  if (loss <= 0.20) return 'mistake';
  return 'blunder';
}

export type PieceKey = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';

/** A machine-readable reason; the UI turns it into a sentence in the user's language. */
export type Fact =
  | { k: 'missedMate'; n: number; best: string }
  | { k: 'allowsMate'; n: number; reply: string }
  | { k: 'hangsPiece'; piece: PieceKey; square: string; reply: string }
  | { k: 'allowsCapture'; piece: PieceKey; reply: string }
  | { k: 'missedCapture'; piece: PieceKey; best: string }
  | { k: 'missedCheck'; best: string }
  | { k: 'betterMove'; best: string }
  | { k: 'sacrifice'; piece: PieceKey }
  | { k: 'onlyGoodMove'; gap: number }
  | { k: 'missedWin' }
  | { k: 'book'; name: string | null };

export interface PositionEval {
  /** Lines of the deepest iteration, best first; scores are from the side to move's point of view. */
  lines: Array<{ uci: string; score: Score; pv: string[] }>;
  depth: number;
}

export function evalFromLines(lines: EngineLine[], depth: number): PositionEval | null {
  const ls = lines.filter((l) => l.pv.length).sort((a, b) => a.multipv - b.multipv).map((l) => ({ uci: l.pv[0], score: l.score, pv: l.pv }));
  return ls.length ? { lines: ls, depth } : null;
}

export interface ReviewMoveInput {
  nodeId: number;
  san: string;
  uci: string;
  color: 'w' | 'b';
  moveNumber: number;
  fenBefore: string;
  fenAfter: string;
}

export interface MoveReview extends ReviewMoveInput {
  ply: number;
  bestUci: string | null;
  bestSan: string | null;
  /** The engine's best continuation from the position before the move, in SAN (up to 6 plies). */
  bestLine: string[];
  /** Evaluation before and after the move, both from White's point of view (null when the engine gave none). */
  evalBefore: Score | null;
  evalAfter: Score | null;
  winLoss: number;
  cpLoss: number;
  accuracy: number;
  cls: MoveClass;
  playedIsBest: boolean;
  /** Expected points (0..1) of the mover before / after the move. */
  expBefore: number;
  expAfter: number;
  facts: Fact[];
  /** True when the review had no engine evaluation for this move (nothing is guessed). */
  unevaluated: boolean;
}

const whitePov = (s: Score, color: 'w' | 'b'): Score => (color === 'w' ? s : negate(s));
const KEYS = new Set(['p', 'n', 'b', 'r', 'q']);
const pk = (p: string | undefined): PieceKey | null => (p && KEYS.has(p) ? (p as PieceKey) : null);

/** Turn a UCI principal variation into SAN, stopping at the first illegal move. */
export function lineToSan(fen: string, pv: string[], max: number): string[] {
  const out: string[] = [];
  let cur = fen;
  for (const u of pv.slice(0, max)) {
    const info = applyUci(cur, u);
    if (!info) break;
    out.push(info.san); cur = info.fenAfter;
  }
  return out;
}

function sanOf(fen: string, uci: string | null | undefined): string | null {
  return uci ? applyUci(fen, uci)?.san ?? null : null;
}

/** Collect the reasons a move was weak, using only the board and the engine's own best lines. */
export function explainMove(m: ReviewMoveInput, before: PositionEval, afterScoreMover: Score | null, after: PositionEval | null, cls: MoveClass): Fact[] {
  if (cls === 'best' || cls === 'good' || cls === 'excellent' || cls === 'book' || cls === 'brilliant' || cls === 'great') return [];
  const facts: Fact[] = [];
  const top = before.lines[0];
  const bestSan = sanOf(m.fenBefore, top.uci) ?? top.uci;

  if (top.score.kind === 'mate' && top.score.value > 0) facts.push({ k: 'missedMate', n: top.score.value, best: bestSan });

  const reply = after?.lines[0];
  const replyInfo = reply ? applyUci(m.fenAfter, reply.uci) : null;
  if (afterScoreMover?.kind === 'mate' && afterScoreMover.value < 0 && replyInfo) {
    facts.push({ k: 'allowsMate', n: Math.abs(afterScoreMover.value), reply: replyInfo.san });
  } else if (replyInfo?.captured && pk(replyInfo.captured)) {
    // Material the opponent wins with their best reply, after any recapture.
    const chess = new Chess(replyInfo.fenAfter, { skipValidation: true });
    const mover: Color = m.color;
    const recapture = chess.attackers(replyInfo.to as Square, mover).length > 0;
    const gain = PIECE_VALUE[replyInfo.captured] - (recapture ? PIECE_VALUE[replyInfo.piece] : 0);
    if (gain >= 2) {
      if (replyInfo.to === m.uci.slice(2, 4)) facts.push({ k: 'hangsPiece', piece: pk(replyInfo.captured)!, square: replyInfo.to, reply: replyInfo.san });
      else facts.push({ k: 'allowsCapture', piece: pk(replyInfo.captured)!, reply: replyInfo.san });
    }
  }

  const bestInfo = applyUci(m.fenBefore, top.uci);
  const playedInfo = applyUci(m.fenBefore, m.uci);
  if (bestInfo && !facts.some((f) => f.k === 'missedMate')) {
    if (bestInfo.captured && pk(bestInfo.captured) && PIECE_VALUE[bestInfo.captured] >= 3 && !playedInfo?.captured) facts.push({ k: 'missedCapture', piece: pk(bestInfo.captured)!, best: bestInfo.san });
    else if ((bestInfo.givesCheck || bestInfo.isMate) && !playedInfo?.givesCheck && cls !== 'inaccuracy') facts.push({ k: 'missedCheck', best: bestInfo.san });
  }
  if (!facts.length) facts.push({ k: 'betterMove', best: bestSan });
  return facts.slice(0, 3);
}


/** Great move: the best move beats the second-best by at least this many expected points (the alternatives really are worse). */
export const GREAT_GAP = 0.15;
/** Brilliant: the sacrifice must cost at least this much material (pawns) once the shown exchange has finished. */
const SAC_MIN = 2;

function material(fen: string): { w: number; b: number } {
  const chess = new Chess(fen, { skipValidation: true });
  const t = { w: 0, b: 0 };
  for (const row of chess.board()) for (const sq of row) if (sq) t[sq.color] += PIECE_VALUE[sq.type] ?? 0;
  return t;
}

/** Expected points the best move gains over the second-best, or null when the engine gave one line only. */
function onlyMoveGap(before: PositionEval): number | null {
  if (before.lines.length < 2) return null;
  return expectedPoints(scoreToCp(before.lines[0].score)) - expectedPoints(scoreToCp(before.lines[1].score));
}

/** Chess.com does not call an obvious recapture "great". */
function isRecapture(m: ReviewMoveInput, prev: MoveReview | undefined): boolean {
  if (!prev) return false;
  const mine = applyUci(m.fenBefore, m.uci);
  const theirs = applyUci(prev.fenBefore, prev.uci);
  return !!(mine?.captured && theirs?.captured && mine.to === theirs.to);
}

/**
 * Brilliant = a good piece sacrifice: the move is best or nearly best (<= 0.02 expected points lost), the mover is not already
 * winning without it (the second-best move is not already winning outright) and not worse afterwards, and the engine's own continuation leaves the mover at least `SAC_MIN` pawns of
 * material down with a piece (not just pawns) captured. Returns the piece given up, or null.
 */
function brilliantSacrifice(m: ReviewMoveInput, before: PositionEval, after: PositionEval | null, expBefore: number, expAfter: number): PieceKey | null {
  if (!after || expBefore - expAfter > 0.02 || expAfter < 0.45) return null;
  // "Already completely winning without finding it": the second-best move wins just as surely, so nothing special was found.
  const alt = before.lines[1];
  if (alt && expectedPoints(scoreToCp(alt.score)) >= 0.9) return null;
  const pv = after.lines[0].pv;
  const n = Math.min(4, pv.length - (pv.length % 2));
  if (n < 2) return null;
  let cur = m.fenAfter;
  let lost: PieceKey | null = null;
  for (let i = 0; i < n; i++) {
    const info = applyUci(cur, pv[i]);
    if (!info) return null;
    if (i % 2 === 0 && info.captured && pk(info.captured) && info.captured !== 'p') lost = lost ?? pk(info.captured);
    cur = info.fenAfter;
  }
  if (!lost) return null;
  const mat = (fen: string) => { const t = material(fen); return m.color === 'w' ? t.w - t.b : t.b - t.w; };
  return mat(cur) - mat(m.fenBefore) <= -SAC_MIN ? lost : null;
}

/**
 * Review a game.
 * `evals[i]` is the engine evaluation of the position after `i` plies (evals[0] = start), or null for positions with no engine
 * evaluation (game over). The final position's result is derived from the rules, not from the engine.
 */
export function reviewGame(moves: ReviewMoveInput[], evals: Array<PositionEval | null>): MoveReview[] {
  const out: MoveReview[] = [];
  moves.forEach((m, idx) => {
    const before = evals[idx];
    const after = evals[idx + 1] ?? null;
    const base = { ...m, ply: idx + 1, bestUci: before?.lines[0]?.uci ?? null, bestSan: sanOf(m.fenBefore, before?.lines[0]?.uci), bestLine: before ? lineToSan(m.fenBefore, before.lines[0].pv, 6) : [], facts: [] as Fact[] };
    if (!before) {
      out.push({ ...base, evalBefore: null, evalAfter: null, winLoss: 0, cpLoss: 0, accuracy: 100, cls: 'good', playedIsBest: false, expBefore: 0.5, expAfter: 0.5, unevaluated: true });
      return;
    }
    const beforeMover = before.lines[0].score;
    // After the move: prefer the same search's line for the played move; otherwise the next position's evaluation (flipped).
    const playedLine = before.lines.find((l) => l.uci === m.uci);
    let afterMover: Score | null = null;
    const info = applyUci(m.fenBefore, m.uci);
    if (playedLine) afterMover = playedLine.score;
    else if (info?.isMate) afterMover = { kind: 'mate', value: 1 };
    else if (after) afterMover = negate(after.lines[0].score);
    else if (new Chess(m.fenAfter, { skipValidation: true }).isDraw() || new Chess(m.fenAfter, { skipValidation: true }).isStalemate()) afterMover = { kind: 'cp', value: 0 };
    if (!afterMover) {
      out.push({ ...base, evalBefore: whitePov(beforeMover, m.color), evalAfter: null, winLoss: 0, cpLoss: 0, accuracy: 100, cls: 'good', playedIsBest: false, expBefore: 0.5, expAfter: 0.5, unevaluated: true });
      return;
    }
    const playedIsBest = m.uci === before.lines[0].uci;
    const cpBefore = scoreToCp(beforeMover);
    const cpAfter = scoreToCp(afterMover);
    const expBefore = expectedPoints(cpBefore);
    const expAfter = expectedPoints(cpAfter);
    const winLoss = playedIsBest ? 0 : Math.max(0, winPercent(cpBefore) - winPercent(cpAfter));
    let cls = classifyLoss(winLoss, playedIsBest);
    const prev = out[idx - 1];
    const facts: Fact[] = [];

    // Theory moves are "book" unless the engine says the move really costs something (the database also contains named bad lines, e.g. the Fool's Mate).
    if (winLoss <= 10 && !info?.isMate && isBookPosition(m.fenAfter)) {
      cls = 'book';
      facts.push({ k: 'book', name: openingName(m.fenAfter) });
    } else if (cls === 'best' || cls === 'excellent') {
      const sac = brilliantSacrifice(m, before, after, expBefore, expAfter);
      if (sac) { cls = 'brilliant'; facts.push({ k: 'sacrifice', piece: sac }); }
      else {
        const gap = onlyMoveGap(before);
        if (gap !== null && gap >= GREAT_GAP && expAfter >= 0.4 && !isRecapture(m, prev) && !applyUci(m.fenBefore, m.uci)?.isMate) { cls = 'great'; facts.push({ k: 'onlyGoodMove', gap }); }
      }
    } else if ((cls === 'inaccuracy' || cls === 'mistake') && prev && !prev.unevaluated && prev.winLoss >= 10 && expBefore >= 0.65 && expAfter < 0.6) {
      cls = 'miss';
    }
    if (cls === 'miss') facts.push({ k: 'missedWin' });
    out.push({
      ...base,
      evalBefore: whitePov(beforeMover, m.color),
      evalAfter: whitePov(afterMover, m.color),
      winLoss, cpLoss: playedIsBest ? 0 : Math.max(0, cpBefore - cpAfter), accuracy: moveAccuracy(winLoss), cls, playedIsBest,
      expBefore, expAfter,
      facts: facts.length && cls !== 'miss' ? facts : [...facts, ...explainMove(m, before, afterMover, after, cls)].slice(0, 3),
      unevaluated: false,
    });
  });
  return out;
}

export interface RatingEstimate {
  /** Rounded to 10. */
  elo: number;
  /** Plausible range; wide on purpose. */
  low: number;
  high: number;
  /** Fewer moves than this make the estimate very uncertain. */
  reliable: boolean;
}

const RATING_MIN_MOVES = 12;
/** A single blunder cannot count for more than this many centipawns (as in published work on centipawn-loss metrics). */
const CPL_CAP = 400;

/**
 * Internal ChessVisionAI performance estimate from the average centipawn loss of the moves actually played (book moves excluded),
 * using the exponential relation 3100·e^(−0.01·ACPL) that is widely quoted in the Lichess community. It is a rough heuristic, not a
 * validated rating model, not FIDE and not Chess.com: always shown with a range and a label.
 */
export function estimateRating(acpl: number | null, moves: number): RatingEstimate | null {
  if (acpl === null || !Number.isFinite(acpl) || moves < 4) return null;
  const elo = 3100 * Math.exp(-0.01 * acpl);
  const reliable = moves >= RATING_MIN_MOVES;
  const spread = reliable ? 200 : 400;
  const clamp = (v: number) => Math.max(100, Math.min(3200, Math.round(v / 10) * 10));
  return { elo: clamp(elo), low: clamp(elo - spread), high: clamp(elo + spread), reliable };
}

export interface SideSummary {
  moves: number;
  accuracy: number | null;
  counts: Record<MoveClass, number>;
  avgCpLoss: number | null;
  rating: RatingEstimate | null;
}

export function summarize(reviews: MoveReview[], color: 'w' | 'b'): SideSummary {
  const mine = reviews.filter((r) => r.color === color && !r.unevaluated);
  const counts = Object.fromEntries(MOVE_CLASSES.map((c) => [c, 0])) as Record<MoveClass, number>;
  for (const r of mine) counts[r.cls]++;
  const n = mine.length;
  const played = mine.filter((r) => r.cls !== 'book'); // theory says nothing about skill
  const acpl = played.length ? played.reduce((a, r) => a + Math.min(CPL_CAP, r.cpLoss), 0) / played.length : null;
  return {
    moves: n,
    accuracy: n ? mine.reduce((a, r) => a + r.accuracy, 0) / n : null,
    counts,
    avgCpLoss: n ? mine.reduce((a, r) => a + r.cpLoss, 0) / n : null,
    rating: estimateRating(acpl, played.length),
  };
}

// ---------------------------------------------------------------- practice positions

export interface PracticePosition {
  id: string;
  fen: string;
  color: 'w' | 'b';
  moveNumber: number;
  playedSan: string;
  bestUci: string;
  bestSan: string;
  /** Other moves the engine rated within 5 win% of the best one (also accepted). */
  accept: string[];
  cls: MoveClass;
  winLoss: number;
}

/** Positions where the mover erred, to replay from the position before the mistake. Worst first. */
export function practiceFrom(moves: ReviewMoveInput[], reviews: MoveReview[], evals: Array<PositionEval | null>, color?: 'w' | 'b'): PracticePosition[] {
  const out: PracticePosition[] = [];
  reviews.forEach((r, i) => {
    if (r.unevaluated || !r.bestUci || !r.bestSan) return;
    if (!WEAK_CLASSES.includes(r.cls)) return;
    if (color && r.color !== color) return;
    const ev = evals[i];
    if (!ev) return;
    const topWin = winPercent(scoreToCp(ev.lines[0].score));
    const accept = ev.lines.slice(1).filter((l) => topWin - winPercent(scoreToCp(l.score)) <= 5).map((l) => l.uci);
    out.push({ id: `${moves[i].nodeId}`, fen: r.fenBefore, color: r.color, moveNumber: r.moveNumber, playedSan: r.san, bestUci: r.bestUci, bestSan: r.bestSan, accept, cls: r.cls, winLoss: r.winLoss });
  });
  return out.sort((a, b) => b.winLoss - a.winLoss);
}

export function gradePractice(p: PracticePosition, uci: string): 'best' | 'good' | 'wrong' {
  if (uci === p.bestUci) return 'best';
  return p.accept.includes(uci) ? 'good' : 'wrong';
}

// ---------------------------------------------------------------- tactical opportunities (live panel)

export type TacticTag =
  | { k: 'forcedMate'; n: number }
  | { k: 'matedSoon'; n: number }
  | { k: 'winsPiece'; piece: PieceKey; san: string }
  | { k: 'givesCheck'; san: string }
  | { k: 'promotes'; san: string }
  | { k: 'onlyMove'; san: string }
  | { k: 'hanging'; pieces: string[] };

/** Opportunities and dangers read off the position and the engine's lines (side to move's point of view). */
export function tacticsFor(fen: string, lines: EngineLine[]): TacticTag[] {
  const ls = lines.filter((l) => l.pv.length).sort((a, b) => a.multipv - b.multipv);
  if (!ls.length) return [];
  const out: TacticTag[] = [];
  const top = ls[0];
  if (top.score.kind === 'mate') out.push(top.score.value > 0 ? { k: 'forcedMate', n: top.score.value } : { k: 'matedSoon', n: Math.abs(top.score.value) });
  const info = applyUci(fen, top.pv[0]);
  if (info) {
    if (info.captured && PIECE_VALUE[info.captured] >= 3 && pk(info.captured)) out.push({ k: 'winsPiece', piece: pk(info.captured)!, san: info.san });
    if (info.givesCheck && !info.isMate) out.push({ k: 'givesCheck', san: info.san });
    if (info.promotion) out.push({ k: 'promotes', san: info.san });
  }
  if (ls.length > 1 && winPercent(scoreToCp(top.score)) - winPercent(scoreToCp(ls[1].score)) >= 20 && info) out.push({ k: 'onlyMove', san: info.san });
  const side = fen.split(' ')[1];
  const mine = hangingPieces(fen).filter((h) => (h.piece === h.piece.toUpperCase()) === (side === 'w'));
  if (mine.length) out.push({ k: 'hanging', pieces: mine.map((h) => `${h.piece.toUpperCase() === 'P' ? '' : h.piece.toUpperCase()}${h.square}`) });
  return out;
}

/** Name of a piece for display keys. */
export const PIECE_NAMES: Record<PieceKey, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
export type { PieceSymbol };
