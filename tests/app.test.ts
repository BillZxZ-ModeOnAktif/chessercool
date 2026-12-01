import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Database, MIGRATIONS } from '../electron/db';
import { createLogger, redact } from '../electron/logger';
import { SettingsStore, TemplateStore } from '../electron/store';
import { UpdaterService, decideUpdate, validateRepo, type UpdaterLike } from '../electron/updater';
import { resolveLaunchCandidates, verifyBundledEngine } from '../electron/engine/locate';
import { checkCaptureSource } from '../shared/captureGuard';
import { compareSemver, isPrerelease } from '../shared/semver';
import { applyPatch, defaultSettings, parseSettings } from '../shared/settings';
import type { UpdateEvent } from '../shared/types';
import { createHash } from 'node:crypto';

const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'cva-')); dirs.push(d); return d; };
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });

describe('settings', () => {
  it('provides sane defaults and validates the full shape', () => {
    const s = defaultSettings(8);
    expect(s.engine.threads).toBe(7);
    expect(defaultSettings(1).engine.threads).toBe(1);
    expect(parseSettings(s)).toEqual(s);
  });

  it('falls back field-by-field on corrupt input and never throws', () => {
    const d = defaultSettings(4);
    const s = parseSettings({ engine: { depth: 9999, multiPv: 'x', threads: 2 }, overlay: { bestColor: 'red', arrowCount: 4 }, ui: { theme: 'neon', language: 'id' }, updates: 5 }, 4);
    expect(s.engine.depth).toBe(d.engine.depth);
    expect(s.engine.multiPv).toBe(d.engine.multiPv);
    expect(s.engine.threads).toBe(2);
    expect(s.overlay.bestColor).toBe(d.overlay.bestColor);
    expect(s.overlay.arrowCount).toBe(4);
    expect(s.ui.theme).toBe('dark');
    expect(s.ui.language).toBe('id');
    expect(s.updates).toEqual(d.updates);
    for (const junk of [null, undefined, 5, 'x', [], { __proto__: { evil: 1 } }]) expect(() => parseSettings(junk)).not.toThrow();
  });

  it('applies partial patches and rejects out-of-range values', () => {
    const cur = defaultSettings(4);
    const next = applyPatch(cur, { engine: { multiPv: 5 }, ui: { boardOrientation: 'black' } }, 4);
    expect(next.engine.multiPv).toBe(5);
    expect(next.engine.depth).toBe(cur.engine.depth);
    expect(next.ui.boardOrientation).toBe('black');
    expect(applyPatch(cur, { engine: { threads: 100000 } }, 4).engine.threads).toBe(cur.engine.threads);
    expect(applyPatch(cur, { version: 9 }, 4).version).toBe(1);
  });

  it('persists to disk, survives a corrupted file and keeps data outside any install directory', () => {
    const dir = tmp();
    const a = new SettingsStore(dir, 4);
    a.update({ engine: { depth: 30 } });
    expect(new SettingsStore(dir, 4).get().engine.depth).toBe(30);
    writeFileSync(join(dir, 'settings.json'), '{ not json');
    expect(new SettingsStore(dir, 4).get()).toEqual(defaultSettings(4));
  });

  it('stores learned templates separately from settings', () => {
    const dir = tmp();
    const t = new TemplateStore(dir);
    expect(t.load()).toBeNull();
    t.save({ version: 1, grid: 24, templates: [{ t: 'p', nb64: 'AA==', b64: 'AA==', aspect: 1 }] });
    expect(t.load()?.templates.length).toBe(1);
    t.clear();
    expect(t.load()?.templates.length).toBe(0);
  });
});

