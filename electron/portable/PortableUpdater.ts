import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { UpdateError, checksumFor, isAllowedDownloadUrl, releasesApiUrl, repoIsValid, selectRelease, type ReleaseMeta, type RepoRef, type UpdateErrorCode } from '../../shared/releases';
import type { AppSettings, UpdateEvent } from '../../shared/types';
import { nullLogger, type Logger } from '../logger';
import { decideUpdate } from '../updater';
import { downloadVerified, networkError, rateLimitMessage, readLimited, safeGet, sha256File, type FetchLike } from './download';
import { PLAN_FILE, RESULT_FILE, MARKER_FILE, type Plan } from './helper';
import type { PortableLocation } from './locate';

/**
 * Self-update for the single-file portable build (electron-updater cannot replace a portable .exe).
 *
 *   check     GitHub Releases API → validated release → SHA256SUMS.txt → newer-version decision
 *   download  HTTPS, allow-listed hosts → <updates>/<version>/ChessVisionAI-<v>-portable.exe.part → size + SHA-256 + "MZ" → rename
 *   install   re-verify, write plan.json, start the helper (the verified new .exe), quit; the helper waits for this process
 *             to exit, moves the old .exe to <name>.exe.bak, copies the new one in, verifies it, launches it, waits for
 *             the new app to confirm a successful start, then deletes the backup — or rolls back (see helper.ts).
 *
 * User data lives in %APPDATA%\Chess Vision AI and is never touched: only the .exe is replaced.
 */
export interface PortableUpdaterDeps {
  currentVersion: string;
  repo: RepoRef;
  isPackaged: boolean;
  location: PortableLocation;
  updatesDir: string;
  appPid: number;
  getSettings: () => AppSettings['updates'];
  emit: (e: UpdateEvent) => void;
  fetch: FetchLike;
  /** Start `exe` (detached) in helper mode for `planFile`; resolves once the process has really started, rejects otherwise. */
  startHelper: (exe: string, planFile: string) => Promise<void>;
  quit: () => void;
  onInstall?: (version: string) => void;
  logger?: Logger;
  now?: () => number;
  validateFile?: (file: string) => Promise<boolean>;
  timeoutMs?: number;
}

export interface UpdateController {
  readonly disabled: string | null;
  applySettings(): void;
  check(): Promise<void>;
  download(): Promise<void>;
  install(): boolean | Promise<boolean>;
  restart?(): Promise<boolean>;
}

type State = 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'applying';

export class PortableUpdater implements UpdateController {
  private state: State = 'idle';
  private release: ReleaseMeta | null = null;
  private sha256 = '';
  private file = '';
  private readonly log: Logger;
  readonly disabled: string | null;

  constructor(private readonly d: PortableUpdaterDeps) {
    this.log = (d.logger ?? nullLogger).child('portable-updater');
    this.disabled = !d.isPackaged ? 'Updates are only available in the packaged application.'
      : !repoIsValid(d.repo) ? 'The GitHub repository for updates has not been configured for this build (run `npm run configure:repo`).' : null;
  }

  applySettings(): void { /* settings are read when checking */ }

  /** Why an update could not be applied right now (null = fine). */
  private get blocked(): string | null { return this.d.location.ok ? null : this.d.location.reason; }

