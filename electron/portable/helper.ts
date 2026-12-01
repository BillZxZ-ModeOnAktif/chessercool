import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, constants as FS, promises as fsp } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { EXE_RE } from '../../shared/releases';
import { parseSemver } from '../../shared/semver';
import { sha256File } from './download';

/**
 * The update helper. It runs as a SEPARATE process (the freshly downloaded, already verified portable .exe started with
 * `CVA_UPDATE_PLAN=<plan.json>` in its environment), so it does not depend on any file of the application that is being replaced.
 *
 * It never runs commands taken from metadata: the only program it ever starts is `targetPath` (the original portable
 * .exe, taken from the launcher's PORTABLE_EXECUTABLE_FILE by the main app) and the only files it touches are
 * `targetPath`, `targetPath.bak`, `targetPath.new`, the verified source in the updates folder, and the folder's
 * plan/result/marker/log files.
 */

/** The helper is selected by this environment variable (an argument could be mangled by the portable launcher's quoting). */
export const HELPER_ENV = 'CVA_UPDATE_PLAN';
export const PLAN_FILE = 'plan.json';
export const RESULT_FILE = 'result.json';
export const MARKER_FILE = 'launch-ok.json';
export const LOG_FILE = 'helper.log';

export const planSchema = z.object({
  v: z.literal(1),
  mode: z.enum(['replace', 'restart']),
  targetPath: z.string().min(3).max(1024),
  sourcePath: z.string().max(1024).optional(),
  backupPath: z.string().max(1024).optional(),
  expectedSha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  expectedSize: z.number().int().positive().optional(),
  appPid: z.number().int().positive(),
  fromVersion: z.string().max(64),
  toVersion: z.string().max(64),
  updatesDir: z.string().min(3).max(1024),
});
export type Plan = z.infer<typeof planSchema>;

export const resultSchema = z.object({
  ok: z.boolean(),
  mode: z.enum(['replace', 'restart']),
  fromVersion: z.string().max(64),
  toVersion: z.string().max(64),
  rolledBack: z.boolean().optional(),
  error: z.string().max(500).optional(),
  at: z.string().max(40),
});
export type HelperResult = z.infer<typeof resultSchema>;

/** Structural checks on a plan file. Returns a reason string, or null when the plan is acceptable. */
export function validatePlan(plan: Plan, planFile: string, platform: NodeJS.Platform = process.platform): string | null {
  const P = platform === 'win32' ? path.win32 : path.posix;
  const n = (p: string) => (platform === 'win32' ? P.normalize(p).toLowerCase() : P.normalize(p));
  const inside = (child: string, parent: string) => n(child).startsWith(n(parent).replace(/[\\/]+$/, '') + P.sep);
  for (const p of [plan.targetPath, plan.updatesDir, plan.sourcePath, plan.backupPath]) {
    if (p !== undefined && (!P.isAbsolute(p) || p.includes('\0') || p.split(/[\\/]/).includes('..'))) return 'plan contains a relative or unsafe path';
  }
  if (n(P.dirname(planFile)) !== n(plan.updatesDir)) return 'plan is not stored in its updates folder';
  if (!/\.exe$/i.test(plan.targetPath)) return 'target is not an .exe';
  if (!parseSemver(plan.fromVersion) || !parseSemver(plan.toVersion)) return 'invalid version';
  if (plan.mode === 'restart') return null;
  if (!plan.sourcePath || !plan.backupPath || !plan.expectedSha256 || !plan.expectedSize) return 'replace plan is incomplete';
  const m = EXE_RE.exec(P.basename(plan.sourcePath));
  if (!m || m[1] !== plan.toVersion) return 'source file name does not match the target version';
  if (!inside(plan.sourcePath, plan.updatesDir)) return 'source is outside the updates folder';
  if (n(plan.sourcePath) === n(plan.targetPath)) return 'source and target are the same file';
  if (n(plan.backupPath) !== n(`${plan.targetPath}.bak`)) return 'backup path is not <target>.bak';
  return null;
}

export interface HelperDeps {
  isAlive(pid: number): boolean;
  kill(pid: number): void;
  /** Start the program detached; resolves to its pid. */
  launch(exe: string): number | undefined;
  sleep(ms: number): Promise<void>;
  now(): number;
  log(line: string): void;
  /** Persist the outcome (result.json). Called BEFORE the app is relaunched so the relaunched app can read it. */
  persist?(r: HelperResult): Promise<void>;
  timeouts: { exitMs: number; renameMs: number; launchMs: number; pollMs: number };
}

