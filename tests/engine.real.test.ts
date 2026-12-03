import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { EngineManager } from '../electron/engine/EngineManager';
import { resolveLaunchCandidates, verifyBundledEngine, FULL_ENTRY, LITE_ENTRY } from '../electron/engine/locate';
import { processTransportFactory } from '../electron/engine/transport';
import { START_FEN } from '../shared/chess/fen';
import { applyUci } from '../shared/chess/position';
import type { AnalysisResult } from '../shared/types';
import { Chess } from 'chess.js';
import { evalFromLines, reviewGame, summarize, type PositionEval } from '../shared/review';

/**
 * Tests against the REAL bundled Stockfish 19 (WASM) over UCI.
 * Opt-in: `npm run test:real-engine` (sets CVA_REAL_ENGINE=1). CI runs it on every push and before every release.
 * No scripted output is involved: every assertion is on what the engine actually printed.
 */
const enabled = process.env.CVA_REAL_ENGINE === '1';
const engineDir = join(__dirname, '..', 'resources', 'engine');
const d = enabled ? describe : describe.skip;

const run = (m: EngineManager, req: Parameters<EngineManager['analyze']>[0]) =>
  new Promise<AnalysisResult>((resolve) => { m.once('result', resolve); m.analyze(req); });

d('real Stockfish 19 via UCI', () => {
  it('bundled engine files match their manifest', async () => {
    const r = await verifyBundledEngine(engineDir, [FULL_ENTRY, LITE_ENTRY]);
    expect(r.status, r.detail).toBe('verified');
  });

  it('completes the UCI handshake and identifies as Stockfish', async () => {
    const { candidates } = await resolveLaunchCandidates({ engineDir, nodeExecutable: process.execPath, preferLite: true });
    expect(candidates.length).toBeGreaterThan(0);
    const m = new EngineManager({ factory: processTransportFactory });
    const st = await m.start(candidates[0]);
    expect(st.state).toBe('ready');
    expect(st.name).toMatch(/stockfish/i);
    m.dispose();
  }, 120_000);

  it('analyses the start position: legal best move, depth reached, MultiPV lines, nodes', async () => {
    const { candidates } = await resolveLaunchCandidates({ engineDir, nodeExecutable: process.execPath, preferLite: true });
    const m = new EngineManager({ factory: processTransportFactory });
    await m.start(candidates[0]);
    const r = await run(m, { fen: START_FEN, depth: 10, multiPv: 3 });
    expect(r.cancelled).toBe(false);
    expect(r.bestMove).toBeTruthy();
    expect(applyUci(START_FEN, r.bestMove!)).not.toBeNull();
    expect(r.lines.length).toBe(3);
    expect(r.lines.map((l) => l.multipv)).toEqual([1, 2, 3]);
    expect(r.depth).toBeGreaterThanOrEqual(10);
    expect(r.nodes).toBeGreaterThan(1000);
    // Best line first: line 1's score is not worse than line 3's (both from the side to move).
    const v = (l: AnalysisResult['lines'][number]) => (l.score.kind === 'cp' ? l.score.value : 100000);
    expect(v(r.lines[0])).toBeGreaterThanOrEqual(v(r.lines[2]));
    for (const l of r.lines) expect(applyUci(START_FEN, l.pv[0])).not.toBeNull();
    m.dispose();
  }, 180_000);

  it('finds a mate in one and reports it as a mate score', async () => {
    const { candidates } = await resolveLaunchCandidates({ engineDir, nodeExecutable: process.execPath, preferLite: true });
    const m = new EngineManager({ factory: processTransportFactory });
    await m.start(candidates[0]);
    const fen = '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1'; // Ra8#
    const r = await run(m, { fen, depth: 8, multiPv: 1 });
    expect(r.bestMove).toBe('a1a8');
    expect(r.lines[0].score).toEqual({ kind: 'mate', value: 1 });
    m.dispose();
  }, 180_000);

  it('cancels an infinite search and still returns a legal best move', async () => {
    const { candidates } = await resolveLaunchCandidates({ engineDir, nodeExecutable: process.execPath, preferLite: true });
    const m = new EngineManager({ factory: processTransportFactory });
    await m.start(candidates[0]);
    const p = new Promise<AnalysisResult>((resolve) => m.once('result', resolve));
    m.analyze({ fen: START_FEN, multiPv: 1 });
    await new Promise((r) => setTimeout(r, 2500));
    m.stop();
    const r = await p;
    expect(r.cancelled).toBe(true);
    expect(r.bestMove).toBeTruthy();
    m.dispose();
  }, 180_000);

  it('respects a fixed thinking time', async () => {
    const { candidates } = await resolveLaunchCandidates({ engineDir, nodeExecutable: process.execPath, preferLite: true });
    const m = new EngineManager({ factory: processTransportFactory });
    await m.start(candidates[0]);
    const t0 = Date.now();
    const r = await run(m, { fen: START_FEN, movetimeMs: 700, multiPv: 1 });
    const elapsed = Date.now() - t0;
    expect(r.bestMove).toBeTruthy();
    expect(elapsed).toBeLessThan(8000);
    m.dispose();
  }, 180_000);
  it('advertises the strength options the presets rely on, and applies them without error', async () => {
    const { candidates } = await resolveLaunchCandidates({ engineDir, nodeExecutable: process.execPath, preferLite: true });
    const m = new EngineManager({ factory: processTransportFactory });
    const st = await m.start(candidates[0]);
    expect(st.capabilities?.limitStrength, 'UCI_LimitStrength').toBe(true);
    expect(st.capabilities?.elo, 'UCI_Elo').not.toBeNull();
    expect(st.capabilities?.skillLevel, 'Skill Level').not.toBeNull();
    const weak = await run(m, { fen: START_FEN, movetimeMs: 150, multiPv: 1, strength: { elo: 1500, skill: 4 } });
    expect(weak.strengthApplied?.mode).toBe('elo');
    expect(weak.bestMove).toMatch(/^[a-h][1-8][a-h][1-8][qrbn]?$/);
    const full = await run(m, { fen: START_FEN, depth: 6, multiPv: 1 });
    expect(full.strengthApplied?.mode).toBe('full');
    m.dispose();
  }, 180_000);
  it('reviews a real game: Fool\'s Mate is a blunder with an allowed mate, and the mating move is best', async () => {
    const { candidates } = await resolveLaunchCandidates({ engineDir, nodeExecutable: process.execPath, preferLite: true });
    const m = new EngineManager({ factory: processTransportFactory });
    await m.start(candidates[0]);
    const c = new Chess();
    const moves = [] as Array<{ nodeId: number; san: string; uci: string; color: 'w' | 'b'; moveNumber: number; fenBefore: string; fenAfter: string }>;
    for (const [i, u] of ['f2f3', 'e7e5', 'g2g4', 'd8h4'].entries()) {
      const fenBefore = c.fen();
      const mv = c.move({ from: u.slice(0, 2), to: u.slice(2, 4) });
      moves.push({ nodeId: i + 1, san: mv.san, uci: u, color: mv.color, moveNumber: Math.floor(i / 2) + 1, fenBefore, fenAfter: c.fen() });
    }
    const fens = [moves[0].fenBefore, ...moves.map((x) => x.fenAfter)];
    const evals: Array<PositionEval | null> = [];
    for (const [i, fen] of fens.entries()) {
      if (i === fens.length - 1) { evals.push(null); continue; } // checkmate: no evaluation
      const r = await run(m, { fen, depth: 10, multiPv: 3 });
      evals.push(evalFromLines(r.lines, r.depth));
    }
    m.dispose();
    const review = reviewGame(moves, evals);
    expect(review[2].san).toBe('g4');
    expect(review[2].cls, JSON.stringify(review[2])).toBe('blunder');
    expect(review[2].facts[0]).toMatchObject({ k: 'allowsMate', n: 1, reply: 'Qh4#' });
    expect(review[3].san).toBe('Qh4#');
    expect(review[3].cls).toBe('best');
    expect(summarize(review, 'b').accuracy).toBeGreaterThan(90);
    expect(summarize(review, 'w').accuracy).toBeLessThan(summarize(review, 'b').accuracy!);
  }, 240_000);
  it('reviews the Opera Game: opening moves are book and Morphy\'s queen sacrifice 16.Qb8+ is Brilliant', async () => {
    const { candidates } = await resolveLaunchCandidates({ engineDir, nodeExecutable: process.execPath, preferLite: true });
    const m = new EngineManager({ factory: processTransportFactory });
    await m.start(candidates[0]);
    const sans = 'e4 e5 Nf3 d6 d4 Bg4 dxe5 Bxf3 Qxf3 dxe5 Bc4 Nf6 Qb3 Qe7 Nc3 c6 Bg5 b5 Nxb5 cxb5 Bxb5+ Nbd7 O-O-O Rd8 Rxd7 Rxd7 Rd1 Qe6 Bxd7+ Nxd7 Qb8+ Nxb8 Rd8#'.split(' ');
    const c = new Chess();
    const moves = [] as Array<{ nodeId: number; san: string; uci: string; color: 'w' | 'b'; moveNumber: number; fenBefore: string; fenAfter: string }>;
    for (const [i, san] of sans.entries()) {
      const fenBefore = c.fen();
      const mv = c.move(san);
      moves.push({ nodeId: i + 1, san: mv.san, uci: mv.from + mv.to + (mv.promotion ?? ''), color: mv.color, moveNumber: Math.floor(i / 2) + 1, fenBefore, fenAfter: c.fen() });
    }
    const fens = [moves[0].fenBefore, ...moves.map((x) => x.fenAfter)];
    const evals: Array<PositionEval | null> = [];
    for (const [i, fen] of fens.entries()) {
      if (i === fens.length - 1) { evals.push(null); continue; }
      const r = await run(m, { fen, depth: 12, multiPv: 3 });
      evals.push(evalFromLines(r.lines, r.depth));
    }
    m.dispose();
    const review = reviewGame(moves, evals);
    expect(review.slice(0, 3).map((r) => r.cls)).toEqual(['book', 'book', 'book']);
    const qb8 = review.find((r) => r.san === 'Qb8+')!;
    expect(qb8.cls, JSON.stringify(qb8)).toBe('brilliant');
    expect(review.find((r) => r.san === 'Rd8#')!.cls).not.toBe('great'); // the mating move is merely best
  }, 300_000);
});
