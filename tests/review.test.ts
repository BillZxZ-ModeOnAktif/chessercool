import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { START_FEN } from '../shared/chess/fen';
import { TRAINING_PRESETS, presetById, strengthFor } from '../shared/training';
import { estimateRating, lineToSan, classifyLoss, gradePractice, moveAccuracy, practiceFrom, reviewGame, scoreToCp, summarize, tacticsFor, winPercent, type PositionEval, type ReviewMoveInput } from '../shared/review';
import type { EngineLine, Score } from '../shared/types';

/** Pure maths and fact-finding. The evaluations below are hand-written inputs, not engine output; real-engine checks live in engine.real.test.ts. */
const cp = (v: number): Score => ({ kind: 'cp', value: v });
const mate = (v: number): Score => ({ kind: 'mate', value: v });
const ev = (...lines: Array<[string, Score]>): PositionEval => ({ depth: 12, lines: lines.map(([uci, score]) => ({ uci, score, pv: [uci] })) });

function movesFrom(ucis: string[], fen = START_FEN): ReviewMoveInput[] {
  const c = new Chess(fen);
  return ucis.map((u, i) => {
    const fenBefore = c.fen();
    const m = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
    return { nodeId: i + 1, san: m.san, uci: u, color: m.color, moveNumber: Math.floor(i / 2) + 1, fenBefore, fenAfter: c.fen() };
  });
}

describe('presets', () => {
  it('has the six requested presets in increasing strength', () => {
    expect(TRAINING_PRESETS.map((p) => p.id)).toEqual(['beginner', 'casual', 'intermediate', 'advanced', 'expert', 'maximum']);
    const elos = TRAINING_PRESETS.filter((p) => p.elo !== null).map((p) => p.elo!);
    expect([...elos].sort((a, b) => a - b)).toEqual(elos);
    for (const p of TRAINING_PRESETS) { expect(p.skill).toBeGreaterThanOrEqual(0); expect(p.skill).toBeLessThanOrEqual(20); expect(p.movetimeMs).toBeGreaterThanOrEqual(100); }
  });
  it('maps Maximum to full strength (no limiter) and others to an Elo + Skill Level fallback', () => {
    expect(strengthFor(presetById('maximum'))).toBeUndefined();
    expect(strengthFor(presetById('advanced'))).toEqual({ elo: 2200, skill: 13 });
    expect(presetById('nope').id).toBe('intermediate');
  });
});

describe('win%, accuracy and classification', () => {
  it('win% is 50 at equality, symmetric and bounded', () => {
    expect(winPercent(0)).toBeCloseTo(50, 5);
    expect(winPercent(300) + winPercent(-300)).toBeCloseTo(100, 5);
    expect(winPercent(5000)).toBeLessThan(100);
    expect(winPercent(100)).toBeGreaterThan(winPercent(50));
  });
  it('accuracy is 100 for no loss and falls as win% is given away', () => {
    expect(moveAccuracy(0)).toBeCloseTo(100, 0);
    expect(moveAccuracy(10)).toBeGreaterThan(moveAccuracy(30));
    expect(moveAccuracy(100)).toBe(0);
  });
  it('classifies by expected points lost with Chess.com\'s published cut-offs (0.02 / 0.05 / 0.10 / 0.20)', () => {
    expect(classifyLoss(0, true)).toBe('best');
    expect(classifyLoss(2, false)).toBe('excellent');
    expect(classifyLoss(2.1, false)).toBe('good');
    expect(classifyLoss(5, false)).toBe('good');
    expect(classifyLoss(5.1, false)).toBe('inaccuracy');
    expect(classifyLoss(10, false)).toBe('inaccuracy');
    expect(classifyLoss(10.1, false)).toBe('mistake');
    expect(classifyLoss(20, false)).toBe('mistake');
    expect(classifyLoss(20.1, false)).toBe('blunder');
    expect(classifyLoss(50, true)).toBe('best');
  });
  it('caps mate scores', () => {
    expect(scoreToCp(mate(3))).toBe(1000);
    expect(scoreToCp(mate(-1))).toBe(-1000);
    expect(scoreToCp(cp(5000))).toBe(1000);
  });
});

