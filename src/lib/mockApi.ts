/**
 * UI-TEST ONLY — NOT AN ENGINE.
 *
 * Installed only when the renderer is built with `--mode uitest` (see `npm run ui:mock`) so layout screenshots can be
 * taken in a plain browser, where the Electron preload bridge does not exist. It never runs in the packaged app:
 * `ensureApi()` imports it only for that build mode, and a test checks that production bundles do not contain it.
 * It produces NO evaluations: analyses never complete and no lines are returned, so nothing here can be mistaken for Stockfish output.
 */
import { defaultSettings } from '../../shared/settings';
import type { CvaApi } from '../../shared/ipc';
import type { AppSettings, CaptureSource, EngineStatus, HistoryEntry, UpdateEvent } from '../../shared/types';

interface MockCapture { sources?: CaptureSource[]; state?: 'ok' | 'gone' | 'minimized'; frameB64?: string; width?: number; height?: number }
const mockCapture = (): MockCapture => (window as unknown as { __cvaMock?: MockCapture }).__cvaMock ?? {};

export function installMockApi(): void {
  let settings: AppSettings = defaultSettings(8);
  let history: HistoryEntry[] = [];
  const status: EngineStatus = { state: 'ready', name: 'UI TEST — no engine', kind: 'bundled-lite', maxThreads: 8, message: 'UI-TEST ONLY — NOT AN ENGINE' };
  const noop = () => () => undefined;
  const bridge = (window as unknown as { __cvaBridge?: string }).__cvaBridge ?? null;
  const api: CvaApi = {
    app: { info: async () => ({ name: 'Chess Vision AI', version: '0.0.0-uitest', repositoryUrl: 'https://github.com/OWNER/chessercool', platform: 'uitest', userDataDir: '(none)', packaged: false, updaterConfigured: false, portable: !!(window as unknown as { __cvaUpdater?: { portable?: boolean } }).__cvaUpdater?.portable, portablePath: (window as unknown as { __cvaUpdater?: { portable?: boolean; blocked?: string } }).__cvaUpdater?.portable && !(window as unknown as { __cvaUpdater?: { blocked?: string } }).__cvaUpdater?.blocked ? 'C:\\Users\\you\\Documents\\ChessVisionAI-1.0.0-portable.exe' : null }), openExternal: async () => false, openLogFolder: async () => undefined },
    settings: {
      get: async () => settings,
      update: async (patch) => { settings = JSON.parse(JSON.stringify({ ...settings, ...Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, { ...(settings as unknown as Record<string, object>)[k], ...(v as object) }])) })) as AppSettings; return settings; },
      reset: async () => { settings = defaultSettings(8); return settings; },
    },
    // Without a bridge nothing is ever evaluated. With `window.__cvaBridge` (scripts/uiBridge.ts) requests go to the REAL Stockfish.
    engine: bridge ? bridged(bridge, () => status) : {
      status: async () => status, start: async () => status, restart: async () => status,
      analyze: async () => 0, stop: async () => undefined, chooseExecutable: async () => null, useBundled: async () => status,
      onStatus: noop, onUpdate: noop, onResult: noop,
    },
    files: { openPgn: async () => null, savePgn: async () => false, openImage: async () => null },
    // Capture fixtures are injected by the UI test as window.__cvaMock (fake sources + a rendered screenshot). No real capture happens.
    capture: {
      listSources: async () => mockCapture().sources ?? [],
      grab: async (req) => {
        const m = mockCapture();
        if (m.state === 'gone' || !(m.sources ?? []).some((x) => x.id === req.sourceId)) throw new Error("Error invoking remote method 'capture:grab': Error: [gone] The window no longer exists.");
        if (m.state === 'minimized') throw new Error("Error invoking remote method 'capture:grab': Error: [minimized] The window is minimised.");
        if (!m.frameB64) throw new Error('UI-TEST ONLY: no fixture frame');
        const bin = atob(m.frameB64); const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return { name: 'fixture', bytes, width: m.width ?? 1280, height: m.height ?? 800, capturedAt: Date.now() };
      },
    },
    history: {
      list: async () => history,
      add: async (e) => { const h = { ...e, id: history.length + 1, createdAt: new Date().toISOString() }; history = [h, ...history]; return h; },
      remove: async (id) => { history = history.filter((h) => h.id !== id); },
      clear: async () => { history = []; },
    },
    templates: { load: async () => null, save: async () => undefined, clear: async () => undefined },
    updater: mockUpdater(),
  };
  (window as unknown as { cva: CvaApi }).cva = api;
}