export const DEFAULT_TIMEOUTS = { exitMs: 60_000, renameMs: 60_000, launchMs: 90_000, pollMs: 250 };

const exists = (p: string) => fsp.stat(p).then(() => true, () => false);
const RETRY_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY']);

class StepError extends Error {}

export async function runHelper(plan: Plan, deps: HelperDeps): Promise<HelperResult> {
  const { timeouts: T, log } = deps;
  const markerPath = path.join(plan.updatesDir, MARKER_FILE);
  const { targetPath: target, sourcePath: source, backupPath: backup, expectedSha256, expectedSize } = plan as Required<Pick<Plan, 'targetPath' | 'sourcePath' | 'backupPath' | 'expectedSha256' | 'expectedSize'>>;
  const stamp = () => new Date(deps.now()).toISOString();
  const result = (r: Omit<HelperResult, 'mode' | 'fromVersion' | 'toVersion' | 'at'>): HelperResult => ({ mode: plan.mode, fromVersion: plan.fromVersion, toVersion: plan.toVersion, at: stamp(), ...r });
  const finish = async (r: HelperResult, relaunch: boolean): Promise<HelperResult> => {
    log(`result: ok=${r.ok} rolledBack=${r.rolledBack ?? 'n/a'} ${r.error ?? ''}`.trim());
    try { await deps.persist?.(r); } catch { /* best effort */ }
    if (relaunch) deps.launch(target);
    return r;
  };
  const until = async (cond: () => boolean | Promise<boolean>, ms: number): Promise<boolean> => {
    const end = deps.now() + ms;
    for (;;) {
      if (await cond()) return true;
      if (deps.now() >= end) return false;
      await deps.sleep(T.pollMs);
    }
  };
  /** Retries while Windows still reports the file as in use (the old app and its launcher take a moment to let go). */
  const retry = async <R>(what: string, fn: () => Promise<R>): Promise<R> => {
    const end = deps.now() + T.renameMs;
    for (;;) {
      try { return await fn(); }
      catch (e) {
        const code = (e as NodeJS.ErrnoException).code ?? '';
        if (!RETRY_CODES.has(code) || deps.now() >= end) throw new StepError(`${what} failed (${code || (e as Error).message})`);
        await deps.sleep(T.pollMs * 2);
      }
    }
  };

  log(`helper start: ${plan.mode} ${plan.fromVersion} -> ${plan.toVersion}, waiting for app pid ${plan.appPid}`);
  if (!(await until(() => !deps.isAlive(plan.appPid), T.exitMs))) {
    log('the application did not exit; nothing was changed');
    return finish(result({ ok: false, error: 'The application did not close in time, so nothing was changed.' }), false);
  }

  if (plan.mode === 'restart') {
    return finish(result({ ok: true }), true);
  }

  const staged = `${target}.new`;
  let backedUp = false;
  let origSize = 0;

  const verify = async (file: string, what: string) => {
    const st = await fsp.stat(file).catch(() => null);
    if (!st || st.size !== expectedSize) throw new StepError(`${what} has the wrong size`);
    if ((await sha256File(file)) !== expectedSha256) throw new StepError(`${what} does not match the expected SHA-256`);
  };

  /** Put the previous version back. Safe to call when nothing was replaced yet. */
  const rollback = async (): Promise<boolean> => {
    try {
      await fsp.rm(staged, { force: true }).catch(() => undefined);
      if (!backedUp) return true;
      if (await exists(target)) await retry('removing the new file', () => fsp.rm(target, { force: true }));
      await retry('restoring the backup', () => fsp.rename(backup, target));
      const st = await fsp.stat(target);
      if (st.size !== origSize) throw new StepError('restored file has an unexpected size');
      backedUp = false;
      log('previous version restored');
      return true;
    } catch (e) {
      log(`ROLLBACK FAILED: ${(e as Error).message}. The previous version is kept as ${backup}`);
      return false;
    }
  };

  try {
    await verify(source, 'the downloaded update');
    const st = await fsp.stat(target).catch(() => null);
    if (!st?.isFile()) throw new StepError('the original portable .exe is missing');
    origSize = st.size;

    await fsp.rm(backup, { force: true });
    await fsp.rm(staged, { force: true });
    // Renaming proves the original is no longer locked by the old app or its launcher, and keeps the old version intact.
    await retry('moving the old version aside', () => fsp.rename(target, backup));
    backedUp = true;
    log('old version moved to backup');
    await fsp.copyFile(source, staged, FS.COPYFILE_EXCL);
    await verify(staged, 'the copied update');
    await fsp.rename(staged, target);
    await verify(target, 'the replaced file');
    log('replacement verified');
  } catch (e) {
    const msg = (e as Error).message;
    log(`replace failed: ${msg}`);
    const restored = await rollback();
    // Never leave the user without a running app (only when the original file is in place).
    return finish(result({ ok: false, rolledBack: restored, error: restored ? `Update failed (${msg}). The previous version was restored.` : `Update failed (${msg}) and the previous version could not be restored automatically; it is saved as ${backup}.` }), restored);
  }

  await fsp.rm(markerPath, { force: true });
  const pid = deps.launch(target);
  if (pid === undefined) log('the updated app could not be started');
  log(`launched updated app (pid ${pid ?? 'unknown'}), waiting for it to report a successful start`);
  const started = pid !== undefined && await until(async () => {
    try { const m = JSON.parse(await fsp.readFile(markerPath, 'utf8')) as { version?: string }; if (m.version === plan.toVersion) return true; } catch { /* not yet */ }
    return !deps.isAlive(pid); // died early: stop waiting, decided below
  }, T.launchMs);
  const marker = await fsp.readFile(markerPath, 'utf8').then((s) => (JSON.parse(s) as { version?: string }).version, () => undefined);

  if (started && marker === plan.toVersion) {
    await fsp.rm(backup, { force: true }).catch((e: Error) => log(`could not delete backup: ${e.message}`));
    await fsp.rm(source, { force: true }).catch(() => undefined); // locked while this helper is that file; the app removes leftovers at its next start
    log('update complete');
    return finish(result({ ok: true }), false);
  }

  log('the updated app did not report a successful start; rolling back');
  if (pid !== undefined) { deps.kill(pid); await until(() => !deps.isAlive(pid), 10_000); }
  const restored = await rollback();
  return finish(result({ ok: false, rolledBack: restored, error: restored ? 'The updated version did not start correctly; the previous version was restored.' : `The updated version did not start and the previous version could not be restored automatically; it is saved as ${backup}.` }), restored);
}

