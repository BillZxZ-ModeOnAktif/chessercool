import type { EventEmitter } from 'node:events';
import { compareSemver, isPrerelease, parseSemver } from '../shared/semver';
import type { AppSettings, UpdateEvent } from '../shared/types';
import { nullLogger, type Logger } from './logger';

/** The slice of electron-updater's AppUpdater that we use (lets tests substitute a fake). */
export interface UpdaterLike extends EventEmitter {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  allowDowngrade: boolean;
  allowPrerelease: boolean;
  /** Always download the whole installer (differential downloads are not verified for this project). */
  disableDifferentialDownload?: boolean;
  checkForUpdates(): Promise<unknown>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
  setFeedURL(options: { provider: 'github'; owner: string; repo: string } | { provider: 'generic'; url: string }): void;
}

/** What the app (and the Windows E2E self-test) needs from an updater. */
export interface UpdateController {
  readonly disabled: string | null;
  applySettings(): void;
  check(): Promise<void>;
  download(): Promise<void>;
  install(): boolean | Promise<boolean>;
}

export interface RepoConfig { owner: string; repo: string }

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
export const PLACEHOLDER_OWNER = 'OWNER';

export function validateRepo(r: RepoConfig): string | null {
  if (!OWNER_RE.test(r.owner) || !REPO_RE.test(r.repo)) return 'The GitHub repository is not configured correctly.';
  if (r.owner === PLACEHOLDER_OWNER) return 'The GitHub repository owner has not been configured for this build (run `npm run configure:repo`).';
  return null;
}

export type Offer = { action: 'offer'; version: string } | { action: 'ignore'; reason: 'same' | 'older' | 'invalid' | 'prerelease-disabled' };

/**
 * Decide whether an advertised version should be offered. Never offers a downgrade or the same version,
 * and hides pre-releases unless the user opted in (or is already running one).
 */
export function decideUpdate(current: string, offered: string, allowPrerelease: boolean): Offer {
  const cmp = compareSemver(offered, current);
  if (cmp === null || !parseSemver(offered)) return { action: 'ignore', reason: 'invalid' };
  if (cmp === 0) return { action: 'ignore', reason: 'same' };
  if (cmp < 0) return { action: 'ignore', reason: 'older' };
  if (isPrerelease(offered) && !allowPrerelease && !isPrerelease(current)) return { action: 'ignore', reason: 'prerelease-disabled' };
  return { action: 'offer', version: offered.replace(/^v/, '') };
}

type State = 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded';

export interface UpdaterDeps {
  updater: UpdaterLike;
  currentVersion: string;
  isPackaged: boolean;
  repo: RepoConfig;
  getSettings: () => AppSettings['updates'];
  emit: (e: UpdateEvent) => void;
  /** Called just before the installer is launched, so the attempt can be recorded and checked after the restart. */
  onInstall?: (version: string) => void;
  logger?: Logger;
  /** Update-test builds only (see main.ts): a local feed instead of GitHub. Never set in release builds. */
  testFeedUrl?: string;
}

/**
 * GitHub-Releases updater policy around electron-updater:
 *   HTTPS-only GitHub provider fixed in code (no user-supplied feed), no downgrades, no silent install,
 *   explicit restart prompt, errors never leave the service stuck, user data is untouched (it lives outside the install dir).
 * electron-updater verifies the downloaded installer's SHA-512 against latest.yml and, for signed builds,
 * the publisher signature. See docs/UPDATES.md for what this does and does not guarantee.
 */
export class UpdaterService {
  private state: State = 'idle';
  private offered: string | null = null;
  private readonly log: Logger;
  private readonly disabledReason: string | null;

