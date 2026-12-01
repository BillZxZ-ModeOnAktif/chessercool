import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fsp, mkdtempSync, readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SUMS_NAME, UpdateError, checksumFor, expectedAssetUrl, parseRelease, parseSha256Sums, portableName, selectRelease } from '../shared/releases';
import { compareSemver } from '../shared/semver';
import type { UpdateEvent } from '../shared/types';
import { applyHelperFailure } from '../shared/updateHistory';
import { downloadVerified, type FetchLike } from '../electron/portable/download';
import { DEFAULT_TIMEOUTS, MARKER_FILE, PLAN_FILE, RESULT_FILE, defaultHelperDeps, helperMain, planSchema, runHelper, validatePlan, type HelperDeps, type Plan } from '../electron/portable/helper';
import { locatePortable, type LocateDeps } from '../electron/portable/locate';
import { PortableUpdater, type PortableUpdaterDeps } from '../electron/portable/PortableUpdater';

const repo = { owner: 'me', repo: 'chessercool' };
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const exeBytes = (tag: string, n = 2000) => Buffer.concat([Buffer.from('MZ'), Buffer.from(tag), Buffer.alloc(n, 7)]);

function releaseJson(version: string, over: Record<string, unknown> = {}, exe = exeBytes(version)) {
  const tag = `v${version}`;
  const name = portableName(version);
  return {
    tag_name: tag, draft: false, prerelease: false, published_at: '2026-12-01T10:00:00Z', body: `## ${version}\n- things`,
    assets: [
      { name, size: exe.length, browser_download_url: expectedAssetUrl(repo, tag, name), state: 'uploaded' },
      { name: SUMS_NAME, size: 120, browser_download_url: expectedAssetUrl(repo, tag, SUMS_NAME), state: 'uploaded' },
    ],
    ...over,
  };
}

describe('release metadata', () => {
  it('compares versions as semver, not as strings', () => {
    expect(compareSemver('1.10.0', '1.9.0')).toBe(1);
    expect('1.10.0' > '1.9.0').toBe(false); // the trap a string comparison would fall into
    expect(compareSemver('1.0.0-beta.2', '1.0.0')).toBe(-1);
  });

  it('accepts a well-formed release and extracts the metadata structure', () => {
    const r = parseRelease(releaseJson('1.2.0'), repo, { allowPrerelease: false });
    expect(r).toMatchObject({ ok: true, release: { version: '1.2.0', tag: 'v1.2.0', releaseDate: '2026-12-01T10:00:00.000Z', exeName: 'ChessVisionAI-1.2.0-portable.exe', prerelease: false } });
    if (r.ok) { expect(r.release.exeUrl).toBe('https://github.com/me/chessercool/releases/download/v1.2.0/ChessVisionAI-1.2.0-portable.exe'); expect(r.release.changelog).toContain('things'); }
  });

  it('ignores drafts, and pre-releases unless beta updates are enabled', () => {
    expect(parseRelease(releaseJson('1.2.0', { draft: true }), repo, { allowPrerelease: true })).toMatchObject({ ok: false, skip: 'draft' });
    expect(parseRelease(releaseJson('1.2.0', { prerelease: true }), repo, { allowPrerelease: false })).toMatchObject({ ok: false, skip: 'prerelease' });
    expect(parseRelease(releaseJson('1.3.0-beta.1'), repo, { allowPrerelease: false })).toMatchObject({ ok: false, skip: 'prerelease' });
    expect(parseRelease(releaseJson('1.3.0-beta.1', { prerelease: true }), repo, { allowPrerelease: true })).toMatchObject({ ok: true });
  });

  it('rejects missing assets, missing checksum file, bad tags, foreign download URLs and non-uploaded assets', () => {
    const base = releaseJson('1.2.0');
    expect(parseRelease({ ...base, assets: [base.assets[1]] }, repo, { allowPrerelease: false })).toMatchObject({ ok: false, code: 'no-asset' });
    expect(parseRelease({ ...base, assets: [base.assets[0]] }, repo, { allowPrerelease: false })).toMatchObject({ ok: false, code: 'no-checksum' });
    expect(parseRelease({ ...base, tag_name: 'latest' }, repo, { allowPrerelease: false })).toMatchObject({ ok: false, code: 'invalid-metadata' });
    expect(parseRelease({ ...base, tag_name: '../../x' }, repo, { allowPrerelease: false })).toMatchObject({ ok: false, code: 'invalid-metadata' });
    const evil = { ...base, assets: [{ ...base.assets[0], browser_download_url: 'https://evil.example/ChessVisionAI-1.2.0-portable.exe' }, base.assets[1]] };
    expect(parseRelease(evil, repo, { allowPrerelease: false })).toMatchObject({ ok: false, code: 'invalid-metadata' });
    const otherRepo = { ...base, assets: [{ ...base.assets[0], browser_download_url: expectedAssetUrl({ owner: 'attacker', repo: 'x' }, 'v1.2.0', portableName('1.2.0')) }, base.assets[1]] };
    expect(parseRelease(otherRepo, repo, { allowPrerelease: false })).toMatchObject({ ok: false, code: 'invalid-metadata' });
    const partial = { ...base, assets: [{ ...base.assets[0], state: 'starter' }, base.assets[1]] };
    expect(parseRelease(partial, repo, { allowPrerelease: false })).toMatchObject({ ok: false, code: 'no-asset' });
    expect(parseRelease('nonsense', repo, { allowPrerelease: false })).toMatchObject({ ok: false, code: 'invalid-metadata' });
  });

  it('selects the highest semantic version among several releases', () => {
    const list = [releaseJson('1.9.0'), releaseJson('1.10.0'), releaseJson('1.2.0'), releaseJson('2.0.0', { draft: true })];
    const r = selectRelease(list, repo, { allowPrerelease: false });
    expect(r.ok && r.release.version).toBe('1.10.0');
    expect(selectRelease([], repo, { allowPrerelease: false })).toMatchObject({ ok: false, code: 'no-release' });
  });

  it('parses SHA256SUMS.txt and refuses names with paths', () => {
    const h = sha('x');
    const text = `${h}  ChessVisionAI-1.0.0-portable.exe\n${h.toUpperCase()} *Other.exe\nnot a line\n${h}  ../evil.exe\n`;
    const m = parseSha256Sums(text);
    expect(m.get('ChessVisionAI-1.0.0-portable.exe')).toBe(h);
    expect(m.get('Other.exe')).toBe(h);
    expect(m.has('../evil.exe')).toBe(false);
    expect(() => checksumFor(text, 'ChessVisionAI-9.9.9-portable.exe')).toThrow(UpdateError);
  });
});

