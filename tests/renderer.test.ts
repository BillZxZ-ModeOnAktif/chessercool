import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_ORIGIN, mimeFor, resolveAppFile } from '../electron/appProtocol';
import { arrowPath } from '../src/components/Overlay';
import { computeOverlay, currentLines } from '../src/lib/overlay';
import { initialState, reducer, currentFen, type AppState } from '../src/lib/store';
import { createTree } from '../shared/chess/tree';
import { defaultSettings } from '../shared/settings';
import type { AnalysisResult } from '../shared/types';
import { START_FEN } from '../shared/chess/fen';

const root = resolve(__dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

describe('IPC surface', () => {
  const channels = (src: string, re: RegExp) => new Set([...src.matchAll(re)].map((m) => m[1]));

  it('every channel the preload invokes has a main-process handler, and vice versa', () => {
    const pre = channels(read('electron/preload.ts'), /invoke\(\s*'([a-zA-Z]+:[a-zA-Z]+)'/g);
    const main = channels(read('electron/main.ts'), /handle\(\s*'([a-zA-Z]+:[a-zA-Z]+)'/g);
    expect(pre.size).toBeGreaterThan(20);
    expect([...pre].filter((c) => !main.has(c))).toEqual([]);
    expect([...main].filter((c) => !pre.has(c))).toEqual([]);
  });

  it('every event channel the preload listens on is emitted by main', () => {
    const pre = channels(read('electron/preload.ts'), /subscribe\(\s*'([a-zA-Z:]+)'/g);
    const main = channels(read('electron/main.ts'), /send\(\s*'([a-zA-Z:]+)'/g);
    expect(pre.size).toBeGreaterThan(0);
    expect([...pre].filter((c) => !main.has(c))).toEqual([]);
  });

  it('the preload only imports types from the project (a sandboxed preload cannot require local files)', () => {
    const imports = read('electron/preload.ts').split('\n').filter((l) => /^import\s/.test(l));
    for (const l of imports) expect(l.startsWith('import type') || /from 'electron'/.test(l)).toBe(true);
  });
});

describe('app:// protocol', () => {
  const dist = resolve('/srv/app/dist');
  it('serves files inside dist and defaults to index.html', () => {
    expect(resolveAppFile(dist, `${APP_ORIGIN}/`)).toBe(join(dist, 'index.html'));
    expect(resolveAppFile(dist, `${APP_ORIGIN}/assets/a.js`)).toBe(join(dist, 'assets', 'a.js'));
  });
  it('never resolves outside dist, whatever the traversal trick', () => {
    for (const u of [
      `${APP_ORIGIN}/../secret.txt`, `${APP_ORIGIN}/%2e%2e/secret.txt`, `${APP_ORIGIN}/assets/..%2f..%2fsecret`, `${APP_ORIGIN}/assets/..%2F..%2F..%2Fetc/passwd`,
      `${APP_ORIGIN}/..%5csecret`, `${APP_ORIGIN}/assets/%2e%2e%2f%2e%2e%2fsecret`,
    ]) {
      const r = resolveAppFile(dist, u);
      // The URL parser itself collapses plain "../" to the root; encoded separators must be rejected. Either way: inside dist or null.
      expect(r === null || r.startsWith(dist + sep), u).toBe(true);
    }
    expect(resolveAppFile(dist, `${APP_ORIGIN}/assets/..%2f..%2fsecret`)).toBe(join(dist, 'secret')); // clamped to dist, not the parent
    expect(resolveAppFile(dist, `${APP_ORIGIN}/..%5csecret`)).toBeNull();
  });
  it('refuses other hosts, other schemes and malformed input', () => {
    for (const u of ['app://evil/index.html', 'file:///etc/passwd', 'https://example.com/index.html', `${APP_ORIGIN}/%00.js`, 'not a url', `${APP_ORIGIN}/%E0%A4%A`]) {
      expect(resolveAppFile(dist, u), u).toBeNull();
    }
  });
  it('maps extensions to content types', () => {
    expect(mimeFor('x.js')).toContain('javascript');
    expect(mimeFor('x.css')).toContain('css');
    expect(mimeFor('x.unknown')).toBe('application/octet-stream');
  });
});

describe('arrows and overlay', () => {
  it('builds a closed arrow polygon whose tip is at the target square', () => {
    const d = arrowPath([0.5, 7.5], [0.5, 5.5], 0.1);
    expect(d.startsWith('M') && d.endsWith('Z')).toBe(true);
    const pts = [...d.matchAll(/(-?\d+\.\d+),(-?\d+\.\d+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
    expect(pts).toHaveLength(7);
    const ys = pts.map((p) => p[1]);
    expect(Math.min(...ys)).toBeCloseTo(5.6, 1); // tip just inside the target square (centre 5.5 + 0.1 inset)
    expect(Math.max(...ys)).toBeLessThan(7.5);
  });

  function stateWith(lines: Array<{ mp: number; mv: string }>, patch: Partial<AppState> = {}): AppState {
    const result: AnalysisResult = {
      searchId: 1, request: { fen: START_FEN, multiPv: 3 }, depth: 12, nodes: 1, nps: 1, timeMs: 1, cancelled: false, bestMove: lines[0]?.mv ?? null,
      lines: lines.map((l) => ({ multipv: l.mp, depth: 12, score: { kind: 'cp' as const, value: 30 - l.mp * 10 }, pv: [l.mv] })),
    };
    return { ...initialState, ready: true, settings: defaultSettings(4), tree: createTree(START_FEN), analysis: { fen: START_FEN, update: null, result, running: false, fromCache: false, error: null }, ...patch };
  }

  it('draws one arrow per engine line up to the configured count, best move first and coloured differently', () => {
    const s = stateWith([{ mp: 1, mv: 'e2e4' }, { mp: 2, mv: 'd2d4' }, { mp: 3, mv: 'g1f3' }, { mp: 4, mv: 'c2c4' }]);
    const o = computeOverlay(s);
    expect(o.arrows.map((a) => a.from + a.to)).toEqual(['e2e4', 'd2d4', 'g1f3']);
    expect(o.arrows[0].color).toBe(s.settings!.overlay.bestColor);
    expect(o.arrows[1].color).toBe(s.settings!.overlay.altColor);
    s.settings!.overlay.arrowCount = 1;
    expect(computeOverlay(s).arrows).toHaveLength(1);
  });

  it('respects the overlay switches and ignores analysis of a different position', () => {
    const s = stateWith([{ mp: 1, mv: 'e2e4' }]);
    s.settings = { ...s.settings!, overlay: { ...s.settings!.overlay, showArrows: false, showHighlights: false, showThreats: false } };
    expect(computeOverlay(s)).toEqual({ arrows: [], squares: [] });
    const stale = stateWith([{ mp: 1, mv: 'e2e4' }], { nodeId: 0 });
    stale.analysis.result!.request.fen = '8/8/8/8/8/8/8/K6k w - - 0 1';
    expect(currentLines(stale)).toEqual([]);
  });

  it('shows only the selected line when one is chosen', () => {
    const s = stateWith([{ mp: 1, mv: 'e2e4' }, { mp: 2, mv: 'd2d4' }], { selectedLine: 2 });
    expect(computeOverlay(s).arrows.map((a) => a.from + a.to)).toEqual(['d2d4']);
  });

  it('only draws a threat arrow for the position it was computed for', () => {
    const s = stateWith([], { threat: { fen: START_FEN, move: 'd7d5', score: { kind: 'cp', value: 10 }, pv: ['d7d5'] } });
    expect(computeOverlay(s).arrows).toHaveLength(1);
    const other = { ...s, threat: { ...s.threat!, fen: '8/8/8/8/8/8/8/K6k w - - 0 1' } };
    expect(computeOverlay(other).arrows).toHaveLength(0);
  });
});

describe('store reducer', () => {
  it('plays moves into the tree, navigates, branches and deletes variations', () => {
    let s: AppState = { ...initialState, ready: true, settings: defaultSettings(4) };
    s = reducer(s, { type: 'playMove', from: 'e2', to: 'e4' });
    s = reducer(s, { type: 'playMove', from: 'e7', to: 'e5' });
    expect(currentFen(s).split(' ')[1]).toBe('w');
    s = reducer(s, { type: 'goto', nodeId: 1 });
    s = reducer(s, { type: 'playMove', from: 'c7', to: 'c5' });
    expect(s.tree.nodes[1].children).toHaveLength(2);
    const branch = s.nodeId;
    s = reducer(s, { type: 'deleteNode', nodeId: branch });
    expect(s.tree.nodes[1].children).toHaveLength(1);
    expect(s.nodeId).toBe(1);
  });
  it('ignores illegal moves and unknown nodes', () => {
    const s: AppState = { ...initialState, ready: true, settings: defaultSettings(4) };
    expect(reducer(s, { type: 'playMove', from: 'e2', to: 'e5' })).toBe(s);
    expect(reducer(s, { type: 'goto', nodeId: 999 })).toBe(s);
  });
  it('drops results for a position that is no longer shown', () => {
    let s: AppState = { ...initialState, ready: true, settings: defaultSettings(4) };
    s = reducer(s, { type: 'analysisStart', fen: START_FEN });
    const r = { searchId: 1, request: { fen: 'other', multiPv: 1 }, lines: [], depth: 1, nodes: 1, nps: 1, timeMs: 1, bestMove: null, cancelled: false } as AnalysisResult;
    expect(reducer(s, { type: 'analysisResult', result: r }).analysis.result).toBeNull();
  });
});

describe('production bundle', () => {
  it('does not contain the UI-test stand-in and does ship the vision worker', () => {
    const out = mkdtempSync(join(tmpdir(), 'cva-dist-'));
    try {
      execFileSync(process.execPath, [join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--outDir', out, '--emptyOutDir'], { cwd: root, stdio: 'pipe', env: { ...process.env, NODE_ENV: 'production' } });
      const files: string[] = [];
      const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else files.push(p); } };
      walk(out);
      const code = files.filter((f) => /\.(js|html|css)$/.test(f));
      expect(files.some((f) => /visionWorker.*\.js$/.test(f))).toBe(true);
      for (const f of code) {
        const text = readFileSync(f, 'utf8');
        expect(text.includes('UI-TEST ONLY'), f).toBe(false);
        expect(text.includes('installMockApi'), f).toBe(false);
      }
      expect(files.some((f) => /mockApi/.test(f))).toBe(false);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 90_000);
});

import { initialUpdateInfo, reduceUpdateInfo } from '../src/lib/store';
describe('update panel state', () => {
  it('follows a check → available → download → downloaded sequence', () => {
    let u = initialUpdateInfo;
    expect(u.status).toBe('never');
    u = reduceUpdateInfo(u, { type: 'checking' }, 1);
    expect(u.status).toBe('checking');
    u = reduceUpdateInfo(u, { type: 'available', version: '1.1.0', currentVersion: '1.0.0', releaseNotes: 'n' }, 2);
    expect(u).toMatchObject({ status: 'available', latest: '1.1.0', notes: 'n', checkedAt: 2 });
    u = reduceUpdateInfo(u, { type: 'progress', percent: 42, bytesPerSecond: 1, transferred: 42, total: 100 });
    expect(u).toMatchObject({ status: 'downloading', percent: 42 });
    u = reduceUpdateInfo(u, { type: 'downloaded', version: '1.1.0' });
    expect(u).toMatchObject({ status: 'downloaded', latest: '1.1.0', percent: 100 });
  });
  it('keeps the offered version after a failed download so it can be retried, and reports up-to-date as latest = current', () => {
    let u = reduceUpdateInfo(initialUpdateInfo, { type: 'available', version: '1.1.0', currentVersion: '1.0.0' }, 1);
    u = reduceUpdateInfo(u, { type: 'error', message: 'offline' }, 2);
    expect(u).toMatchObject({ status: 'error', latest: '1.1.0', error: 'offline' });
    u = reduceUpdateInfo(initialUpdateInfo, { type: 'not-available', currentVersion: '1.0.0' }, 3);
    expect(u).toMatchObject({ status: 'uptodate', latest: '1.0.0' });
  });
  it('does not lose the update state when the banner is dismissed', () => {
    let s = reducer(initialState, { type: 'updateEvent', event: { type: 'available', version: '1.1.0', currentVersion: '1.0.0' } });
    s = reducer(s, { type: 'updateEvent', event: null });
    expect(s.updateEvent).toBeNull();
    expect(s.updateInfo.status).toBe('available');
  });
});