  async check(): Promise<void> {
    if (this.disabled) { this.d.emit({ type: 'disabled', reason: this.disabled }); return; }
    if (this.state === 'checking' || this.state === 'downloading' || this.state === 'applying') return;
    if (this.state === 'downloaded' && this.release) { this.d.emit({ type: 'downloaded', version: this.release.version, sha256: this.sha256, size: this.release.exeSize }); return; }
    this.state = 'checking';
    this.d.emit({ type: 'checking' });
    try {
      const allowPre = this.d.getSettings().allowPrerelease;
      const json = await this.getJson(releasesApiUrl(this.d.repo, allowPre));
      const sel = selectRelease(json, this.d.repo, { allowPrerelease: allowPre });
      if (!sel.ok) throw new UpdateError(sel.code, sel.message);
      const rel = sel.release;
      const decision = decideUpdate(this.d.currentVersion, rel.version, allowPre);
      if (decision.action === 'ignore') {
        this.log.info('no newer release', { advertised: rel.version, reason: decision.reason });
        this.state = 'idle'; this.release = null;
        this.d.emit({ type: 'not-available', currentVersion: this.d.currentVersion });
        return;
      }
      const sums = await this.getText(rel.sumsUrl, 64 * 1024);
      this.sha256 = checksumFor(sums, rel.exeName);
      this.release = rel;
      this.state = 'available';
      this.d.emit({
        type: 'available', version: rel.version, currentVersion: this.d.currentVersion, releaseNotes: rel.changelog || undefined,
        releaseDate: rel.releaseDate || undefined, size: rel.exeSize, sha256: this.sha256, blocked: this.blocked ?? undefined,
      });
      if (!this.blocked && this.d.getSettings().autoDownload) void this.download();
    } catch (e) { this.fail(e); }
  }

  async download(): Promise<void> {
    if (this.disabled) { this.d.emit({ type: 'disabled', reason: this.disabled }); return; }
    if (this.state !== 'available' || !this.release) return;
    const rel = this.release;
    if (this.blocked) { this.d.emit({ type: 'error', code: 'blocked', message: this.blocked }); return; }
    this.state = 'downloading';
    const dest = path.join(this.d.updatesDir, rel.version, rel.exeName);
    try {
      // A previous, fully verified download of the same release is reused.
      if (await this.alreadyDownloaded(dest, rel)) {
        this.finishDownload(dest, rel);
        return;
      }
      await downloadVerified({
        url: rel.exeUrl, dest, expectedSize: rel.exeSize, expectedSha256: this.sha256, fetch: this.d.fetch, now: this.d.now,
        validateFile: this.d.validateFile,
        onProgress: (p) => this.d.emit({ type: 'progress', percent: Math.round((p.transferred / p.total) * 1000) / 10, bytesPerSecond: p.bytesPerSecond, transferred: p.transferred, total: p.total }),
        onVerifying: () => this.d.emit({ type: 'verifying' }),
      });
      this.finishDownload(dest, rel);
    } catch (e) { this.fail(e); }
  }

  private finishDownload(dest: string, rel: ReleaseMeta): void {
    this.file = dest; this.state = 'downloaded';
    this.d.emit({ type: 'downloaded', version: rel.version, sha256: this.sha256, size: rel.exeSize });
  }

  private async alreadyDownloaded(dest: string, rel: ReleaseMeta): Promise<boolean> {
    const st = await fsp.stat(dest).catch(() => null);
    if (!st || st.size !== rel.exeSize) return false;
    this.d.emit({ type: 'verifying' });
    return (await sha256File(dest)) === this.sha256;
  }