// ------------------------------------------------------------------ real-process dependencies

export function cleanEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith('PORTABLE_EXECUTABLE_') || k === 'ELECTRON_RUN_AS_NODE' || k === HELPER_ENV) delete env[k];
  return env;
}

export function defaultHelperDeps(updatesDir: string, timeouts = DEFAULT_TIMEOUTS): HelperDeps {
  const logPath = path.join(updatesDir, LOG_FILE);
  return {
    async persist(r) { await fsp.writeFile(path.join(updatesDir, RESULT_FILE), JSON.stringify(r)); },
    isAlive(pid) {
      try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
    },
    kill(pid) {
      if (!Number.isInteger(pid) || pid <= 0) return;
      try {
        if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 15_000 });
        else process.kill(pid, 'SIGKILL');
      } catch { /* already gone */ }
    },
    launch(exe) {
      try {
        const child = spawn(exe, [], { detached: true, stdio: 'ignore', cwd: path.dirname(exe), env: cleanEnv() });
        child.on('error', () => undefined);
        child.unref();
        return child.pid;
      } catch { return undefined; }
    },
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => Date.now(),
    log(line) {
      try { appendFileSync(logPath, `${new Date().toISOString()} ${line}\n`); } catch { /* best effort */ }
    },
    timeouts,
  };
}

/** Run from the helper process: read + validate the plan file, run it, write result.json. Returns the process exit code. */
export async function helperMain(planFile: string, deps?: HelperDeps): Promise<number> {
  const dir = path.dirname(planFile);
  const d = deps ?? defaultHelperDeps(dir);
  const writeResult = async (r: HelperResult) => { try { await fsp.writeFile(path.join(dir, RESULT_FILE), JSON.stringify(r)); } catch { /* ignore */ } };
  try {
    const st = await fsp.stat(planFile);
    if (!st.isFile() || st.size > 16 * 1024) throw new Error('plan file is invalid');
    const plan = planSchema.parse(JSON.parse(await fsp.readFile(planFile, 'utf8')));
    const bad = validatePlan(plan, planFile);
    if (bad) throw new Error(`plan rejected: ${bad}`);
    const r = await runHelper(plan, d);
    await writeResult(r);
    if (r.ok || r.rolledBack !== undefined) await fsp.rm(planFile, { force: true }).catch(() => undefined);
    return r.ok ? 0 : 1;
  } catch (e) {
    d.log(`helper error: ${(e as Error).message}`);
    await writeResult({ ok: false, mode: 'replace', fromVersion: '0.0.0', toVersion: '0.0.0', error: `Update helper error: ${(e as Error).message}`.slice(0, 400), at: new Date().toISOString() });
    return 2;
  }
}