describe('SQLite history and user-data preservation across updates', () => {
  it('stores, lists, trims and removes history', () => {
    const db = new Database(':memory:');
    const a = db.addHistory({ kind: 'fen', title: 'A', fen: '4k3/8/8/8/8/8/8/4K3 w - - 0 1' });
    db.addHistory({ kind: 'pgn', title: 'B', fen: '4k3/8/8/8/8/8/8/4K3 w - - 0 1', pgn: '1. e4 *' });
    expect(db.listHistory().map((h) => h.title)).toEqual(['B', 'A']);
    db.removeHistory(a.id);
    expect(db.listHistory().length).toBe(1);
    db.setKv('k', 'v'); db.setKv('k', 'v2');
    expect(db.getKv('k')).toBe('v2');
    for (let i = 0; i < 230; i++) db.addHistory({ kind: 'fen', title: `n${i}`, fen: 'x' });
    expect(db.listHistory(1000).length).toBe(200);
    db.close();
  });

  it('keeps all data when a newer app version migrates the schema', () => {
    const dir = tmp();
    const file = join(dir, 'chessvision.db');
    // "Version 1.0.0" of the app wrote this data.
    const v1 = new Database(file, MIGRATIONS);
    v1.addHistory({ kind: 'screenshot', title: 'from 1.0.0', fen: '4k3/8/8/8/8/8/8/4K3 w - - 0 1' });
    v1.setKv('lastDepth', '22');
    v1.close();
    // "Version 1.1.0" ships an additional migration.
    const v2Migrations = [...MIGRATIONS, { version: 2, sql: 'ALTER TABLE history ADD COLUMN starred INTEGER NOT NULL DEFAULT 0;' }];
    const v2 = new Database(file, v2Migrations);
    expect(v2.schemaVersion).toBe(2);
    expect(v2.listHistory().map((h) => h.title)).toEqual(['from 1.0.0']);
    expect(v2.getKv('lastDepth')).toBe('22');
    v2.close();
    // Running the old version again against the newer file must not damage it.
    const back = new Database(file, MIGRATIONS);
    expect(back.schemaVersion).toBe(2);
    expect(back.listHistory().length).toBe(1);
    back.close();
  });

  it('rolls back a failing migration without touching existing data', () => {
    const dir = tmp();
    const file = join(dir, 'x.db');
    const ok = new Database(file, MIGRATIONS);
    ok.addHistory({ kind: 'fen', title: 'keep me', fen: 'x' });
    ok.close();
    expect(() => new Database(file, [...MIGRATIONS, { version: 2, sql: 'CREATE TABLE a(x); THIS IS NOT SQL;' }])).toThrow(/migration 2 failed/);
    const again = new Database(file, MIGRATIONS);
    expect(again.schemaVersion).toBe(1);
    expect(again.listHistory()[0].title).toBe('keep me');
    again.close();
  });
});

describe('semver and update policy', () => {
  it('compares versions per semver', () => {
    expect(compareSemver('1.0.1', '1.0.0')).toBe(1);
    expect(compareSemver('1.0.0', '1.0.1')).toBe(-1);
    expect(compareSemver('v2.0.0', '1.9.9')).toBe(1);
    expect(compareSemver('1.0.0', '1.0.0-beta.1')).toBe(1);
    expect(compareSemver('1.0.0-beta.2', '1.0.0-beta.10')).toBe(-1);
    expect(compareSemver('1.0.0-alpha', '1.0.0-1')).toBe(1);
    expect(compareSemver('banana', '1.0.0')).toBeNull();
    expect(compareSemver('1.0', '1.0.0')).toBeNull();
    expect(isPrerelease('1.0.0-rc.1')).toBe(true);
  });

  it('offers newer versions only: never downgrades, never the same, hides pre-releases by default', () => {
    expect(decideUpdate('1.0.0', '1.0.1', false)).toEqual({ action: 'offer', version: '1.0.1' });
    expect(decideUpdate('1.1.0', '1.0.9', false)).toEqual({ action: 'ignore', reason: 'older' });
    expect(decideUpdate('1.0.0', '1.0.0', false)).toEqual({ action: 'ignore', reason: 'same' });
    expect(decideUpdate('1.0.0', '2.0.0-beta.1', false)).toEqual({ action: 'ignore', reason: 'prerelease-disabled' });
    expect(decideUpdate('1.0.0', '2.0.0-beta.1', true).action).toBe('offer');
    expect(decideUpdate('1.0.0', 'latest', true)).toEqual({ action: 'ignore', reason: 'invalid' });
  });

  it('validates the GitHub repository configuration', () => {
    expect(validateRepo({ owner: 'someone', repo: 'chessercool' })).toBeNull();
    expect(validateRepo({ owner: 'OWNER', repo: 'chessercool' })).toMatch(/configure/);
    expect(validateRepo({ owner: 'a/b', repo: 'x' })).toMatch(/not configured correctly/);
    expect(validateRepo({ owner: 'evil.com/', repo: '..' })).toMatch(/not configured correctly/);
  });
});

