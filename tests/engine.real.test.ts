import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { EngineManager } from '../electron/engine/EngineManager';
import { resolveLaunchCandidates, verifyBundledEngine, FULL_ENTRY, LITE_ENTRY } from '../electron/engine/locate';
import { processTransportFactory } from '../electron/engine/transport';
import { START_FEN } from '../shared/chess/fen';
import { applyUci } from '../shared/chess/position';
import type { AnalysisResult } from '../shared/types';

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
});