describe('locating the original portable exe', () => {
  const deps = (over: Partial<LocateDeps> = {}): LocateDeps => ({ execPath: 'C:\\Users\\a\\AppData\\Local\\Temp\\7zX\\Chess Vision AI.exe', tmpDir: 'C:\\Users\\a\\AppData\\Local\\Temp', platform: 'win32', isFile: () => true, canWriteDir: () => null, ...over });
  const file = 'C:\\Users\\a\\Documents\\ChessVisionAI-1.0.0-portable.exe';

  it('uses PORTABLE_EXECUTABLE_FILE, not process.execPath', () => {
    expect(locatePortable({ PORTABLE_EXECUTABLE_FILE: file, PORTABLE_EXECUTABLE_DIR: 'C:\\Users\\a\\Documents' }, deps())).toEqual({ ok: true, exePath: file, dir: 'C:\\Users\\a\\Documents' });
  });
  it('refuses when the launcher variable is missing, relative, not an .exe, or equals the unpacked copy', () => {
    expect(locatePortable({}, deps())).toMatchObject({ ok: false });
    expect(locatePortable({ PORTABLE_EXECUTABLE_FILE: 'relative\\a.exe' }, deps())).toMatchObject({ ok: false });
    expect(locatePortable({ PORTABLE_EXECUTABLE_FILE: 'C:\\Users\\a\\x.dll' }, deps())).toMatchObject({ ok: false });
    expect(locatePortable({ PORTABLE_EXECUTABLE_FILE: deps().execPath }, deps())).toMatchObject({ ok: false });
  });
  it('refuses a file inside the temp folder, conflicting variables and a vanished file', () => {
    expect(locatePortable({ PORTABLE_EXECUTABLE_FILE: 'C:\\Users\\a\\AppData\\Local\\Temp\\a\\b.exe' }, deps())).toMatchObject({ ok: false, reason: expect.stringContaining('temporary') });
    expect(locatePortable({ PORTABLE_EXECUTABLE_FILE: file, PORTABLE_EXECUTABLE_DIR: 'C:\\Other' }, deps())).toMatchObject({ ok: false, reason: expect.stringContaining('two different') });
    expect(locatePortable({ PORTABLE_EXECUTABLE_FILE: file }, deps({ isFile: () => false }))).toMatchObject({ ok: false });
  });
  it('explains a write-protected folder instead of failing silently', () => {
    const r = locatePortable({ PORTABLE_EXECUTABLE_FILE: 'C:\\Program Files\\Chess\\app.exe' }, deps({ canWriteDir: () => 'EACCES' }));
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) { expect(r.reason).toContain('write-protected'); expect(r.reason).toContain('folder you can write to'); }
  });
  it('probes real directories for write access', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'cva-loc-'));
    const f = path.join(dir, 'app.exe'); writeFileSync(f, 'x');
    expect(locatePortable({ PORTABLE_EXECUTABLE_FILE: f }, { execPath: '/tmp/other/electron', tmpDir: path.join(dir, 'tmp'), platform: process.platform, isFile: (p) => existsSync(p), canWriteDir: (d) => (existsSync(d) ? null : 'ENOENT') })).toMatchObject({ ok: true });
  });
});

// ------------------------------------------------------------------ download