class FakeUpdater extends EventEmitter implements UpdaterLike {
  autoDownload = true; autoInstallOnAppQuit = true; allowDowngrade = true; allowPrerelease = false;
  feed: unknown = null; installed = 0; disableDifferentialDownload = false;
  nextCheck: () => Promise<void> = async () => {};
  nextDownload: () => Promise<void> = async () => {};
  setFeedURL(o: { provider: 'github'; owner: string; repo: string } | { provider: 'generic'; url: string }) { this.feed = o; }
  async checkForUpdates() { this.emit('checking-for-update'); await this.nextCheck(); }
  async downloadUpdate() { await this.nextDownload(); }
  installArgs: unknown[] = [];
  quitAndInstall(...a: unknown[]) { this.installed++; this.installArgs = a; }
}

function service(over: Partial<{ isPackaged: boolean; current: string; owner: string; auto: boolean; pre: boolean }> = {}) {
  const u = new FakeUpdater();
  const events: UpdateEvent[] = [];
  const svc = new UpdaterService({
    updater: u, currentVersion: over.current ?? '1.0.0', isPackaged: over.isPackaged ?? true,
    repo: { owner: over.owner ?? 'someone', repo: 'chessercool' },
    getSettings: () => ({ checkOnStartup: true, autoDownload: over.auto ?? false, allowPrerelease: over.pre ?? false }),
    emit: (e) => events.push(e),
  });
  return { u, svc, events };
}

