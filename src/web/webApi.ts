import { EngineManager, type EngineLaunch } from '../../electron/engine/EngineManager';
import { checkCaptureSource } from '../../shared/captureGuard';
import { CaptureError, browserName, isBrowserTitle, mentionsChessCom, pageTitle } from '../../shared/capture';
import { analysisRequestSchema, historyAddSchema, isAllowedExternalUrl, templateSetSchema, type CvaApi } from '../../shared/ipc';
import { applyPatch, parseSettings } from '../../shared/settings';
import type { AnalysisResult, AnalysisUpdate, AppSettings, CaptureSource, EngineStatus, HistoryEntry } from '../../shared/types';
import type { SerializedTemplateSet } from '../../shared/vision/classify';
import type { UpdateHistoryEntry } from '../../shared/updateHistory';
import { WorkerTransport } from './workerTransport';

declare const __APP_VERSION__: string;
declare const __REPO_URL__: string;

const ENGINE_URL = `${import.meta.env.BASE_URL}engine/stockfish-19-lite-single.js`;
const KEY = { settings: 'cva.settings', history: 'cva.history', templates: 'cva.templates' } as const;

// ---------------------------------------------------------------- browser storage (settings, history, learned piece styles)

function read<T>(key: string): T | undefined {
  try { const v = localStorage.getItem(key); return v ? (JSON.parse(v) as T) : undefined; } catch { return undefined; }
}
function write(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { throw new Error('The browser refused to store the data (storage full or disabled).'); }
}

function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

// ---------------------------------------------------------------- live capture of a shared browser tab/window

interface Shared { id: string; label: string; surface: string; stream: MediaStream; video: HTMLVideoElement; thumb: string }
let shared: Shared | null = null;
let shareSeq = 1;

function stopShare(): void {
  if (!shared) return;
  shared.stream.getTracks().forEach((t) => t.stop());
  shared.video.srcObject = null;
  shared = null;
}

function frameToPng(video: HTMLVideoElement, maxW: number): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const scale = Math.min(1, maxW / Math.max(1, video.videoWidth));
  const w = Math.max(2, Math.round(video.videoWidth * scale)), h = Math.max(2, Math.round(video.videoHeight * scale));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d')!.drawImage(video, 0, 0, w, h);
  return new Promise((resolve, reject) => c.toBlob(async (b) => {
    if (!b) return reject(new Error('The frame could not be encoded.'));
    resolve({ bytes: new Uint8Array(await b.arrayBuffer()), width: w, height: h });
  }, 'image/png'));
}

function describe(s: Shared): CaptureSource {
  if (s.surface === 'monitor') {
    return { id: s.id, name: s.label, kind: 'screen', thumbnail: s.thumb, isBrowser: false, browser: null, page: s.label, warning: null, hint: 'A whole display cannot be checked as an analysis page. Share the browser tab or window instead.' };
  }
  const g = checkCaptureSource(s.label, true);
  const readable = !/^(web-contents-media-stream|window|screen|tab):/i.test(s.label);
  return {
    id: s.id, name: s.label, kind: 'window', thumbnail: s.thumb, isBrowser: isBrowserTitle(s.label) || s.surface === 'browser', browser: browserName(s.label), page: pageTitle(s.label),
    hint: g.allowed ? null : readable ? g.reason : 'Your browser did not reveal the title of the shared tab, so it cannot be checked as an analysis page. Live capture is refused here; use "Upload screenshot" (or paste with Ctrl+V) for a position instead.',
    warning: g.allowed && !mentionsChessCom(s.label) ? 'The page title does not mention Chess.com; recognition can still work if a standard board is shown.' : null,
  };
}

// ---------------------------------------------------------------- the API

