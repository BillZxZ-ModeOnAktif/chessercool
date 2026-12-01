/**
 * Preload script (sandboxed, context-isolated). It must stay a single self-contained file: sandboxed preloads
 * cannot `require` local modules. Only `import type` is allowed from the project (erased at compile time).
 * The renderer gets a narrow, typed API on `window.cva`; it never sees ipcRenderer or Node.
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { CvaApi } from '../shared/ipc';

const invoke = <T>(channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args) as Promise<T>;

function subscribe<T>(channel: string, cb: (v: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, v: T) => cb(v);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const api: CvaApi = {
  app: {
    info: () => invoke('app:info'),
    openExternal: (url) => invoke('app:openExternal', url),
    openLogFolder: () => invoke('app:openLogFolder'),
  },
  settings: {
    get: () => invoke('settings:get'),
    update: (patch) => invoke('settings:update', patch),
    reset: () => invoke('settings:reset'),
  },
  engine: {
    status: () => invoke('engine:status'),
    start: () => invoke('engine:start'),
    restart: () => invoke('engine:restart'),
    analyze: (req) => invoke('engine:analyze', req),
    stop: () => invoke('engine:stop'),
    chooseExecutable: () => invoke('engine:chooseExecutable'),
    useBundled: () => invoke('engine:useBundled'),
    onStatus: (cb) => subscribe('engine:status:event', cb),
    onUpdate: (cb) => subscribe('engine:update:event', cb),
    onResult: (cb) => subscribe('engine:result:event', cb),
  },
  files: {
    openPgn: () => invoke('files:openPgn'),
    savePgn: (text, suggestedName) => invoke('files:savePgn', { text, suggestedName }),
    openImage: () => invoke('files:openImage'),
  },
  capture: {
    listSources: () => invoke('capture:listSources'),
    grab: (req) => invoke('capture:grab', req),
  },
  history: {
    list: () => invoke('history:list'),
    add: (e) => invoke('history:add', e),
    remove: (id) => invoke('history:remove', id),
    clear: () => invoke('history:clear'),
  },
  templates: {
    load: () => invoke('templates:load'),
    save: (set) => invoke('templates:save', set),
    clear: () => invoke('templates:clear'),
  },
  updater: {
    check: () => invoke('updater:check'),
    download: () => invoke('updater:download'),
    install: () => invoke('updater:install'),
    restart: () => invoke('updater:restart'),
    history: () => invoke('updater:history'),
    onEvent: (cb) => subscribe('updater:event', cb),
  },
};

contextBridge.exposeInMainWorld('cva', api);