  /** "Update now": re-verify, hand over to the helper, quit. Returns false (and reports why) if it could not start. */
  async install(): Promise<boolean> {
    if (this.state !== 'downloaded' || !this.release || !this.file) return false;
    const loc = this.d.location;
    if (!loc.ok) { this.d.emit({ type: 'error', code: 'blocked', message: loc.reason }); return false; }
    const rel = this.release;
    this.state = 'applying';
    this.d.emit({ type: 'applying', version: rel.version });
    try {
      const st = await fsp.stat(this.file);
      if (st.size !== rel.exeSize || (await sha256File(this.file)) !== this.sha256) {
        await fsp.rm(this.file, { force: true });
        throw new UpdateError('checksum-mismatch', 'The downloaded update changed on disk and was discarded. Nothing was installed. Download it again.');
      }
      const plan: Plan = {
        v: 1, mode: 'replace', targetPath: loc.exePath, sourcePath: this.file, backupPath: `${loc.exePath}.bak`,
        expectedSha256: this.sha256, expectedSize: rel.exeSize, appPid: this.d.appPid,
        fromVersion: this.d.currentVersion, toVersion: rel.version, updatesDir: this.d.updatesDir,
      };
      const planFile = await this.writePlan(plan);
      try { this.d.onInstall?.(rel.version); } catch (e) { this.log.warn('could not record install attempt', { message: (e as Error).message }); }
      try { await this.d.startHelper(this.file, planFile); }
      catch (e) {
        await fsp.rm(planFile, { force: true }).catch(() => undefined);
        throw new UpdateError('failed', `The update helper could not be started (${(e as Error).message.slice(0, 120)}). Nothing was changed.`);
      }
      this.log.info('helper started; quitting for update', { version: rel.version });
      this.d.quit();
      return true;
    } catch (e) {
      this.state = this.file && (await fsp.stat(this.file).catch(() => null)) ? 'downloaded' : 'available';
      this.fail(e, false);
      return false;
    }
  }

  /** Restart the app through the helper (used after an update, or on request). */
  async restart(): Promise<boolean> {
    const loc = this.d.location;
    if (!loc.ok) { this.d.emit({ type: 'error', code: 'blocked', message: loc.reason }); return false; }
    try {
      const plan: Plan = { v: 1, mode: 'restart', targetPath: loc.exePath, appPid: this.d.appPid, fromVersion: this.d.currentVersion, toVersion: this.d.currentVersion, updatesDir: this.d.updatesDir };
      const planFile = await this.writePlan(plan);
      await this.d.startHelper(loc.exePath, planFile);
      this.d.quit();
      return true;
    } catch (e) {
      this.d.emit({ type: 'error', code: 'failed', message: `Could not restart the application: ${(e as Error).message.slice(0, 160)}` });
      return false;
    }
  }

  private async writePlan(plan: Plan): Promise<string> {
    await fsp.mkdir(this.d.updatesDir, { recursive: true });
    await fsp.rm(path.join(this.d.updatesDir, RESULT_FILE), { force: true });
    await fsp.rm(path.join(this.d.updatesDir, MARKER_FILE), { force: true });
    const planFile = path.join(this.d.updatesDir, PLAN_FILE);
    const tmp = `${planFile}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(plan));
    await fsp.rename(tmp, planFile);
    return planFile;
  }

  // ------------------------------------------------------------------ network helpers

  private async getResponse(url: string, headers: Record<string, string>): Promise<Response> {
    const signal = AbortSignal.timeout(this.d.timeoutMs ?? 20_000);
    const res = await safeGet(url, this.d.fetch, (u) => u.startsWith('https://api.github.com/') || isAllowedDownloadUrl(u), signal, headers);
    if (res.status === 404) throw new UpdateError('no-release', 'No release has been published yet.');
    if (res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0')) throw new UpdateError('rate-limit', rateLimitMessage(res));
    if (res.status !== 200) throw new UpdateError('network', `GitHub answered with status ${res.status}.`);
    return res;
  }
  private async getJson(url: string): Promise<unknown> {
    const res = await this.getResponse(url, { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' });
    const text = await readLimited(res, 2 * 1024 * 1024);
    try { return JSON.parse(text); } catch { throw new UpdateError('invalid-metadata', 'GitHub returned release information that could not be read.'); }
  }
  private async getText(url: string, max: number): Promise<string> {
    return readLimited(await this.getResponse(url, {}), max);
  }

  private fail(e: unknown, resetState = true): void {
    const err = e instanceof UpdateError ? e : networkError(e);
    this.log.warn('update error', { code: err.code, message: err.message });
    if (resetState) {
      // A failed download keeps the update offered so the user can retry; a failed check returns to idle.
      this.state = this.state === 'downloading' ? 'available' : 'idle';
    }
    this.d.emit({ type: 'error', message: err.message, code: err.code satisfies UpdateErrorCode });
  }
}