/** Forwards engine calls to scripts/uiBridge.ts (real Stockfish) over HTTP + server-sent events. UI-test builds only. */
function bridged(base: string, fallback: () => EngineStatus): CvaApi['engine'] {
  const listeners = { status: new Set<(v: never) => void>(), update: new Set<(v: never) => void>(), result: new Set<(v: never) => void>() };
  let last: EngineStatus | null = null;
  const es = new EventSource(`${base}/events`);
  for (const k of ['status', 'update', 'result'] as const) {
    es.addEventListener(k, (e) => { const v = JSON.parse((e as MessageEvent).data); if (k === 'status') last = v; listeners[k].forEach((f) => f(v as never)); });
  }
  const sub = <T,>(k: keyof typeof listeners) => (cb: (v: T) => void) => { listeners[k].add(cb as never); return () => { listeners[k].delete(cb as never); }; };
  const post = async (path: string, body?: unknown) => { const r = await fetch(`${base}${path}`, { method: 'POST', body: JSON.stringify(body ?? {}) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error ?? 'bridge error'); return j; };
  const st = async () => last ?? ((await (await fetch(`${base}/status`)).json()) as EngineStatus) ?? fallback();
  return {
    status: st, start: st, restart: st, useBundled: st, chooseExecutable: async () => null,
    analyze: async (req) => (await post('/analyze', req)).id as number,
    stop: async () => { await post('/stop'); },
    onStatus: sub('status'), onUpdate: sub('update'), onResult: sub('result'),
  };
}

/**
 * UI-test updater: plays a scripted sequence of updater events defined by `window.__cvaUpdater` ({ latest, failDownload }) so the
 * Settings panel can be checked in a browser. Nothing is downloaded or installed.
 */
function mockUpdater(): CvaApi['updater'] {
  type Cfg = { latest?: string; failDownload?: boolean; portable?: boolean; blocked?: string; badSha?: boolean };
  const cfg = () => (window as unknown as { __cvaUpdater?: Cfg }).__cvaUpdater;
  const subs = new Set<(e: UpdateEvent) => void>();
  const emit = (e: UpdateEvent) => subs.forEach((f) => f(e));
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const SHA = 'ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12';
  const SIZE = 104_857_600;
  let failedOnce = false;
  return {
    check: async () => {
      const c = cfg(); emit({ type: 'checking' }); await wait(150);
      if (c?.latest) {
        emit(c.portable
          ? { type: 'available', version: c.latest, currentVersion: '0.0.0-uitest', releaseNotes: '## What is new\n- Faster analysis\n- Fixed capture', releaseDate: '2026-12-01T10:00:00.000Z', size: SIZE, sha256: SHA, blocked: c.blocked }
          : { type: 'available', version: c.latest, currentVersion: '0.0.0-uitest', releaseNotes: 'UI test notes' });
      } else emit({ type: 'not-available', currentVersion: '0.0.0-uitest' });
    },
    download: async () => {
      const c = cfg();
      for (const p of [20, 60]) { emit({ type: 'progress', percent: p, bytesPerSecond: 2_500_000, transferred: Math.round(SIZE * p / 100), total: SIZE }); await wait(150); }
      if (c?.failDownload && !failedOnce) { failedOnce = true; emit({ type: 'error', message: 'Could not reach GitHub. Check your internet connection and try again.' }); return; }
      if (c?.badSha) { emit({ type: 'verifying' }); await wait(150); emit({ type: 'error', code: 'checksum-mismatch', message: 'The downloaded file does not match its SHA-256 checksum and was deleted. Nothing was installed.' }); return; }
      if (c?.portable) { emit({ type: 'verifying' }); await wait(200); }
      emit({ type: 'downloaded', version: c?.latest ?? '0.0.0', sha256: c?.portable ? SHA : undefined, size: c?.portable ? SIZE : undefined });
    },
    install: async () => { if (cfg()?.portable) emit({ type: 'applying', version: cfg()?.latest ?? '0.0.0' }); return true; },
    restart: async () => true,
    history: async () => [{ version: '0.9.0', from: '0.8.0', at: '2026-01-01T00:00:00Z', outcome: 'installed' }, { version: '1.0.0', from: '0.9.0', at: '2026-02-01T00:00:00Z', outcome: 'failed', note: 'The app is still on 0.9.0; the installer did not finish. Your settings and history were not touched.' }],
    onEvent: (cb) => { subs.add(cb); return () => { subs.delete(cb); }; },
  };
}
