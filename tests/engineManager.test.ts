import { describe, expect, it } from 'vitest';
import { EngineManager, type EngineLaunch } from '../electron/engine/EngineManager';
import { START_FEN } from '../shared/chess/fen';
import type { AnalysisResult, AnalysisUpdate } from '../shared/types';
import { fakeFactory } from './helpers/fakeEngine';

const launch: EngineLaunch = { kind: 'custom', label: 'fake', path: 'fake', spec: { command: 'fake', args: [] } };
const once = <T>(m: EngineManager, ev: string) => new Promise<T>((res) => m.once(ev, res as (v: T) => void));

/**
 * These tests exercise EngineManager's protocol/state-machine logic against a scripted UCI peer (tests/helpers/fakeEngine.ts).
 * They do NOT prove anything about Stockfish itself — tests/engine.real.test.ts does that.
 */
describe('EngineManager (state machine, scripted UCI peer)', () => {
  it('performs the uci/isready handshake before it allows analysis', async () => {
    const { factory } = fakeFactory();
    const m = new EngineManager({ factory });
    expect(() => m.analyze({ fen: START_FEN, depth: 5, multiPv: 1 })).toThrow();
    const st = await m.start(launch);
    expect(st.state).toBe('ready');
    expect(st.name).toBe('FakeUCI 1');
    m.dispose();
  });

  it('stays disabled and reports an error when the engine never answers', async () => {
    const { factory } = fakeFactory({ silent: true });
    const m = new EngineManager({ factory, startTimeoutMs: 80 });
    const st = await m.start(launch);
    expect(st.state).toBe('error');
    expect(st.message).toMatch(/handshake/);
    expect(() => m.analyze({ fen: START_FEN, depth: 5, multiPv: 1 })).toThrow();
    m.dispose();
  });

  it('runs a depth-limited search and reports lines, depth, nodes and the best move', async () => {
    const { factory, engines } = fakeFactory({ searchMs: 60 });
    const m = new EngineManager({ factory, updateIntervalMs: 1 });
    await m.start(launch);
    const updates: AnalysisUpdate[] = [];
    m.on('update', (u) => updates.push(u));
    const done = once<AnalysisResult>(m, 'result');
    m.analyze({ fen: START_FEN, depth: 12, multiPv: 2 });
    const r = await done;
    expect(r.bestMove).toBe('e2e4');
    expect(r.cancelled).toBe(false);
    expect(r.lines.map((l) => l.multipv)).toEqual([1, 2]);
    expect(r.depth).toBeGreaterThan(0);
    expect(r.nodes).toBeGreaterThan(0);
    expect(updates.length).toBeGreaterThan(0);
    const sent = engines[0].lines;
    expect(sent).toContain('setoption name MultiPV value 2');
    expect(sent).toContain(`position fen ${START_FEN}`);
    expect(sent.some((l) => l === 'go depth 12')).toBe(true);
    m.dispose();
  });

  it('cancels a running search and still reports the best move found so far', async () => {
    const { factory } = fakeFactory({ searchMs: 5000 });
    const m = new EngineManager({ factory, updateIntervalMs: 1 });
    await m.start(launch);
    const done = once<AnalysisResult>(m, 'result');
    m.analyze({ fen: START_FEN, multiPv: 1 }); // infinite
    await new Promise((r) => setTimeout(r, 1300));
    m.stop();
    const r = await done;
    expect(r.cancelled).toBe(true);
    expect(r.bestMove).toBe('e2e4');
    m.dispose();
  });

  it('a newer request supersedes a running one and stale output is discarded', async () => {
    const { factory, engines } = fakeFactory({ searchMs: 400 });
    const m = new EngineManager({ factory, updateIntervalMs: 1 });
    await m.start(launch);
    const results: AnalysisResult[] = [];
    m.on('result', (r) => results.push(r));
    const id1 = m.analyze({ fen: START_FEN, depth: 10, multiPv: 1 });
    await new Promise((r) => setTimeout(r, 120));
    const fen2 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    const id2 = m.analyze({ fen: fen2, depth: 10, multiPv: 1 });
    expect(id2).toBeGreaterThan(id1);
    await new Promise((r) => setTimeout(r, 1200));
    expect(results.map((r) => r.searchId)).toEqual([id1, id2]);
    expect(results[0].cancelled).toBe(true);
    expect(results[1].cancelled).toBe(false);
    const sent = engines[0].lines;
    // Exactly one stop, and the second position was sent after the first search ended.
    expect(sent.filter((l) => l === 'stop').length).toBe(1);
    expect(sent.indexOf(`position fen ${fen2}`)).toBeGreaterThan(sent.indexOf('stop'));
    m.dispose();
  });

  it('collapses rapid-fire requests: only the latest queued position is searched', async () => {
    const { factory, engines } = fakeFactory({ searchMs: 100 });
    const m = new EngineManager({ factory, updateIntervalMs: 1 });
    await m.start(launch);
    const f = (n: number) => `4k3/8/8/8/8/8/8/4K3 w - - 0 ${n}`;
    m.analyze({ fen: f(1), depth: 5, multiPv: 1 });
    m.analyze({ fen: f(2), depth: 5, multiPv: 1 });
    m.analyze({ fen: f(3), depth: 5, multiPv: 1 });
    await new Promise((r) => setTimeout(r, 700));
    const positions = engines[0].lines.filter((l) => l.startsWith('position'));
    expect(positions).toEqual([`position fen ${f(3)}`]);
    m.dispose();
  });

  it('rejects invalid FEN without touching the engine', async () => {
    const { factory, engines } = fakeFactory();
    const m = new EngineManager({ factory });
    await m.start(launch);
    expect(() => m.analyze({ fen: 'not a fen', depth: 5, multiPv: 1 })).toThrow(/Invalid position|FEN/);
    expect(() => m.analyze({ fen: '8/8/8/8/8/8/8/8 w - - 0 1', depth: 5, multiPv: 1 })).toThrow(/king/i);
    expect(engines[0].lines.some((l) => l.startsWith('position'))).toBe(false);
    m.dispose();
  });

  it('only sets options the engine advertises, clamped to their range', async () => {
    const { factory, engines } = fakeFactory({ options: ['option name MultiPV type spin default 1 min 1 max 256', 'option name Threads type spin default 1 min 1 max 4'] });
    const m = new EngineManager({ factory });
    await m.start(launch);
    m.configure({ threads: 16, hashMb: 512 });
    const done = once<AnalysisResult>(m, 'result');
    m.analyze({ fen: START_FEN, depth: 3, multiPv: 1 });
    await done;
    const sent = engines[0].lines;
    expect(sent).toContain('setoption name Threads value 4');
    expect(sent.some((l) => l.includes('name Hash'))).toBe(false);
    m.dispose();
  });

  it('survives a crash: reports the interrupted search as cancelled and restarts', async () => {
    const { factory, engines } = fakeFactory({ searchMs: 5000 });
    const m = new EngineManager({ factory, updateIntervalMs: 1 });
    await m.start(launch);
    const done = once<AnalysisResult>(m, 'result');
    m.analyze({ fen: START_FEN, multiPv: 1 });
    await new Promise((r) => setTimeout(r, 1300));
    engines[0].crash();
    const r = await done;
    expect(r.cancelled).toBe(true);
    await new Promise((r2) => setTimeout(r2, 900));
    expect(engines.length).toBe(2);
    expect(m.status().state).toBe('ready');
    m.dispose();
  });

  it('detects a hung search and restarts the engine', async () => {
    const { factory, engines } = fakeFactory({ hangOnGo: true });
    const m = new EngineManager({ factory, stallTimeoutMs: 150 });
    await m.start(launch);
    const done = once<AnalysisResult>(m, 'result');
    m.analyze({ fen: START_FEN, depth: 5, multiPv: 1 });
    const r = await done;
    expect(r.cancelled).toBe(true);
    await new Promise((r2) => setTimeout(r2, 500));
    expect(engines.length).toBeGreaterThanOrEqual(2);
    m.dispose();
  });
});