  constructor(private readonly d: UpdaterDeps) {
    this.log = (d.logger ?? nullLogger).child('updater');
    this.disabledReason = !d.isPackaged
      ? 'Updates are only available in the packaged application.'
      : validateRepo(d.repo);
    if (this.disabledReason) return;
    const u = d.updater;
    u.setFeedURL(d.testFeedUrl ? { provider: 'generic', url: d.testFeedUrl } : { provider: 'github', owner: d.repo.owner, repo: d.repo.repo });
    u.allowDowngrade = false;
    u.disableDifferentialDownload = true;
    u.autoInstallOnAppQuit = false;
    u.autoDownload = false;
    this.applySettings();

    u.on('checking-for-update', () => d.emit({ type: 'checking' }));
    u.on('update-available', (info: { version: string; releaseNotes?: unknown }) => this.onAvailable(info));
    u.on('update-not-available', () => { this.state = 'idle'; d.emit({ type: 'not-available', currentVersion: d.currentVersion }); });
    u.on('download-progress', (p: { percent: number; bytesPerSecond: number; transferred: number; total: number }) =>
      d.emit({ type: 'progress', percent: Math.round(p.percent * 10) / 10, bytesPerSecond: p.bytesPerSecond, transferred: p.transferred, total: p.total }));
    u.on('update-downloaded', (info: { version: string }) => {
      this.state = 'downloaded';
      this.offered = info.version;
      d.emit({ type: 'downloaded', version: info.version });
    });
    u.on('error', (err: Error) => this.onError(err));
  }

  get disabled(): string | null { return this.disabledReason; }

  /** Re-read the user's update preferences (call after settings change). */
  applySettings(): void {
    if (this.disabledReason) return;
    this.d.updater.allowPrerelease = this.d.getSettings().allowPrerelease;
  }

  async check(): Promise<void> {
    if (this.disabledReason) { this.d.emit({ type: 'disabled', reason: this.disabledReason }); return; }
    if (this.state === 'checking' || this.state === 'downloading') return;
    if (this.state === 'downloaded' && this.offered) { this.d.emit({ type: 'downloaded', version: this.offered }); return; }
    this.applySettings();
    this.state = 'checking';
    try {
      await this.d.updater.checkForUpdates();
    } catch (e) {
      this.onError(e as Error);
    }
  }

  async download(): Promise<void> {
    if (this.disabledReason) { this.d.emit({ type: 'disabled', reason: this.disabledReason }); return; }
    if (this.state !== 'available') return;
    this.state = 'downloading';
    try {
      await this.d.updater.downloadUpdate();
    } catch (e) {
      this.onError(e as Error);
    }
  }

  /** Quit, run the installer and relaunch. Only valid after a verified download. */
  install(): boolean {
    if (this.state !== 'downloaded') return false;
    this.log.info('installing update', { version: this.offered });
    try { this.d.onInstall?.(this.offered ?? ''); } catch (e) { this.log.warn('could not record install attempt', { message: (e as Error).message }); }
    // Silent: the wizard is not shown again for an update. It reinstalls into the folder the user chose and relaunches the app.
    this.d.emit({ type: 'applying', version: this.offered ?? '' });
    this.d.updater.quitAndInstall(true, true);
    return true;
  }

  private onAvailable(info: { version: string; releaseNotes?: unknown; releaseDate?: unknown }): void {
    const s = this.d.getSettings();
    const decision = decideUpdate(this.d.currentVersion, info.version, s.allowPrerelease);
    if (decision.action === 'ignore') {
      this.log.info('ignoring advertised version', { version: info.version, reason: decision.reason });
      this.state = 'idle';
      this.d.emit({ type: 'not-available', currentVersion: this.d.currentVersion });
      return;
    }
    this.state = 'available';
    this.offered = decision.version;
    const notes = typeof info.releaseNotes === 'string' ? info.releaseNotes : undefined;
    this.d.emit({ type: 'available', version: decision.version, currentVersion: this.d.currentVersion, releaseNotes: notes?.slice(0, 4000), releaseDate: typeof info.releaseDate === 'string' && !Number.isNaN(Date.parse(info.releaseDate)) ? info.releaseDate : undefined });
    if (s.autoDownload) void this.download();
  }

  private onError(err: Error): void {
    this.log.warn('update error', { message: err.message });
    // A failed download keeps the update offered so the user can retry; anything else returns to idle.
    this.state = this.state === 'downloading' ? 'available' : 'idle';
    const msg = /ENOTFOUND|ECONNREFUSED|ETIMEDOUT|net::|network|offline/i.test(err.message)
      ? 'Could not reach GitHub. Check your internet connection and try again.'
      : /sha512|checksum|signature/i.test(err.message)
        ? 'The downloaded update failed verification and was discarded. Nothing was installed.'
        : `Update failed: ${err.message.split('\n')[0].slice(0, 200)}`;
    this.d.emit({ type: 'error', message: msg });
  }
}