describe('reviewGame', () => {
  it('scores a game move by move from supplied evaluations', () => {
    const moves = movesFrom(['e2e4', 'e7e5']);
    const evals = [
      ev(['e2e4', cp(30)], ['d2d4', cp(25)]),
      ev(['e7e5', cp(-30)], ['c7c5', cp(-35)]),
      null,
    ];
    const r = reviewGame(moves, evals);
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ cls: 'book', playedIsBest: true, cpLoss: 0, bestSan: 'e4' });
    expect(r[0].facts[0]).toMatchObject({ k: 'book' });
    expect(r[1].cls).toBe('book');
    expect(summarize(r, 'w').accuracy).toBeCloseTo(100, 0);
  });

  it('flags a blunder that drops a queen and says what the opponent wins', () => {
    // Position: white queen moves to a square where the knight takes it.
    const fen2 = 'rnbqkb1r/pppppppp/5n2/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 1 2';
    const m2 = movesFrom(['d1h5', 'f6h5'], fen2); // 2.Qh5?? Nxh5
    const evals: Array<PositionEval | null> = [
      ev(['b1c3', cp(30)], ['d2d4', cp(25)]), // before 2.Qh5 (white to move)
      ev(['f6h5', cp(900)]),                  // black to move after Qh5: wins the queen
      null,
    ];
    const r = reviewGame(m2, evals);
    expect(r[0].cls).toBe('blunder');
    expect(r[0].winLoss).toBeGreaterThan(30);
    expect(r[0].facts[0]).toMatchObject({ k: 'hangsPiece', piece: 'q', square: 'h5' });
  });

  it('reports a missed mate and an allowed mate', () => {
    // Fool's-mate pattern: after 1.f3 e5 2.g4, Black has Qh4#.
    const moves = movesFrom(['f2f3', 'e7e5', 'g2g4', 'a7a6']);
    const evals: Array<PositionEval | null> = [
      ev(['e2e4', cp(30)]),
      ev(['e7e5', cp(-20)]),
      ev(['e2e4', cp(10)]),
      ev(['d8h4', mate(1)], ['a7a6', cp(-900)]), // black to move, mate in 1 available
      null,
    ];
    const r = reviewGame(moves, evals);
    expect(r[2].cls).toBe('blunder');                       // 2.g4?? allows mate
    expect(r[2].facts[0]).toMatchObject({ k: 'allowsMate', n: 1, reply: 'Qh4#' }); // the opponent's best reply is mate in one
    expect(r[3].facts[0]).toMatchObject({ k: 'missedMate', n: 1, best: 'Qh4#' });
  });

  it('marks moves with no evaluation as unevaluated instead of guessing', () => {
    const r = reviewGame(movesFrom(['e2e4']), [null, null]);
    expect(r[0].unevaluated).toBe(true);
    expect(summarize(r, 'w').accuracy).toBeNull();
  });

  it('uses the same search line for the played move when it is in MultiPV, and the next position otherwise', () => {
    const moves = movesFrom(['d2d4']);
    const inLines = reviewGame(moves, [ev(['e2e4', cp(40)], ['d2d4', cp(35)]), null]);
    expect(inLines[0].cpLoss).toBe(5);
    const viaNext = reviewGame(moves, [ev(['e2e4', cp(40)]), ev(['d7d5', cp(-10)])]); // black to move at -10 => white +10
    expect(viaNext[0].cpLoss).toBe(30);
  });
});

describe('practice positions', () => {
  it('lists the worst errors first and grades answers against the stored best move and near-equal alternatives', () => {
    const moves = movesFrom(['e2e4', 'e7e5', 'd1h5', 'b8c6']);
    const evals: Array<PositionEval | null> = [
      ev(['e2e4', cp(30)]),
      ev(['e7e5', cp(-30)]),
      ev(['g1f3', cp(30)], ['b1c3', cp(28)], ['a2a3', cp(-200)]),
      ev(['g7g6', cp(300)]),   // Black to move after 3.Qh5 and ahead by 300
      ev(['b8c6', cp(300)]),
    ];
    const reviews = reviewGame(moves, evals);
    const pos = practiceFrom(moves, reviews, evals, 'w');
    expect(pos).toHaveLength(1);
    expect(pos[0]).toMatchObject({ bestUci: 'g1f3', bestSan: 'Nf3', playedSan: 'Qh5' });
    expect(pos[0].accept).toEqual(['b1c3']);
    expect(gradePractice(pos[0], 'g1f3')).toBe('best');
    expect(gradePractice(pos[0], 'b1c3')).toBe('good');
    expect(gradePractice(pos[0], 'a2a3')).toBe('wrong');
  });
});