function res(body: Buffer | ReadableStream<Uint8Array>, status = 200, headers: Record<string, string> = {}): Response {
  const init: BodyInit = body instanceof ReadableStream ? body : new Uint8Array(body);
  return new Response(init, { status, headers });
}
function chunked(buf: Buffer, parts = 4, failAfter?: number): ReadableStream<Uint8Array> {
  const size = Math.ceil(buf.length / parts);
  let i = 0;
  return new ReadableStream({
    pull(c) {
      if (failAfter !== undefined && i >= failAfter) { c.error(new Error('connection reset')); return; }
      if (i * size >= buf.length) { c.close(); return; }
      c.enqueue(new Uint8Array(buf.subarray(i * size, (i + 1) * size))); i++;
    },
  });
}

let work: string;
beforeEach(() => { work = mkdtempSync(path.join(tmpdir(), 'cva-portable-')); });
afterEach(() => { vi.restoreAllMocks(); });

describe('verified download', () => {
  const url = expectedAssetUrl(repo, 'v1.2.0', portableName('1.2.0'));
  const exe = exeBytes('1.2.0', 10_000);
  const base = () => ({ url, dest: path.join(work, 'u', portableName('1.2.0')), expectedSize: exe.length, expectedSha256: sha(exe) });

  it('downloads, reports progress, verifies and moves into place; follows an allowed redirect', async () => {
    const calls: string[] = [];
    const fetchImpl: FetchLike = async (u) => {
      calls.push(u);
      if (u === url) return new Response(null, { status: 302, headers: { location: 'https://release-assets.githubusercontent.com/abc?sig=1' } });
      return res(chunked(exe), 200, { 'content-length': String(exe.length) });
    };
    const progress: number[] = []; let verifying = 0; let t = 0;
    const out = await downloadVerified({ ...base(), fetch: fetchImpl, now: () => (t += 300), onProgress: (p) => progress.push(p.transferred), onVerifying: () => verifying++ });
    expect(out).toEqual({ sha256: sha(exe), size: exe.length });
    expect(calls).toHaveLength(2);
    expect(progress.at(-1)).toBe(exe.length);
    expect(progress.length).toBeGreaterThan(1);
    expect(verifying).toBe(1);
    expect(readFileSync(base().dest).equals(exe)).toBe(true);
    expect(existsSync(`${base().dest}.part`)).toBe(false);
  });

  it('rejects a wrong checksum, deletes the file, and never creates the final file', async () => {
    const bad = Buffer.from(exe); bad[500] ^= 1;
    await expect(downloadVerified({ ...base(), fetch: async () => res(chunked(bad)) })).rejects.toMatchObject({ code: 'checksum-mismatch' });
    expect(existsSync(base().dest)).toBe(false);
    expect(existsSync(`${base().dest}.part`)).toBe(false);
  });

  it('rejects a size mismatch (announced, too long, too short)', async () => {
    await expect(downloadVerified({ ...base(), fetch: async () => res(chunked(exe), 200, { 'content-length': '5' }) })).rejects.toMatchObject({ code: 'size-mismatch' });
    await expect(downloadVerified({ ...base(), fetch: async () => res(chunked(Buffer.concat([exe, Buffer.alloc(50)]))) })).rejects.toMatchObject({ code: 'size-mismatch' });
    await expect(downloadVerified({ ...base(), fetch: async () => res(chunked(exe.subarray(0, 5000))) })).rejects.toMatchObject({ code: 'interrupted' });
    expect(existsSync(`${base().dest}.part`)).toBe(false);
  });

  it('cleans up after an interrupted connection', async () => {
    await expect(downloadVerified({ ...base(), fetch: async () => res(chunked(exe, 4, 2)) })).rejects.toMatchObject({ code: 'interrupted' });
    expect(existsSync(base().dest)).toBe(false);
    expect(existsSync(`${base().dest}.part`)).toBe(false);
  });

  it('rejects something that is not a Windows executable even if its checksum matches', async () => {
    const text = Buffer.from('#!/bin/sh\necho hi\n'.repeat(200));
    await expect(downloadVerified({ ...base(), expectedSize: text.length, expectedSha256: sha(text), fetch: async () => res(chunked(text)) })).rejects.toMatchObject({ code: 'invalid-file' });
    expect(existsSync(base().dest)).toBe(false);
  });

  it('refuses http, foreign hosts, redirects to foreign hosts, and redirect loops', async () => {
    const never: FetchLike = async () => { throw new Error('must not be called'); };
    await expect(downloadVerified({ ...base(), url: 'http://github.com/x.exe', fetch: never })).rejects.toMatchObject({ code: 'invalid-metadata' });
    await expect(downloadVerified({ ...base(), url: 'https://evil.example/x.exe', fetch: never })).rejects.toMatchObject({ code: 'invalid-metadata' });
    await expect(downloadVerified({ ...base(), fetch: async () => new Response(null, { status: 302, headers: { location: 'https://evil.example/payload.exe' } }) })).rejects.toMatchObject({ code: 'invalid-metadata' });
    await expect(downloadVerified({ ...base(), fetch: async () => new Response(null, { status: 302, headers: { location: 'http://objects.githubusercontent.com/x' } }) })).rejects.toMatchObject({ code: 'invalid-metadata' });
    await expect(downloadVerified({ ...base(), fetch: async () => new Response(null, { status: 302, headers: { location: url } }) })).rejects.toMatchObject({ code: 'invalid-metadata' });
  });

  it('turns network failures and HTTP errors into readable errors', async () => {
    await expect(downloadVerified({ ...base(), fetch: async () => { throw new TypeError('fetch failed'); } })).rejects.toMatchObject({ code: 'network' });
    await expect(downloadVerified({ ...base(), fetch: async () => res(Buffer.alloc(0), 500) })).rejects.toMatchObject({ code: 'network' });
    await expect(downloadVerified({ ...base(), fetch: async () => res(Buffer.alloc(0), 429) })).rejects.toMatchObject({ code: 'rate-limit' });
  });
});

