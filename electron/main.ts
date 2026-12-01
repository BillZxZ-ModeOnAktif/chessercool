import { app, BrowserWindow, desktopCapturer, dialog, ipcMain, Menu, nativeImage, protocol, session, shell, type IpcMainInvokeEvent, type OpenDialogOptions } from 'electron';
import { autoUpdater } from 'electron-updater';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import { basename, join } from 'node:path';
import { z } from 'zod';
import { checkCaptureSource } from '../shared/captureGuard';
import { analysisRequestSchema, captureGrabSchema, historyAddSchema, isAllowedExternalUrl, savePgnSchema, templateSetSchema } from '../shared/ipc';
import type { AppInfo, CaptureFrame, CaptureSource, EngineStatus, UpdateEvent } from '../shared/types';
import repoConfig from '../repo.config.json';
import { APP_ORIGIN, APP_SCHEME, mimeFor, resolveAppFile } from './appProtocol';
import { CaptureError, browserName, isBrowserTitle, mentionsChessCom, pageTitle, parseSourceId } from '../shared/capture';
import { Database } from './db';
import { bundledEngineDir, EngineService } from './engineService';
import { createLogger } from './logger';
import { SettingsStore, TemplateStore, readJson, writeJsonAtomic } from './store';
import { UpdaterService, validateRepo, type UpdaterLike } from './updater';
import { PortableUpdater, type UpdateController } from './portable/PortableUpdater';
import { MARKER_FILE, PLAN_FILE, RESULT_FILE, planSchema, resultSchema } from './portable/helper';
import { locatePortable, type PortableLocation } from './portable/locate';
import { spawnHelper } from './portable/spawnHelper';
import { runSelfTest, runUpdateSelfTest } from './selftest';
import { addEntry, applyHelperFailure, parseUpdateHistory, reconcile, type UpdateHistoryEntry } from '../shared/updateHistory';

// ------------------------------------------------------------------ bootstrap

const isDev = !!process.env.CVA_DEV_URL;
if (process.env.CVA_DISABLE_GPU) app.disableHardwareAcceleration(); // headless CI runners
const userData = app.getPath('userData'); // %APPDATA%\Chess Vision AI — never inside the install directory
const logger = createLogger({ dir: join(userData, 'logs'), level: isDev ? 'debug' : 'info', console: isDev }, 'main');
const repoUrl = `https://github.com/${repoConfig.owner}/${repoConfig.repo}`;

process.on('uncaughtException', (e) => logger.error('uncaughtException', { message: e.message, stack: e.stack }));
process.on('unhandledRejection', (e) => logger.error('unhandledRejection', { message: String(e) }));

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let win: BrowserWindow | null = null;
let settings: SettingsStore;
let db: Database;
let templates: TemplateStore;
let engine: EngineService;
let updater: UpdateController;
/** Set when started from the single-file portable .exe: where that original file is (or why it cannot be found reliably). */
const portableLocation: PortableLocation | null = process.env.PORTABLE_EXECUTABLE_FILE ? locatePortable(process.env) : null;
const updatesDir = join(userData, 'updates');
let updateHistory: UpdateHistoryEntry[] = [];
let helperFailureMessage: string | null = null;

/**
 * Portable self-update, new-version side: once the window has loaded, tell the waiting helper that this version started
 * (the helper then deletes the backup of the old .exe). Without this marker the helper rolls back to the old version.
 */
function confirmUpdateLaunch(): void {
  try {
    const parsed = planSchema.safeParse(readJson(join(updatesDir, PLAN_FILE)));
    if (!parsed.success || parsed.data.mode !== 'replace' || parsed.data.toVersion !== app.getVersion()) return;
    writeJsonAtomic(join(updatesDir, MARKER_FILE), { version: app.getVersion(), pid: process.pid, at: new Date().toISOString() });
    logger.info('update launch confirmed', { version: app.getVersion() });
  } catch (e) { logger.warn('could not confirm update launch', { message: (e as Error).message }); }
}