describe('tacticsFor', () => {
  const line = (pv: string[], score: Score, multipv = 1): EngineLine => ({ multipv, depth: 10, score, pv });
  it('reports forced mate, winning captures, checks and only-moves from the lines and the board', () => {
    const fen = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3';
    expect(tacticsFor(fen, [line(['f3f4'], mate(-1))])).toEqual(expect.arrayContaining([{ k: 'matedSoon', n: 1 }]));
    const cap = tacticsFor('4k3/8/8/3q4/8/8/8/3RK3 w - - 0 1', [line(['d1d5'], cp(900))]);
    expect(cap).toEqual(expect.arrayContaining([{ k: 'winsPiece', piece: 'q', san: 'Rxd5' }]));
    const only = tacticsFor(START_FEN, [line(['e2e4'], cp(50), 1), line(['a2a3'], cp(-300), 2)]);
    expect(only).toEqual(expect.arrayContaining([{ k: 'onlyMove', san: 'e4' }]));
    expect(tacticsFor(START_FEN, [])).toEqual([]);
  });
});

describe('Chess.com-style special classes', () => {
  const KK = '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1'; // not in any opening book
  it('book: theory moves from the Lichess opening database, with the opening name', () => {
    const r = reviewGame(movesFrom(['e2e4', 'c7c5', 'g1f3']), [ev(['e2e4', cp(30)]), ev(['c7c5', cp(-30)]), ev(['g1f3', cp(30)]), null]);
    expect(r.map((x) => x.cls)).toEqual(['book', 'book', 'book']);
    const f = r[1].facts[0];
    expect(f).toMatchObject({ k: 'book' });
    expect((f as { name: string | null }).name).toMatch(/Sicilian/);
  });
  it('a non-theory move is not book', () => {
    const r = reviewGame(movesFrom(['e2e4'], KK), [ev(['e2e4', cp(30)]), null]);
    expect(r[0].cls).toBe('best');
  });
  it('brilliant: a best move that gives up a rook the engine does not win back', () => {
    const fen = 'r5k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
    const moves = movesFrom(['d1d8'], fen);
    const before: PositionEval = { depth: 14, lines: [{ uci: 'd1d8', score: cp(80), pv: ['d1d8'] }] };
    const after: PositionEval = { depth: 14, lines: [{ uci: 'a8d8', score: cp(-80), pv: ['a8d8', 'g1f1'] }] };
    const r = reviewGame(moves, [before, after]);
    expect(r[0].cls).toBe('brilliant');
    expect(r[0].facts[0]).toMatchObject({ k: 'sacrifice', piece: 'r' });
  });
  it('a sacrifice that is not the best move is not brilliant, and a sacrifice into a lost position neither', () => {
    const fen = 'r5k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
    const moves = movesFrom(['d1d8'], fen);
    const worse: PositionEval = { depth: 14, lines: [{ uci: 'g1f1', score: cp(300), pv: ['g1f1'] }, { uci: 'd1d8', score: cp(-300), pv: ['d1d8'] }] };
    const after: PositionEval = { depth: 14, lines: [{ uci: 'a8d8', score: cp(300), pv: ['a8d8', 'g1f1'] }] };
    expect(reviewGame(moves, [worse, after])[0].cls).toBe('blunder');
  });
  it('great: the only good move, when every alternative gives away a lot', () => {
    const r = reviewGame(movesFrom(['e2e4'], KK), [ev(['e2e4', cp(200)], ['e1d1', cp(-100)]), null]);
    expect(r[0].cls).toBe('great');
    expect(r[0].facts[0]).toMatchObject({ k: 'onlyGoodMove' });
  });
  it('not great when the alternative is about as good', () => {
    const r = reviewGame(movesFrom(['e2e4'], KK), [ev(['e2e4', cp(200)], ['e1d1', cp(190)]), null]);
    expect(r[0].cls).toBe('best');
  });
  it('miss: failing to punish an opponent error', () => {
    const moves = movesFrom(['e2e4', 'e8e7'], KK);
    const evals: Array<PositionEval | null> = [
      ev(['e1d1', cp(0)], ['e2e4', cp(-300)]),    // White errs (-300 for White)
      ev(['e8d7', cp(300)], ['e8e7', cp(80)]),    // Black was winning (+300) but plays a move worth only +80
      null,
    ];
    const r = reviewGame(moves, evals);
    expect(r[0].cls).toBe('blunder');
    expect(r[1].cls).toBe('miss');
  });
  it('summaries count every class', () => {
    const r = reviewGame(movesFrom(['e2e4'], KK), [ev(['e2e4', cp(30)]), null]);
    expect(Object.keys(summarize(r, 'w').counts).sort()).toEqual(['best', 'blunder', 'book', 'brilliant', 'excellent', 'good', 'great', 'inaccuracy', 'miss', 'mistake']);
  });
});