// ------------------------------------------------------------------ PortableUpdater (GitHub API + download + hand-over)

describe('PortableUpdater', () => {
  const NEW = '1.2.0';
  const exe = exeBytes(NEW, 6000);
  let events: UpdateEvent[];
  let calls: { helper: Array<{ exe: string; plan: string }>; quit: number; installed: string[] };
  let routes: Record<string, () => Response>;
  let fetchLog: string[];

  const sumsText = () => `${sha(exe)}  ${portableName(NEW)}\n`;
  function defaultRoutes(): Record<string, () => Response> {
    const tag = `v${NEW}`;
    return {
      'https://api.github.com/repos/me/chessercool/releases/latest': () => res(Buffer.from(JSON.stringify(releaseJson(NEW, {}, exe))), 200),
      [expectedAssetUrl(repo, tag, SUMS_NAME)]: () => res(Buffer.from(sumsText())),
      [expectedAssetUrl(repo, tag, portableName(NEW))]: () => res(chunked(exe), 200, { 'content-length': String(exe.length) }),
    };
  }
  const fakeFetch: FetchLike = async (u) => { fetchLog.push(u); const r = routes[u]; if (!r) return res(Buffer.alloc(0), 404); return r(); };
  const location = { ok: true as const, exePath: '/apps/ChessVisionAI-1.0.0-portable.exe', dir: '/apps' };

  function make(over: Partial<PortableUpdaterDeps> = {}) {
    return new PortableUpdater({
      currentVersion: '1.0.0', repo, isPackaged: true, location, updatesDir: path.join(work, 'updates'), appPid: 4242,
      getSettings: () => ({ checkOnStartup: true, autoDownload: false, allowPrerelease: false }),
      emit: (e) => events.push(e), fetch: fakeFetch,
      startHelper: async (exe, plan) => { calls.helper.push({ exe, plan }); },
      quit: () => { calls.quit++; }, onInstall: (v) => calls.installed.push(v),
      ...over,
    });
  }
  beforeEach(() => { events = []; calls = { helper: [], quit: 0, installed: [] }; routes = defaultRoutes(); fetchLog = []; });
  const last = () => events.at(-1)!;

  it('says nothing is new when GitHub has the same or an older version', async () => {
    const u = make({ currentVersion: '1.2.0' });
    await u.check();
    expect(events.map((e) => e.type)).toEqual(['checking', 'not-available']);
    events = [];
    await make({ currentVersion: '2.0.0' }).check();
    expect(last()).toMatchObject({ type: 'not-available', currentVersion: '2.0.0' });
  });

  it('detects a newer release and reports date, size, checksum and changelog', async () => {
    const u = make();
    await u.check();
    expect(last()).toMatchObject({ type: 'available', version: NEW, currentVersion: '1.0.0', releaseDate: '2026-12-01T10:00:00.000Z', size: exe.length, sha256: sha(exe), releaseNotes: expect.stringContaining('things') });
    expect((last() as { blocked?: string }).blocked).toBeUndefined();
    expect(fetchLog[0]).toBe('https://api.github.com/repos/me/chessercool/releases/latest');
  });

  it('uses the releases list (highest semver, pre-release only when enabled)', async () => {
    const pre = releaseJson('1.3.0-beta.1', { prerelease: true });
    routes['https://api.github.com/repos/me/chessercool/releases?per_page=15'] = () => res(Buffer.from(JSON.stringify([pre, releaseJson(NEW, {}, exe)])));
    routes[expectedAssetUrl(repo, 'v1.3.0-beta.1', SUMS_NAME)] = () => res(Buffer.from(`${sha(exe)}  ${portableName('1.3.0-beta.1')}\n`));
    const u = make({ getSettings: () => ({ checkOnStartup: true, autoDownload: false, allowPrerelease: true }) });
    await u.check();
    expect(last()).toMatchObject({ type: 'available', version: '1.3.0-beta.1' });
  });

  it('reports rate limits, missing releases, network errors, bad JSON, missing assets and missing checksums', async () => {
    const api = 'https://api.github.com/repos/me/chessercool/releases/latest';
    routes[api] = () => new Response('{}', { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1790000000' } });
    await make().check(); expect(last()).toMatchObject({ type: 'error', code: 'rate-limit', message: expect.stringContaining('limit') });
    routes[api] = () => res(Buffer.alloc(0), 404);
    await make().check(); expect(last()).toMatchObject({ type: 'error', code: 'no-release' });
    routes[api] = () => res(Buffer.from('<html>'));
    await make().check(); expect(last()).toMatchObject({ type: 'error', code: 'invalid-metadata' });
    const noExe = releaseJson(NEW); noExe.assets = [noExe.assets[1]];
    routes[api] = () => res(Buffer.from(JSON.stringify(noExe)));
    await make().check(); expect(last()).toMatchObject({ type: 'error', code: 'no-asset' });
    routes[api] = defaultRoutes()[api];
    routes[expectedAssetUrl(repo, `v${NEW}`, SUMS_NAME)] = () => res(Buffer.from(`${sha(exe)}  something-else.exe\n`));
    await make().check(); expect(last()).toMatchObject({ type: 'error', code: 'no-checksum' });
    routes = defaultRoutes();
    await make({ fetch: async () => { throw new TypeError('fetch failed'); } }).check();
    expect(last()).toMatchObject({ type: 'error', code: 'network', message: expect.stringContaining('internet') });
  });

  it('downloads with progress, verifies SHA-256 and reaches "downloaded"', async () => {
    const u = make(); await u.check(); events = [];
    await u.download();
    const types = events.map((e) => e.type);
    expect(types).toContain('progress');
    expect(types.indexOf('verifying')).toBeGreaterThan(types.lastIndexOf('progress') - 1);
    expect(last()).toMatchObject({ type: 'downloaded', version: NEW, sha256: sha(exe), size: exe.length });
    expect(readFileSync(path.join(work, 'updates', NEW, portableName(NEW))).equals(exe)).toBe(true);
  });

  it('keeps the update offered after an interrupted or corrupt download, and a retry works', async () => {
    const u = make(); await u.check();
    const url = expectedAssetUrl(repo, `v${NEW}`, portableName(NEW));
    routes[url] = () => res(chunked(exe, 4, 2));
    await u.download(); expect(last()).toMatchObject({ type: 'error', code: 'interrupted' });
    const bad = Buffer.from(exe); bad[100] ^= 1;
    routes[url] = () => res(chunked(bad)); await u.download();
    expect(last()).toMatchObject({ type: 'error', code: 'checksum-mismatch' });
    expect(existsSync(path.join(work, 'updates', NEW, portableName(NEW)))).toBe(false);
    routes[url] = () => res(chunked(exe)); await u.download();
    expect(last()).toMatchObject({ type: 'downloaded' });
    expect(calls.helper).toHaveLength(0);
  });

  it('hands over to the helper: plan names the original exe, the verified download, backup, hash and our pid; then quits', async () => {
    const u = make(); await u.check(); await u.download(); events = [];
    expect(await u.install()).toBe(true);
    expect(calls.quit).toBe(1);
    expect(calls.installed).toEqual([NEW]);
    expect(events.map((e) => e.type)).toEqual(['applying']);
    const { exe: helperExe, plan: planFile } = calls.helper[0];
    expect(helperExe).toBe(path.join(work, 'updates', NEW, portableName(NEW)));
    const plan = planSchema.parse(JSON.parse(readFileSync(planFile, 'utf8')));
    expect(plan).toMatchObject({ mode: 'replace', targetPath: location.exePath, sourcePath: helperExe, backupPath: `${location.exePath}.bak`, expectedSha256: sha(exe), expectedSize: exe.length, appPid: 4242, fromVersion: '1.0.0', toVersion: NEW });
    expect(validatePlan(plan, planFile)).toBeNull();
  });

  it('does not install when the download changed on disk after verification', async () => {
    const u = make(); await u.check(); await u.download();
    const f = path.join(work, 'updates', NEW, portableName(NEW));
    const tampered = Buffer.from(exe); tampered[200] ^= 1; writeFileSync(f, tampered);
    expect(await u.install()).toBe(false);
    expect(calls.helper).toHaveLength(0); expect(calls.quit).toBe(0);
    expect(last()).toMatchObject({ type: 'error', code: 'checksum-mismatch' });
    expect(existsSync(f)).toBe(false);
  });

  it('does not quit if the helper cannot be started', async () => {
    const u = make({ startHelper: async () => { throw new Error('spawn EACCES'); } }); await u.check(); await u.download();
    expect(await u.install()).toBe(false);
    expect(calls.quit).toBe(0);
    expect(last()).toMatchObject({ type: 'error', message: expect.stringContaining('Nothing was changed') });
    expect(existsSync(path.join(work, 'updates', PLAN_FILE))).toBe(false);
  });

  it('cannot apply when the original exe location is unknown or write-protected, and says why', async () => {
    const blocked = { ok: false as const, reason: 'The folder C:\\Program Files is write-protected (EACCES). Move the portable .exe to a folder you can write to' };
    const u = make({ location: blocked }); await u.check();
    expect(last()).toMatchObject({ type: 'available', blocked: blocked.reason });
    await u.download();
    expect(last()).toMatchObject({ type: 'error', code: 'blocked', message: blocked.reason });
    expect(fetchLog.some((x) => x.endsWith('portable.exe'))).toBe(false);
    expect(await u.install()).toBe(false);
  });

  it('is disabled in development builds and while the repository owner is a placeholder', async () => {
    const dev = make({ isPackaged: false }); await dev.check();
    expect(last()).toMatchObject({ type: 'disabled' });
    const ph = make({ repo: { owner: 'OWNER', repo: 'chessercool' } }); await ph.check();
    expect(last()).toMatchObject({ type: 'disabled' });
    expect(fetchLog).toHaveLength(0);
  });

  it('restart goes through the helper in restart mode', async () => {
    const u = make();
    expect(await u.restart()).toBe(true);
    const plan = planSchema.parse(JSON.parse(readFileSync(calls.helper[0].plan, 'utf8')));
    expect(plan).toMatchObject({ mode: 'restart', targetPath: location.exePath, appPid: 4242 });
    expect(calls.helper[0].exe).toBe(location.exePath);
    expect(calls.quit).toBe(1);
  });
});

// ------------------------------------------------------------------ the helper

describe('update helper', () => {
  const OLD = Buffer.from('MZ old version of the portable exe '.repeat(40));
  const NEWB = Buffer.from('MZ NEW version of the portable exe '.repeat(55));
  const fast = { exitMs: 4000, renameMs: 1500, launchMs: 1500, pollMs: 15 };
  let dir: string, updates: string, target: string, source: string, userData: string;
  const children: ChildProcess[] = [];

  function setup(version = '1.2.0') {
    dir = mkdtempSync(path.join(tmpdir(), 'cva-helper-'));
    updates = path.join(dir, 'AppData', 'updates'); mkdirSync(path.join(updates, version), { recursive: true });
    userData = path.join(dir, 'AppData');
    target = path.join(dir, 'Docs', 'ChessVisionAI-1.0.0-portable.exe'); mkdirSync(path.dirname(target), { recursive: true });
    source = path.join(updates, version, portableName(version));
    writeFileSync(target, OLD); writeFileSync(source, NEWB);
    writeFileSync(path.join(userData, 'settings.json'), '{"engine":{"threads":4}}');
    writeFileSync(path.join(userData, 'history.db'), 'precious analysis history');
  }
  const plan = (over: Partial<Plan> = {}): Plan => ({
    v: 1, mode: 'replace', targetPath: target, sourcePath: source, backupPath: `${target}.bak`, expectedSha256: sha(NEWB), expectedSize: NEWB.length,
    appPid: 0, fromVersion: '1.0.0', toVersion: '1.2.0', updatesDir: updates, ...over,
  });
  /** A real child process standing in for the old application: alive for `ms`, then exits. */
  function fakeApp(ms: number): number { const c = spawn(process.execPath, ['-e', `setTimeout(()=>{}, ${ms})`], { stdio: 'ignore' }); children.push(c); return c.pid!; }
  /** Deps with real process checks; `newAppStarts` decides whether the launched new app confirms its start. */
  function deps(opts: { newAppStarts?: boolean; died?: boolean } = {}): HelperDeps & { launched: string[]; killed: number[]; logs: string[] } {
    const base = defaultHelperDeps(updates, fast);
    const launched: string[] = [], killed: number[] = [], logs: string[] = [];
    let alive = new Set<number>();
    return {
      ...base, launched, killed, logs,
      log: (l) => logs.push(l),
      launch(exe) {
        launched.push(`${exe}|${readFileSync(exe, 'utf8').slice(0, 6)}`);
        const isNew = readFileSync(exe).equals(NEWB);
        if (isNew && opts.newAppStarts !== false && !opts.died) setTimeout(() => writeFileSync(path.join(updates, MARKER_FILE), JSON.stringify({ version: '1.2.0' })), 60);
        if (isNew) { const pid = 900000 + launched.length; if (!opts.died) alive.add(pid); return pid; }
        return 1;
      },
      isAlive: (pid) => (pid >= 900000 ? alive.has(pid) : base.isAlive(pid)),
      kill: (pid) => { killed.push(pid); alive = new Set(); },
    };
  }
  afterEach(() => { for (const c of children.splice(0)) c.kill('SIGKILL'); });

  it('waits for the app to exit, backs up, replaces, verifies, relaunches and cleans up — user data untouched', async () => {
    setup();
    const pid = fakeApp(400);
    const d = deps(); const t0 = Date.now();
    const r = await runHelper(plan({ appPid: pid }), d);
    expect(r).toMatchObject({ ok: true, fromVersion: '1.0.0', toVersion: '1.2.0' });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(300); // it really waited for the process
    expect(readFileSync(target).equals(NEWB)).toBe(true);
    expect(existsSync(`${target}.bak`)).toBe(false);     // backup deleted only after the new app confirmed its start
    expect(existsSync(`${target}.new`)).toBe(false);
    expect(d.launched).toEqual([`${target}|MZ NEW`]);
    expect(readFileSync(path.join(userData, 'settings.json'), 'utf8')).toBe('{"engine":{"threads":4}}');
    expect(readFileSync(path.join(userData, 'history.db'), 'utf8')).toBe('precious analysis history');
    expect(existsSync(source)).toBe(false);
  });

  it('replaces an exe that is locked while the old app runs (on Windows a running exe cannot be renamed)', async () => {
    setup();
    const appExe = path.join(dir, 'Docs', 'running-app.exe');
    await fsp.copyFile(process.execPath, appExe); await fsp.chmod(appExe, 0o755);
    const child = spawn(appExe, ['-e', 'setTimeout(()=>{}, 800)'], { stdio: 'ignore' }); children.push(child);
    const oldSize = (await fsp.stat(appExe)).size;
    const d = deps();
    const r = await runHelper(plan({ targetPath: appExe, backupPath: `${appExe}.bak`, appPid: child.pid! }), d);
    expect(r.ok).toBe(true);
    expect(readFileSync(appExe).equals(NEWB)).toBe(true);
    expect(oldSize).toBeGreaterThan(NEWB.length);
  }, 30_000);

  it('retries while the file is still in use by the launcher', async () => {
    setup();
    const real = fsp.rename.bind(fsp); let busy = 3;
    vi.spyOn(fsp, 'rename').mockImplementation(async (a, b) => { if (String(a) === target && busy-- > 0) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return real(a, b); });
    const r = await runHelper(plan({ appPid: fakeApp(50) }), deps());
    expect(r.ok).toBe(true); expect(busy).toBeLessThan(0);
    expect(readFileSync(target).equals(NEWB)).toBe(true);
  });

  it('changes nothing and does not relaunch when the app never exits', async () => {
    setup();
    const d = deps(); const pid = fakeApp(10_000);
    const r = await runHelper(plan({ appPid: pid }), { ...d, timeouts: { ...fast, exitMs: 200 } });
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('did not close') });
    expect(readFileSync(target).equals(OLD)).toBe(true); expect(d.launched).toEqual([]);
  });

  it('refuses a source that no longer matches the expected SHA-256, keeps the old version and relaunches it', async () => {
    setup(); writeFileSync(source, Buffer.concat([NEWB.subarray(0, 100), Buffer.from('X'), NEWB.subarray(101)]));
    const d = deps();
    const r = await runHelper(plan({ appPid: fakeApp(30) }), d);
    expect(r).toMatchObject({ ok: false, rolledBack: true });
    expect(readFileSync(target).equals(OLD)).toBe(true); expect(existsSync(`${target}.bak`)).toBe(false);
    expect(d.launched).toEqual([`${target}|MZ old`]);
  });

  it('rolls back when copying the new file fails halfway', async () => {
    setup();
    vi.spyOn(fsp, 'copyFile').mockRejectedValueOnce(Object.assign(new Error('disk full'), { code: 'ENOSPC' }));
    const d = deps();
    const r = await runHelper(plan({ appPid: fakeApp(30) }), d);
    expect(r).toMatchObject({ ok: false, rolledBack: true, error: expect.stringContaining('previous version was restored') });
    expect(readFileSync(target).equals(OLD)).toBe(true);
    expect(existsSync(`${target}.bak`)).toBe(false); expect(existsSync(`${target}.new`)).toBe(false);
    expect(d.launched).toEqual([`${target}|MZ old`]);
  });

  it('rolls back and relaunches the old version when the new app never confirms a successful start', async () => {
    setup();
    const d = deps({ newAppStarts: false });
    const r = await runHelper(plan({ appPid: fakeApp(30) }), d);
    expect(r).toMatchObject({ ok: false, rolledBack: true });
    expect(d.killed).toHaveLength(1);
    expect(readFileSync(target).equals(OLD)).toBe(true);
    expect(existsSync(`${target}.bak`)).toBe(false);
    expect(d.launched).toEqual([`${target}|MZ NEW`, `${target}|MZ old`]);
    expect(readFileSync(path.join(userData, 'history.db'), 'utf8')).toBe('precious analysis history');
  });

  it('rolls back when the new app dies right after launch', async () => {
    setup();
    const d = deps({ died: true });
    const r = await runHelper(plan({ appPid: fakeApp(30) }), d);
    expect(r).toMatchObject({ ok: false, rolledBack: true });
    expect(readFileSync(target).equals(OLD)).toBe(true);
  });

  it('restart mode only relaunches after the app has exited', async () => {
    setup();
    const d = deps();
    const r = await runHelper({ v: 1, mode: 'restart', targetPath: target, appPid: fakeApp(100), fromVersion: '1.0.0', toVersion: '1.0.0', updatesDir: updates }, d);
    expect(r.ok).toBe(true);
    expect(d.launched).toEqual([`${target}|MZ old`]); expect(readFileSync(target).equals(OLD)).toBe(true);
  });

  it('helperMain: reads and validates the plan, writes result.json (before relaunching), removes the plan', async () => {
    setup();
    const planFile = path.join(updates, PLAN_FILE);
    writeFileSync(planFile, JSON.stringify(plan({ appPid: fakeApp(50) })));
    const d = deps();
    const seenAtLaunch: boolean[] = [];
    const origLaunch = d.launch.bind(d);
    d.launch = (exe) => { seenAtLaunch.push(existsSync(path.join(updates, RESULT_FILE))); return origLaunch(exe); };
    expect(await helperMain(planFile, d)).toBe(0);
    expect(JSON.parse(readFileSync(path.join(updates, RESULT_FILE), 'utf8'))).toMatchObject({ ok: true, toVersion: '1.2.0' });
    expect(existsSync(planFile)).toBe(false);
    expect(readFileSync(target).equals(NEWB)).toBe(true);
  });

  it('helperMain: a rejected or corrupt plan changes nothing', async () => {
    setup();
    const planFile = path.join(updates, PLAN_FILE);
    const evil = plan({ appPid: 1, targetPath: path.join(dir, 'Docs', '..', 'victim.exe') });
    writeFileSync(planFile, JSON.stringify(evil));
    const d = deps();
    expect(await helperMain(planFile, d)).toBe(2);
    expect(d.launched).toEqual([]); expect(readFileSync(target).equals(OLD)).toBe(true);
    expect(JSON.parse(readFileSync(path.join(updates, RESULT_FILE), 'utf8'))).toMatchObject({ ok: false });
    writeFileSync(planFile, '{not json'); expect(await helperMain(planFile, d)).toBe(2);
  });

  it('validatePlan rejects unsafe plans (path traversal, foreign source, wrong names) and accepts good ones', () => {
    setup();
    const planFile = path.join(updates, PLAN_FILE);
    const ok = plan({ appPid: 5 });
    expect(validatePlan(ok, planFile)).toBeNull();
    expect(validatePlan({ ...ok, targetPath: 'relative.exe' }, planFile)).toMatch(/unsafe/);
    expect(validatePlan({ ...ok, sourcePath: path.join(dir, 'elsewhere', portableName('1.2.0')) }, planFile)).toMatch(/outside/);
    expect(validatePlan({ ...ok, sourcePath: path.join(updates, '1.2.0', 'evil.exe') }, planFile)).toMatch(/name/);
    expect(validatePlan({ ...ok, sourcePath: path.join(updates, '1.2.0', portableName('1.9.9')) }, planFile)).toMatch(/name/);
    expect(validatePlan({ ...ok, backupPath: path.join(dir, 'other.bak') }, planFile)).toMatch(/backup/);
    expect(validatePlan({ ...ok, targetPath: path.join(dir, 'Docs', 'x.dll'), backupPath: path.join(dir, 'Docs', 'x.dll.bak') }, planFile)).toMatch(/exe/);
    expect(validatePlan({ ...ok, updatesDir: path.join(dir, 'else') }, planFile)).toMatch(/updates folder/);
    expect(validatePlan({ ...ok, toVersion: 'banana' }, planFile)).toMatch(/version/);
    expect(validatePlan({ ...ok, sourcePath: ok.targetPath }, planFile)).not.toBeNull();
    // Windows-style paths
    const w = { ...ok, targetPath: 'C:\\Users\\a\\Docs\\app.exe', backupPath: 'c:\\users\\a\\docs\\app.exe.bak', updatesDir: 'C:\\Users\\a\\AppData\\Roaming\\Chess Vision AI\\updates', sourcePath: 'C:\\Users\\a\\AppData\\Roaming\\Chess Vision AI\\updates\\1.2.0\\ChessVisionAI-1.2.0-portable.exe' };
    expect(validatePlan(w, 'C:\\Users\\a\\AppData\\Roaming\\Chess Vision AI\\updates\\plan.json', 'win32')).toBeNull();
  });

  it('records helper failures in the update history', () => {
    const h = [{ version: '1.2.0', from: '1.0.0', at: 'x', outcome: 'installing' as const }];
    expect(applyHelperFailure(h, { from: '1.0.0', version: '1.2.0', at: 'y', note: 'rolled back' })[0]).toMatchObject({ outcome: 'failed', note: 'rolled back' });
    expect(applyHelperFailure([], { from: '1.0.0', version: '1.2.0', at: 'y', note: 'rolled back' })).toHaveLength(1);
  });

  it('default timeouts allow a slow launcher and a slow first start', () => {
    expect(DEFAULT_TIMEOUTS.exitMs).toBeGreaterThanOrEqual(30_000);
    expect(DEFAULT_TIMEOUTS.launchMs).toBeGreaterThanOrEqual(60_000);
  });
});