describe('UpdaterService (1.0.0 → 1.0.1 scenario, with a fake electron-updater)', () => {
  it('locks the configuration down: GitHub feed, no downgrade, no silent install, no auto-download by default', () => {
    const { u } = service();
    expect(u.feed).toEqual({ provider: 'github', owner: 'someone', repo: 'chessercool' });
    expect(u.allowDowngrade).toBe(false);
    expect(u.disableDifferentialDownload).toBe(true);
    expect(u.autoInstallOnAppQuit).toBe(false);
    expect(u.autoDownload).toBe(false);
  });

  it('detects 1.0.1, shows progress, verifies, and installs only after the user asks', async () => {
    const { u, svc, events } = service();
    u.nextCheck = async () => { u.emit('update-available', { version: '1.0.1', releaseNotes: 'Fixes' }); };
    await svc.check();
    expect(events.map((e) => e.type)).toEqual(['checking', 'available']);
    expect(events[1]).toMatchObject({ type: 'available', version: '1.0.1', currentVersion: '1.0.0' });

    expect(svc.install()).toBe(false); // not downloaded yet → must refuse
    u.nextDownload = async () => {
      u.emit('download-progress', { percent: 40, bytesPerSecond: 1000, transferred: 400, total: 1000 });
      u.emit('download-progress', { percent: 100, bytesPerSecond: 1000, transferred: 1000, total: 1000 });
      u.emit('update-downloaded', { version: '1.0.1' });
    };
    await svc.download();
    expect(events.filter((e) => e.type === 'progress').length).toBe(2);
    expect(events[events.length - 1]).toEqual({ type: 'downloaded', version: '1.0.1' });
    expect(u.installed).toBe(0);
    expect(svc.install()).toBe(true);
    expect(u.installed).toBe(1);
  });

  it('shows the release date, announces the installation and runs the NSIS installer silently with a relaunch', async () => {
    const { u, svc, events } = service();
    u.nextCheck = async () => { u.emit('update-available', { version: '1.0.1', releaseDate: '2026-12-01T10:00:00.000Z' }); };
    await svc.check();
    expect(events[1]).toMatchObject({ type: 'available', releaseDate: '2026-12-01T10:00:00.000Z' });
    u.nextDownload = async () => { u.emit('update-downloaded', { version: '1.0.1' }); };
    await svc.download();
    expect(svc.install()).toBe(true);
    expect(events[events.length - 1]).toEqual({ type: 'applying', version: '1.0.1' });
    expect(u.installArgs).toEqual([true, true]);
  });

  it('ignores a malformed release date instead of showing it', async () => {
    const { u, svc, events } = service();
    u.nextCheck = async () => { u.emit('update-available', { version: '1.0.1', releaseDate: 'not a date' }); };
    await svc.check();
    expect((events[1] as { releaseDate?: string }).releaseDate).toBeUndefined();
  });

  it('records the install attempt before the installer is launched, and keeps going if recording fails', async () => {
    const u = new FakeUpdater(); const calls: string[] = [];
    const svc = new UpdaterService({
      updater: u, currentVersion: '1.0.0', isPackaged: true, repo: { owner: 'someone', repo: 'chessercool' },
      getSettings: () => ({ checkOnStartup: true, autoDownload: false, allowPrerelease: false }), emit: () => undefined,
      onInstall: (v) => { calls.push(`record ${v} (installed so far: ${u.installed})`); throw new Error('disk full'); },
    });
    u.nextCheck = async () => { u.emit('update-available', { version: '1.0.1' }); };
    await svc.check();
    u.nextDownload = async () => { u.emit('update-downloaded', { version: '1.0.1' }); };
    await svc.download();
    expect(svc.install()).toBe(true);
    expect(calls).toEqual(['record 1.0.1 (installed so far: 0)']);
    expect(u.installed).toBe(1);
  });

  it('after a failed download the update stays offered so it can be retried', async () => {
    const { u, svc, events } = service();
    u.nextCheck = async () => { u.emit('update-available', { version: '1.0.1' }); };
    await svc.check();
    u.nextDownload = async () => { throw new Error('ECONNRESET network'); };
    await svc.download();
    expect(events[events.length - 1]).toMatchObject({ type: 'error' });
    u.nextDownload = async () => { u.emit('update-downloaded', { version: '1.0.1' }); };
    await svc.download();
    expect(events[events.length - 1]).toEqual({ type: 'downloaded', version: '1.0.1' });
  });

  it('ignores a "newer" release that is actually older or the same (no automatic downgrade)', async () => {
    const { u, svc, events } = service({ current: '1.2.0' });
    u.nextCheck = async () => { u.emit('update-available', { version: '1.1.0' }); };
    await svc.check();
    expect(events.map((e) => e.type)).toEqual(['checking', 'not-available']);
    await svc.download();
    expect(svc.install()).toBe(false);
  });

  it('recovers from a failed check and from a failed/interrupted download', async () => {
    const { u, svc, events } = service();
    u.nextCheck = async () => { throw new Error('getaddrinfo ENOTFOUND github.com'); };
    await svc.check();
    expect(events[events.length - 1]).toMatchObject({ type: 'error', message: expect.stringMatching(/Could not reach GitHub/) });

    // The service is not stuck: a later check works.
    u.nextCheck = async () => { u.emit('update-available', { version: '1.0.1' }); };
    await svc.check();
    expect(events[events.length - 1].type).toBe('available');

    // Download is interrupted, then retried successfully.
    u.nextDownload = async () => { throw new Error('net::ERR_CONNECTION_RESET'); };
    await svc.download();
    expect(events[events.length - 1].type).toBe('error');
    expect(svc.install()).toBe(false);
    u.nextDownload = async () => { u.emit('update-downloaded', { version: '1.0.1' }); };
    await svc.download();
    expect(svc.install()).toBe(true);
  });

  it('reports a verification failure as such and installs nothing', async () => {
    const { u, svc, events } = service();
    u.nextCheck = async () => { u.emit('update-available', { version: '1.0.1' }); };
    await svc.check();
    u.nextDownload = async () => { throw new Error('sha512 checksum mismatch, expected a, got b'); };
    await svc.download();
    expect(events[events.length - 1]).toMatchObject({ type: 'error', message: expect.stringMatching(/failed verification/) });
    expect(svc.install()).toBe(false);
  });

  it('is disabled in development and when the repository is not configured', async () => {
    for (const cfg of [{ isPackaged: false }, { owner: 'OWNER' }]) {
      const { svc, events, u } = service(cfg);
      await svc.check();
      expect(events[0].type).toBe('disabled');
      expect(u.feed).toBeNull();
      expect(svc.install()).toBe(false);
    }
  });

  it('auto-downloads only when the user enabled it', async () => {
    const { u, svc, events } = service({ auto: true });
    u.nextCheck = async () => { u.emit('update-available', { version: '1.0.1' }); };
    u.nextDownload = async () => { u.emit('update-downloaded', { version: '1.0.1' }); };
    await svc.check();
    await new Promise((r) => setTimeout(r, 10));
    expect(events.some((e) => e.type === 'downloaded')).toBe(true);
    expect(u.installed).toBe(0); // still waits for the user to restart
  });
});