export function installWebApi(): void {
  const cpu = Math.max(1, navigator.hardwareConcurrency || 4);
  let settings: AppSettings = parseSettings(read(KEY.settings), cpu);
  const listeners = { status: new Set<(s: EngineStatus) => void>(), update: new Set<(u: AnalysisUpdate) => void>(), result: new Set<(r: AnalysisResult) => void>() };

  const manager = new EngineManager({ factory: () => new WorkerTransport(ENGINE_URL), startTimeoutMs: 60_000 });
  manager.on('status', (s: EngineStatus) => listeners.status.forEach((cb) => cb(webStatus(s))));
  manager.on('update', (u: AnalysisUpdate) => listeners.update.forEach((cb) => cb(u)));
  manager.on('result', (r: AnalysisResult) => listeners.result.forEach((cb) => cb(r)));

  const launch: EngineLaunch = {
    spec: { command: ENGINE_URL, args: [] }, kind: 'bundled-lite', label: 'Stockfish 19 (lite NNUE, runs in your browser)', path: ENGINE_URL,
  };
  const webStatus = (s: EngineStatus): EngineStatus => ({ ...s, maxThreads: 1, threads: 1, path: 'Stockfish 19 in your browser (WebAssembly)', integrity: 'unchecked' });
  const configure = () => manager.configure({ threads: 1, hashMb: Math.min(64, settings.engine.hashMb) });
  let starting: Promise<EngineStatus> | null = null;
  const start = () => (starting ??= (async () => { configure(); return webStatus(await manager.start(launch)); })().finally(() => { starting = null; }));

  const api: CvaApi = {
    app: {
      info: async () => ({
        name: 'Chess Vision AI', version: __APP_VERSION__, repositoryUrl: __REPO_URL__, platform: 'web', userDataDir: 'This browser (local storage on this device)',
        packaged: true, updaterConfigured: false, web: true,
      }),
      openExternal: async (url) => {
        if (!isAllowedExternalUrl(url, __REPO_URL__)) return false;
        window.open(url, '_blank', 'noopener,noreferrer'); return true;
      },
      openLogFolder: async () => undefined,
    },
    settings: {
      get: async () => settings,
      update: async (patch) => { settings = applyPatch(settings, patch, cpu); write(KEY.settings, settings); return settings; },
      reset: async () => { settings = parseSettings(undefined, cpu); write(KEY.settings, settings); return settings; },
    },
    engine: {
      status: async () => webStatus(manager.status()),
      start, restart: async () => { configure(); return webStatus(await manager.restart()); },
      analyze: async (req) => { const r = analysisRequestSchema.parse(req); configure(); return manager.analyze(r); },
      stop: async () => manager.stop(),
      chooseExecutable: async () => { throw new Error('Custom engines are only available in the Windows app.'); },
      useBundled: start,
      onStatus: (cb) => { listeners.status.add(cb); return () => listeners.status.delete(cb); },
      onUpdate: (cb) => { listeners.update.add(cb); return () => listeners.update.delete(cb); },
      onResult: (cb) => { listeners.result.add(cb); return () => listeners.result.delete(cb); },
    },
    files: {
      openPgn: async () => { const f = await pickFile('.pgn,.txt,text/plain'); return f ? { name: f.name, text: await f.text() } : null; },
      savePgn: async (text, suggestedName) => {
        const a = document.createElement('a'); const url = URL.createObjectURL(new Blob([text], { type: 'application/x-chess-pgn' }));
        a.href = url; a.download = suggestedName; a.click(); setTimeout(() => URL.revokeObjectURL(url), 5000); return true;
      },
      openImage: async () => { const f = await pickFile('image/*'); return f ? { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) } : null; },
    },
    capture: {
      listSources: async () => (shared ? [describe(shared)] : []),
      pick: async () => {
        if (!navigator.mediaDevices?.getDisplayMedia) throw new CaptureError('permission', 'This browser cannot share a tab or window. Use a desktop browser such as Chrome or Edge, or upload a screenshot.');
        let stream: MediaStream;
        try { stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5 }, audio: false }); }
        catch (e) { if ((e as DOMException).name === 'NotAllowedError') return shared ? describe(shared) : null; throw new CaptureError('permission', `The browser did not allow sharing (${(e as Error).message}).`); }
        stopShare();
        const track = stream.getVideoTracks()[0]!;
        const video = document.createElement('video'); video.muted = true; video.playsInline = true; video.srcObject = stream;
        await video.play().catch(() => undefined);
        await new Promise<void>((r) => { if (video.videoWidth > 0) r(); else video.onloadeddata = () => r(); });
        let thumb = '';
        try { const f = await frameToPng(video, 240); thumb = URL.createObjectURL(new Blob([f.bytes as BlobPart], { type: 'image/png' })); } catch { /* the list works without a thumbnail */ }
        const s: Shared = { id: `window:${shareSeq++}:0`, label: track.label, surface: String(track.getSettings().displaySurface ?? ''), stream, video, thumb };
        track.onended = () => { if (shared === s) shared = null; };
        shared = s;
        return describe(s);
      },
      grab: async ({ sourceId, attested }) => {
        if (!shared || shared.id !== sourceId) throw new CaptureError('gone', 'That tab or window is no longer shared. Click "Share a tab or window" again.');
        if (shared.surface === 'monitor') throw new CaptureError('screen', 'Whole-display capture is not supported. Share the browser tab or window itself.');
        const g = checkCaptureSource(shared.label, attested);
        if (!g.allowed) throw new CaptureError('guard', describe(shared).hint ?? g.reason);
        if (!shared.stream.active || shared.video.videoWidth < 2) throw new CaptureError('minimized', 'The shared picture is empty. The tab may be hidden or the sharing has stopped.');
        const f = await frameToPng(shared.video, 1920);
        return { name: shared.label, bytes: f.bytes, width: f.width, height: f.height, capturedAt: Date.now() };
      },
    },
    history: {
      list: async () => (read<HistoryEntry[]>(KEY.history) ?? []).slice(0, 50),
      add: async (e) => {
        const v = historyAddSchema.parse(e);
        const list = read<HistoryEntry[]>(KEY.history) ?? [];
        const entry: HistoryEntry = { id: (list[0]?.id ?? 0) + 1, createdAt: new Date().toISOString(), kind: v.kind, title: v.title, fen: v.fen, pgn: v.pgn ?? null };
        let next = [entry, ...list].slice(0, 50);
        for (;;) { try { write(KEY.history, next); break; } catch (err) { if (next.length <= 1) throw err; next = next.slice(0, Math.floor(next.length / 2)); } }
        return entry;
      },
      remove: async (id) => write(KEY.history, (read<HistoryEntry[]>(KEY.history) ?? []).filter((h) => h.id !== id)),
      clear: async () => localStorage.removeItem(KEY.history),
    },
    templates: {
      load: async () => read<SerializedTemplateSet>(KEY.templates) ?? null,
      save: async (set) => write(KEY.templates, templateSetSchema.parse(set)),
      clear: async () => localStorage.removeItem(KEY.templates),
    },
    updater: {
      check: async () => undefined, download: async () => undefined, install: async () => false,
      history: async (): Promise<UpdateHistoryEntry[]> => [],
      onEvent: (cb) => { setTimeout(() => cb({ type: 'disabled', reason: 'The website is always the newest version. Reload the page to update.' }), 0); return () => undefined; },
    },
  };
  window.cva = api;
  void start().catch(() => undefined); // the desktop app starts its engine at launch; the website does it as soon as the page opens
  window.addEventListener('pagehide', () => { stopShare(); manager.dispose(); });
}