/** Old-version side after a failed/rolled-back update: read the helper's result, record it, remove leftovers. */
function consumeHelperResult(): string | null {
  const resultFile = join(updatesDir, RESULT_FILE);
  const parsed = resultSchema.safeParse(readJson(resultFile));
  let msg: string | null = null;
  if (parsed.success) {
    const r = parsed.data;
    if (!r.ok && r.mode === 'replace') {
      updateHistory = applyHelperFailure(updateHistory, { from: r.fromVersion, version: r.toVersion, at: r.at, note: r.error ?? 'The update did not complete.' });
      msg = `The update to version ${r.toVersion} did not complete. ${r.error ?? ''} Your settings and history were not touched.`.trim();
    }
    try { rmSync(resultFile, { force: true }); } catch { /* ignore */ }
  }
  // Leftovers of finished updates (downloads, helper copy). Not while a helper may still be running (plan.json present).
  if (!existsSync(join(updatesDir, PLAN_FILE))) {
    try { for (const n of readdirSync(updatesDir)) if (n !== 'helper.log') rmSync(join(updatesDir, n), { recursive: true, force: true }); } catch { /* none, or still locked */ }
  }
  return msg;
}

async function reportHelperFailure(): Promise<void> {
  if (!helperFailureMessage || !win) return;
  const message = helperFailureMessage; helperFailureMessage = null;
  await dialog.showMessageBox(win, { type: 'warning', title: 'Update did not complete', message, buttons: ['OK'] });
}
let updateOffered = '';
let updateDownloading = false;
let updateHistoryFile = '';
const recordUpdate = (e: Omit<UpdateHistoryEntry, 'at' | 'from'>) => {
  updateHistory = addEntry(updateHistory, { ...e, from: app.getVersion(), at: new Date().toISOString() });
  try { writeJsonAtomic(updateHistoryFile, updateHistory); } catch (err) { logger.warn('could not save update history', { message: (err as Error).message }); }
};
let customEnginePath: string | null = null;

const distDir = join(app.getAppPath(), 'dist');
const appUrl = isDev ? process.env.CVA_DEV_URL! : `${APP_ORIGIN}/index.html`;

// Must run before the app is ready: the renderer is served from a private, secure app:// origin (see appProtocol.ts).
protocol.registerSchemesAsPrivileged([{ scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);

function send(channel: string, payload: unknown): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

// ------------------------------------------------------------------ window

function csp(): string {
  const dev = isDev ? ' ws://localhost:5173 http://localhost:5173' : '';
  return [
    "default-src 'self'",
    `script-src 'self'${isDev ? " 'unsafe-inline'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${dev}`,
    "worker-src 'self' blob:",
    "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
  ].join('; ');
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1100, minHeight: 720,
    backgroundColor: '#0e1116', show: false, title: 'Chess Vision AI',
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true,
      allowRunningInsecureContent: false, spellcheck: false, devTools: isDev || !app.isPackaged,
    },
  });
  win.once('ready-to-show', () => win?.show());
  win.on('closed', () => { win = null; });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url, repoUrl)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(isDev ? process.env.CVA_DEV_URL! : `${APP_ORIGIN}/`)) e.preventDefault(); });
  win.webContents.on('render-process-gone', (_e, d) => {
    logger.error('renderer gone', { reason: d.reason });
    if (d.reason !== 'clean-exit' && win && !win.isDestroyed()) {
      win.webContents.reload(); // recover from a renderer crash without losing the main process (and the engine)
    }
  });
  win.webContents.once('did-finish-load', () => { confirmUpdateLaunch(); void reportHelperFailure(); });
  void win.loadURL(appUrl);
}

// ------------------------------------------------------------------ IPC plumbing

function trusted(e: IpcMainInvokeEvent): boolean {
  const url = e.senderFrame?.url ?? '';
  return url.startsWith(isDev ? process.env.CVA_DEV_URL! : `${APP_ORIGIN}/`);
}

/** Register a handler that rejects untrusted senders and validates its arguments. Errors reach the renderer as readable messages. */
function handle<A extends z.ZodType | null, R>(channel: string, schema: A, fn: (arg: A extends z.ZodType ? z.infer<A> : void, e: IpcMainInvokeEvent) => R | Promise<R>): void {
  ipcMain.handle(channel, async (e, raw) => {
    if (!trusted(e)) { logger.warn('blocked IPC from untrusted frame', { channel }); throw new Error('Untrusted sender'); }
    try {
      const arg = schema ? schema.parse(raw) : undefined;
      return await fn(arg as never, e);
    } catch (err) {
      const msg = err instanceof z.ZodError ? `Invalid request for ${channel}` : (err as Error).message;
      logger.warn('ipc error', { channel, message: msg });
      throw new Error(msg, { cause: err });
    }
  });
}