describe('rating estimate, best line and totals', () => {
  it('estimateRating falls as the average centipawn loss rises, is bounded and never NaN', () => {
    const r = (a: number) => estimateRating(a, 30)!.elo;
    expect(r(10)).toBeGreaterThan(r(40));
    expect(r(40)).toBeGreaterThan(r(120));
    expect(r(0)).toBeLessThanOrEqual(3200);
    expect(r(100000)).toBeGreaterThanOrEqual(100);
    expect(Number.isFinite(r(55))).toBe(true);
  });
  it('estimateRating refuses tiny samples and labels short games as unreliable, with a wider range', () => {
    expect(estimateRating(30, 3)).toBeNull();
    expect(estimateRating(null, 40)).toBeNull();
    expect(estimateRating(Number.NaN, 40)).toBeNull();
    const short = estimateRating(30, 6)!, long = estimateRating(30, 40)!;
    expect(short.reliable).toBe(false); expect(long.reliable).toBe(true);
    expect(short.high - short.low).toBeGreaterThan(long.high - long.low);
    expect(long.low).toBeLessThan(long.elo); expect(long.high).toBeGreaterThan(long.elo);
  });
  it('is not just accuracy times a constant: equal accuracy with different centipawn loss gives different ratings', () => {
    expect(estimateRating(20, 30)!.elo).not.toBe(estimateRating(80, 30)!.elo);
  });
  it('lineToSan converts a UCI line to SAN and stops at the first illegal move', () => {
    expect(lineToSan(START_FEN, ['e2e4', 'e7e5', 'g1f3'], 6)).toEqual(['e4', 'e5', 'Nf3']);
    expect(lineToSan(START_FEN, ['e2e4', 'e2e4', 'g1f3'], 6)).toEqual(['e4']);
    expect(lineToSan(START_FEN, ['e2e4', 'e7e5', 'g1f3'], 2)).toEqual(['e4', 'e5']);
  });
  it('reviewGame carries the engine line, expected points and finite accuracy for every move', () => {
    const KK = '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1';
    const moves = movesFrom(['e2e4', 'e8e7', 'e1d2', 'e7d6'], KK);
    const evals: Array<PositionEval | null> = [
      { depth: 10, lines: [{ uci: 'e2e4', score: cp(20), pv: ['e2e4', 'e8e7', 'e1d2'] }] },
      ev(['e8e7', cp(-20)]), ev(['e1d2', cp(20)]), ev(['e7d6', cp(-20)]), null,
    ];
    const r = reviewGame(moves, evals);
    expect(r).toHaveLength(4);
    expect(r[0].bestLine).toEqual(['e4', 'Ke7', 'Kd2']);
    for (const x of r) { expect(Number.isFinite(x.accuracy)).toBe(true); expect(x.expAfter).toBeGreaterThanOrEqual(0); expect(x.expAfter).toBeLessThanOrEqual(1); }
    const sw = summarize(r, 'w'), sb = summarize(r, 'b');
    expect(sw.moves + sb.moves).toBe(4);
    expect(sw.rating?.elo ?? 0).toBeGreaterThanOrEqual(0);
  });
  it('book moves do not count towards the rating estimate', () => {
    const r = reviewGame(movesFrom(['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5']), [ev(['e2e4', cp(30)]), ev(['e7e5', cp(-30)]), ev(['g1f3', cp(30)]), ev(['b8c6', cp(-30)]), ev(['f1b5', cp(30)]), null]);
    expect(r.every((x) => x.cls === 'book')).toBe(true);
    expect(summarize(r, 'w').rating).toBeNull(); // nothing but theory: no skill information
  });
});