describe('live-capture guard (analysis-only safeguard)', () => {
  it('requires the attestation and an analysis-looking window', () => {
    expect(checkCaptureSource('Chess Analysis - Chess.com', false).allowed).toBe(false);
    expect(checkCaptureSource('Chess Analysis - Chess.com', true).allowed).toBe(true);
    expect(checkCaptureSource('Game Review - Chess.com', true).allowed).toBe(true);
    expect(checkCaptureSource('Play Chess Online - Chess.com', true).allowed).toBe(false);
    expect(checkCaptureSource('Live Chess - Chess.com', true).allowed).toBe(false);
    expect(checkCaptureSource('Magnus vs Hikaru - Blitz', true).allowed).toBe(false);
    expect(checkCaptureSource('Untitled - Notepad', true).allowed).toBe(false);
    expect(checkCaptureSource('', true).allowed).toBe(false);
  });
});

describe('logging', () => {
  it('writes JSON lines, redacts user data and rotates', () => {
    const dir = tmp();
    const log = createLogger({ dir, level: 'debug', maxBytes: 600, keep: 3 });
    log.info('hello', { pgn: '1. e4 e5', path: `${process.env.HOME ?? '/root'}/secret/file.pgn`, n: 1 });
    for (let i = 0; i < 12; i++) log.warn(`line ${i}`);
    const cur = readFileSync(join(dir, 'app.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(cur.length).toBeGreaterThan(0);
    expect(readdirSync(dir).filter((f) => f.endsWith('.log')).length).toBeGreaterThan(1); // rotated
    const all = readdirSync(dir).filter((f) => f.endsWith('.log')).flatMap((f) => readFileSync(join(dir, f), 'utf8').trim().split('\n').map((l) => JSON.parse(l)));
    const hello = all.find((r) => r.msg === 'hello');
    expect(hello.ctx.pgn).toBe('[omitted]');
    expect(hello.ctx.path).not.toContain(process.env.HOME ?? '/root/');
    expect(redact('x'.repeat(1000)) as string).toContain('1000 chars');
  });
});

describe('engine discovery and integrity', () => {
  it('finds bundled engines, prefers the requested flavour and reports a missing engine honestly', async () => {
    const dir = tmp();
    const empty = await resolveLaunchCandidates({ engineDir: dir, nodeExecutable: 'node', preferLite: false });
    expect(empty.candidates).toEqual([]);
    for (const f of ['stockfish-19.js', 'stockfish-19.wasm', 'stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm']) writeFileSync(join(dir, f), f);
    const full = await resolveLaunchCandidates({ engineDir: dir, nodeExecutable: 'node', preferLite: false });
    expect(full.candidates.map((c) => c.kind)).toEqual(['bundled-full', 'bundled-lite']);
    const lite = await resolveLaunchCandidates({ engineDir: dir, nodeExecutable: 'node', preferLite: true });
    expect(lite.candidates[0].kind).toBe('bundled-lite');
    // The command is the runtime and the engine is an argument: never a shell string.
    expect(full.candidates[0].spec.command).toBe('node');
    expect(full.candidates[0].spec.args).toEqual([join(dir, 'stockfish-19.js')]);
    const custom = await resolveLaunchCandidates({ engineDir: dir, nodeExecutable: 'node', preferLite: false, customPath: join(dir, 'does-not-exist.exe') });
    expect(custom.candidates.some((c) => c.kind === 'custom')).toBe(false);
  });

  it('detects modified or truncated engine files via the manifest', async () => {
    const dir = tmp();
    mkdirSync(dir, { recursive: true });
    const files: Record<string, { sha256: string; bytes: number }> = {};
    for (const f of ['a.js', 'a.wasm']) {
      writeFileSync(join(dir, f), `content of ${f}`);
      files[f] = { sha256: createHash('sha256').update(`content of ${f}`).digest('hex'), bytes: `content of ${f}`.length };
    }
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ engine: 'x', version: '1', license: 'GPL', files }));
    expect((await verifyBundledEngine(dir, ['a.js'])).status).toBe('verified');
    writeFileSync(join(dir, 'a.wasm'), 'content of a.wasX');
    expect((await verifyBundledEngine(dir, ['a.js'])).status).toBe('mismatch');
    writeFileSync(join(dir, 'a.wasm'), 'short');
    expect((await verifyBundledEngine(dir, ['a.js'])).detail).toMatch(/size/);
    rmSync(join(dir, 'manifest.json'));
    expect((await verifyBundledEngine(dir, ['a.js'])).status).toBe('unchecked');
  });
});
