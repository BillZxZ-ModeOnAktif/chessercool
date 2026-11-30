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
import type { AppSettings, EngineStatus, HistoryEntry } from '../../shared/types';

export function installMockApi(): void {
  let settings: AppSettings = defaultSettings(8);
  let history: HistoryEntry[] = [];
  const status: EngineStatus = { state: 'ready', name: 'UI TEST — no engine', kind: 'bundled-lite', maxThreads: 8, message: 'UI-TEST ONLY — NOT AN ENGINE' };
  const noop = () => () => undefined;
  const api: CvaApi = {
    app: { info: async () => ({ name: 'Chess Vision AI', version: '0.0.0-uitest', repositoryUrl: 'https://github.com/OWNER/chess-vision-ai', platform: 'uitest', userDataDir: '(none)', packaged: false, updaterConfigured: false }), openExternal: async () => false, openLogFolder: async () => undefined },
    settings: {
      get: async () => settings,
      update: async (patch) => { settings = JSON.parse(JSON.stringify({ ...settings, ...Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, { ...(settings as unknown as Record<string, object>)[k], ...(v as object) }])) })) as AppSettings; return settings; },
      reset: async () => { settings = defaultSettings(8); return settings; },
    },
    engine: {
      status: async () => status, start: async () => status, restart: async () => status,
      analyze: async () => 0, stop: async () => undefined, chooseExecutable: async () => null, useBundled: async () => status,
      onStatus: noop, onUpdate: noop, onResult: noop,
    },
    files: { openPgn: async () => null, savePgn: async () => false, openImage: async () => null },
    capture: { listSources: async () => [], grab: async () => { throw new Error('UI-TEST ONLY'); } },
    history: {
      list: async () => history,
      add: async (e) => { const h = { ...e, id: history.length + 1, createdAt: new Date().toISOString() }; history = [h, ...history]; return h; },
      remove: async (id) => { history = history.filter((h) => h.id !== id); },
      clear: async () => { history = []; },
    },
    templates: { load: async () => null, save: async () => undefined, clear: async () => undefined },
    updater: { check: async () => undefined, download: async () => undefined, install: async () => false, onEvent: noop },
  };
  (window as unknown as { cva: CvaApi }).cva = api;
}
