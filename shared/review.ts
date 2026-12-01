import { Chess } from 'chess.js';
import type { Color, PieceSymbol, Square } from 'chess.js';
import { PIECE_VALUE, applyUci, hangingPieces } from './chess/position';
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

export type MoveClass = 'best' | 'good' | 'inaccuracy' | 'mistake' | 'blunder';

/** Thresholds on the win% given away (same cut-offs Lichess uses for its annotations). */
export function classifyLoss(winLoss: number, playedIsBest: boolean): MoveClass {
  if (playedIsBest) return 'best';
  if (winLoss >= 30) return 'blunder';
  if (winLoss >= 20) return 'mistake';
  if (winLoss >= 10) return 'inaccuracy';
  return 'good';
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
  | { k: 'betterMove'; best: string };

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
  /** Evaluation before and after the move, both from White's point of view (null when the engine gave none). */
  evalBefore: Score | null;
  evalAfter: Score | null;
  winLoss: number;
  cpLoss: number;
  accuracy: number;
  cls: MoveClass;
  playedIsBest: boolean;
  facts: Fact[];
  /** True when the review had no engine evaluation for this move (nothing is guessed). */
  unevaluated: boolean;
}

const whitePov = (s: Score, color: 'w' | 'b'): Score => (color === 'w' ? s : negate(s));
const KEYS = new Set(['p', 'n', 'b', 'r', 'q']);
const pk = (p: string | undefined): PieceKey | null => (p && KEYS.has(p) ? (p as PieceKey) : null);

function sanOf(fen: string, uci: string | null | undefined): string | null {
  return uci ? applyUci(fen, uci)?.san ?? null : null;
}

/** Collect the reasons a move was weak, using only the board and the engine's own best lines. */
export function explainMove(m: ReviewMoveInput, before: PositionEval, afterScoreMover: Score | null, after: PositionEval | null, cls: MoveClass): Fact[] {
  if (cls === 'best' || cls === 'good') return [];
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
    const base = { ...m, ply: idx + 1, bestUci: before?.lines[0]?.uci ?? null, bestSan: sanOf(m.fenBefore, before?.lines[0]?.uci), facts: [] as Fact[] };
    if (!before) {
      out.push({ ...base, evalBefore: null, evalAfter: null, winLoss: 0, cpLoss: 0, accuracy: 100, cls: 'good', playedIsBest: false, unevaluated: true });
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
      out.push({ ...base, evalBefore: whitePov(beforeMover, m.color), evalAfter: null, winLoss: 0, cpLoss: 0, accuracy: 100, cls: 'good', playedIsBest: false, unevaluated: true });
      return;
    }
    const playedIsBest = m.uci === before.lines[0].uci;
    const cpBefore = scoreToCp(beforeMover);
    const cpAfter = scoreToCp(afterMover);
    const winLoss = playedIsBest ? 0 : Math.max(0, winPercent(cpBefore) - winPercent(cpAfter));
    const cls = classifyLoss(winLoss, playedIsBest);
    out.push({
      ...base,
      evalBefore: whitePov(beforeMover, m.color),
      evalAfter: whitePov(afterMover, m.color),
      winLoss, cpLoss: playedIsBest ? 0 : Math.max(0, cpBefore - cpAfter), accuracy: moveAccuracy(winLoss), cls, playedIsBest,
      facts: explainMove(m, before, afterMover, after, cls),
      unevaluated: false,
    });
  });
  return out;
}

export interface SideSummary { moves: number; accuracy: number | null; counts: Record<MoveClass, number>; avgCpLoss: number | null }

export function summarize(reviews: MoveReview[], color: 'w' | 'b'): SideSummary {
  const mine = reviews.filter((r) => r.color === color && !r.unevaluated);
  const counts: Record<MoveClass, number> = { best: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 };
  for (const r of mine) counts[r.cls]++;
  const n = mine.length;
  return {
    moves: n,
    accuracy: n ? mine.reduce((a, r) => a + r.accuracy, 0) / n : null,
    counts,
    avgCpLoss: n ? mine.reduce((a, r) => a + r.cpLoss, 0) / n : null,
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
    if (r.cls !== 'mistake' && r.cls !== 'blunder' && r.cls !== 'inaccuracy') return;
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