function appInfo(): AppInfo {
  return {
    name: app.getName(), version: app.getVersion(), repositoryUrl: repoUrl, platform: `${process.platform} ${process.arch}`,
    userDataDir: userData, packaged: app.isPackaged, updaterConfigured: !validateRepo(repoConfig) && app.isPackaged,
    portable: portableLocation !== null, portablePath: portableLocation?.ok ? portableLocation.exePath : null,
  };
}

function registerIpc(): void {
  handle('app:info', null, () => appInfo());
  handle('app:openExternal', z.string().max(500), async (url) => {
    if (!isAllowedExternalUrl(url, repoUrl)) return false;
    await shell.openExternal(url);
    return true;
  });
  handle('app:openLogFolder', null, async () => { await shell.openPath(join(userData, 'logs')); });

  handle('settings:get', null, () => settings.get());
  handle('settings:update', z.record(z.string(), z.unknown()), (patch) => {
    const next = settings.update(patch);
    engine.applyConfig();
    updater.applySettings();
    return next;
  });
  handle('settings:reset', null, () => settings.reset());

  handle('engine:status', null, () => engine.status());
  handle('engine:start', null, () => engine.start());
  handle('engine:restart', null, () => engine.restart());
  handle('engine:analyze', analysisRequestSchema, (req) => engine.analyze(req));
  handle('engine:stop', null, () => engine.stop());
  handle('engine:chooseExecutable', null, async (): Promise<EngineStatus | null> => {
    if (!win) return null;
    const opts: OpenDialogOptions = {
      title: 'Choose a UCI chess engine', properties: ['openFile'],
      filters: process.platform === 'win32' ? [{ name: 'Engine executable', extensions: ['exe', 'js'] }, { name: 'All files', extensions: ['*'] }] : [{ name: 'All files', extensions: ['*'] }],
    };
    const r = await dialog.showOpenDialog(win, opts);
    if (r.canceled || !r.filePaths[0]) return null;
    const p = r.filePaths[0];
    if (!(await stat(p)).isFile()) throw new Error('That is not a file.');
    customEnginePath = p;
    db.setKv('customEnginePath', p);
    const st = await engine.restart();
    if (st.state !== 'ready') { customEnginePath = null; db.setKv('customEnginePath', ''); void engine.restart(); throw new Error(st.message ?? 'That program did not respond as a UCI engine.'); }
    return st;
  });
  handle('engine:useBundled', null, async () => { customEnginePath = null; db.setKv('customEnginePath', ''); return engine.restart(); });

  handle('files:openPgn', null, async () => {
    if (!win) return null;
    const r = await dialog.showOpenDialog(win, { title: 'Import PGN', properties: ['openFile'], filters: [{ name: 'PGN', extensions: ['pgn', 'txt'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    const p = r.filePaths[0];
    if ((await stat(p)).size > 20 * 1024 * 1024) throw new Error('That file is larger than 20 MB.');
    return { name: basename(p), text: await readFile(p, 'utf8') };
  });
  handle('files:savePgn', savePgnSchema, async ({ text, suggestedName }) => {
    if (!win) return false;
    const r = await dialog.showSaveDialog(win, { title: 'Export PGN', defaultPath: suggestedName.replace(/[\\/:*?"<>|]/g, '_') || 'game.pgn', filters: [{ name: 'PGN', extensions: ['pgn'] }] });
    if (r.canceled || !r.filePath) return false;
    await writeFile(r.filePath, text, 'utf8');
    return true;
  });
  handle('files:openImage', null, async () => {
    if (!win) return null;
    const r = await dialog.showOpenDialog(win, { title: 'Import screenshot', properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    const p = r.filePaths[0];
    if ((await stat(p)).size > 25 * 1024 * 1024) throw new Error('That image is larger than 25 MB.');
    return { name: basename(p), bytes: new Uint8Array(await readFile(p)) };
  });

  handle('capture:listSources', null, async (): Promise<CaptureSource[]> => {
    const own = win?.getTitle();
    let srcs: Electron.DesktopCapturerSource[];
    try {
      srcs = await desktopCapturer.getSources({ types: ['window', 'screen'], thumbnailSize: { width: 240, height: 150 }, fetchWindowIcons: false });
    } catch (e) {
      logger.warn('desktopCapturer.getSources failed', { message: (e as Error).message });
      throw new CaptureError('permission', `The system refused to list windows (${(e as Error).message}).`);
    }
    return srcs
      .filter((s) => parseSourceId(s.id) && (s.id.startsWith('screen:') || (s.name.trim() !== '' && s.name !== own && s.name !== 'Chess Vision AI')))
      .map((s): CaptureSource => {
        const thumbnail = s.thumbnail.isEmpty() ? '' : s.thumbnail.toDataURL();
        if (s.id.startsWith('screen:')) {
          return { id: s.id, name: s.name, kind: 'screen', thumbnail, isBrowser: false, browser: null, page: s.name, warning: null, hint: 'A whole display cannot be checked as an analysis page. Select the browser window instead.' };
        }
        const g = checkCaptureSource(s.name, true);
        return {
          id: s.id, name: s.name, kind: 'window', thumbnail, isBrowser: isBrowserTitle(s.name), browser: browserName(s.name), page: pageTitle(s.name),
          hint: g.allowed ? null : g.reason,
          warning: g.allowed && !mentionsChessCom(s.name) ? 'The page title does not mention Chess.com; recognition can still work if a standard board is shown.' : null,
        };
      });
  });

  handle('capture:grab', captureGrabSchema, async ({ sourceId, attested }): Promise<CaptureFrame> => {
    const parsed = parseSourceId(sourceId);
    if (!parsed) throw new CaptureError('invalid', 'That is not a valid capture source.');
    if (parsed.kind === 'screen') throw new CaptureError('screen', 'Whole-display capture is not supported. Select the browser window itself.');
    // Thumbnails are scaled to fit this box; 1920 px wide is plenty for board recognition and keeps the transfer small.
    let srcs: Electron.DesktopCapturerSource[];
    try {
      srcs = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 1920, height: 1200 }, fetchWindowIcons: false });
    } catch (e) {
      throw new CaptureError('permission', `The system refused screen access (${(e as Error).message}).`);
    }
    const src = srcs.find((s) => s.id === sourceId);
    if (!src) throw new CaptureError('gone', 'That window is no longer available (closed, or the browser was restarted).');
    const g = checkCaptureSource(src.name, attested);
    if (!g.allowed) throw new CaptureError('guard', g.reason);
    const img = src.thumbnail;
    const size = img.getSize();
    if (img.isEmpty() || size.width < 2 || size.height < 2) throw new CaptureError('minimized', 'The window returned no picture. It is probably minimised.');
    return { name: src.name, bytes: new Uint8Array(img.toPNG()), width: size.width, height: size.height, capturedAt: Date.now() };
  });

  handle('history:list', null, () => db.listHistory(50));
  handle('history:add', historyAddSchema, (e) => db.addHistory({ ...e, pgn: e.pgn ?? null }));
  handle('history:remove', z.number().int(), (id) => db.removeHistory(id));
  handle('history:clear', null, () => db.clearHistory());

  handle('templates:load', null, () => templates.load());
  handle('templates:save', templateSetSchema, (set) => templates.save(set));
  handle('templates:clear', null, () => templates.clear());

  handle('updater:check', null, () => updater.check());
  handle('updater:download', null, () => updater.download());
  handle('updater:install', null, () => updater.install());
  handle('updater:restart', null, async () => (updater.restart ? updater.restart() : false));
  handle('updater:history', null, () => updateHistory);
}

// ------------------------------------------------------------------ lifecycle

async function boot(): Promise<void> {
  settings = new SettingsStore(userData, cpus().length);
  db = new Database(join(userData, 'chessvision.db'));
  templates = new TemplateStore(userData);
  const saved = db.getKv('customEnginePath');
  customEnginePath = saved ? saved : null;

  engine = new EngineService({
    engineDir: bundledEngineDir({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, appPath: app.getAppPath() }),
    nodeExecutable: process.execPath,
    getSettings: () => settings.get(),
    getCustomPath: () => customEnginePath,
    logger,
  });
  engine.on('status', (s) => send('engine:status:event', s));
  engine.on('update', (u) => send('engine:update:event', u));
  engine.on('result', (r) => send('engine:result:event', r));

  updateHistoryFile = join(userData, 'update-history.json');
  updateHistory = reconcile(parseUpdateHistory(readJson(updateHistoryFile)), app.getVersion());
  helperFailureMessage = consumeHelperResult();
  try { writeJsonAtomic(updateHistoryFile, updateHistory); } catch { /* read-only profile: history stays in memory */ }
  // Update-test builds only (they ship resources/e2e-feed.json; release builds never do): a local feed instead of GitHub.
  const testFeed = existsSync(join(process.resourcesPath, 'e2e-feed.json')) && /^http:\/\/127\.0\.0\.1:\d{2,5}\/?$/.test(process.env.CVA_E2E_FEED_URL ?? '') ? process.env.CVA_E2E_FEED_URL : undefined;
  const seenEvents: UpdateEvent[] = [];
  const emitUpdate = (e: UpdateEvent) => {
    if (process.env.CVA_SELFTEST_UPDATE_OUT) seenEvents.push(e);
    if (e.type === 'downloaded') recordUpdate({ version: e.version, outcome: 'downloaded' });
    if (e.type === 'error' && updateDownloading) recordUpdate({ version: updateOffered, outcome: 'interrupted', note: e.message });
    if (e.type === 'available') updateOffered = e.version;
    updateDownloading = e.type === 'progress' || e.type === 'verifying';
    send('updater:event', e);
  };
  if (portableLocation) {
    // Single-file portable build: electron-updater cannot replace it, so the dedicated portable updater is used.
    updater = new PortableUpdater({
      currentVersion: app.getVersion(), repo: repoConfig, isPackaged: app.isPackaged, location: portableLocation,
      updatesDir, appPid: process.pid, getSettings: () => settings.get().updates, emit: emitUpdate,
      fetch: (input, init) => fetch(input, init),
      startHelper: spawnHelper, quit: () => app.quit(),
      onInstall: (version) => recordUpdate({ version, outcome: 'installing' }),
      logger,
    });
  } else {
    updater = new UpdaterService({
      updater: autoUpdater as unknown as UpdaterLike,
      currentVersion: app.getVersion(),
      isPackaged: app.isPackaged,
      repo: repoConfig,
      getSettings: () => settings.get().updates,
      emit: emitUpdate,
      testFeedUrl: testFeed,
      onInstall: (version) => recordUpdate({ version, outcome: 'installing' }),
      logger,
    });
  }
  if (process.env.CVA_SELFTEST_UPDATE_OUT) {
    void runUpdateSelfTest(updater, seenEvents, process.env.CVA_SELFTEST_UPDATE_OUT, app.getVersion(), process.env.CVA_SELFTEST_UPDATE_INSTALL === '1')
      .then(() => { if (process.env.CVA_SELFTEST_UPDATE_INSTALL !== '1') app.exit(0); });
  }

  registerIpc();
  createWindow();
  void engine.start();
  const selfTestOut = process.env.CVA_SELFTEST_OUT;
  if (selfTestOut) {
    // Windows E2E workflow only: report what this process really sees, then quit (see electron/selftest.ts).
    void runSelfTest({ engine, version: app.getVersion(), packaged: app.isPackaged, userData, portable: portableLocation }, selfTestOut).then((ok) => app.exit(ok ? 0 : 1));
  }
  if (settings.get().updates.checkOnStartup) setTimeout(() => void updater.check(), 8000);
  logger.info('app started', { version: app.getVersion(), packaged: app.isPackaged, platform: process.platform });
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

app.whenReady().then(() => {
  // Deny every permission request (camera, geolocation, notifications…). The app needs none.
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  session.defaultSession.webRequest.onHeadersReceived((details, cb) => {
    cb({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [csp()] } });
  });
  protocol.handle(APP_SCHEME, async (request) => {
    const file = resolveAppFile(distDir, request.url);
    if (!file) return new Response('Not found', { status: 404 });
    try {
      const body = await readFile(file);
      return new Response(new Uint8Array(body), { headers: { 'content-type': mimeFor(file), 'content-security-policy': csp(), 'x-content-type-options': 'nosniff' } });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
  Menu.setApplicationMenu(null);
  void nativeImage; // reserved for a tray icon
  return boot();
}).catch((e) => {
  logger.error('boot failed', { message: (e as Error).message });
  dialog.showErrorBox('Chess Vision AI could not start', (e as Error).message);
  app.exit(1);
});

app.on('window-all-closed', () => { app.quit(); });
app.on('before-quit', () => { try { engine?.dispose(); db?.close(); } catch { /* ignore */ } });
app.on('activate', () => { if (!win) createWindow(); });
