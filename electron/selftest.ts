import { writeFileSync } from 'node:fs';
import type { EngineService } from './engineService';
import type { PortableLocation } from './portable/locate';
import type { AnalysisResult, UpdateEvent } from '../shared/types';

/**
 * Self-test mode for the Windows end-to-end workflow (`CVA_SELFTEST_OUT=<file>`): start normally, wait for the bundled Stockfish,
 * run a short real search from the start position, write a JSON report about what this process really sees (version, launcher
 * variables, where the original .exe is, engine status), then quit. It never opens user data for writing and does nothing unless the
 * environment variable is set by whoever starts the program.
 */
export interface SelfTestContext {
  engine: EngineService;
  version: string;
  packaged: boolean;
  userData: string;
  portable: PortableLocation | null;
}

/**
 * Update self-test (Windows E2E only; `CVA_SELFTEST_UPDATE_OUT=<file>`, optionally `CVA_SELFTEST_UPDATE_INSTALL=1`): drives the app's real
 * updater (check → download → optionally install) and writes what it saw. The events are the ones the Settings screen receives.
 */
export async function runUpdateSelfTest(updater: { check(): Promise<void>; download(): Promise<void>; install(): boolean | Promise<boolean> }, events: UpdateEvent[], out: string, version: string, install: boolean): Promise<void> {
  const waitFor = async (pred: (e: UpdateEvent) => boolean, ms: number, from = 0): Promise<UpdateEvent | null> => {
    const end = Date.now() + ms;
    while (Date.now() < end) { const e = events.slice(from).find(pred); if (e) return e; await new Promise((r) => setTimeout(r, 100)); }
    return null;
  };
  const report: Record<string, unknown> = { updateSelftest: 1, version };
  const write = () => writeFileSync(out, JSON.stringify(report, null, 2));
  await updater.check();
  const first = await waitFor((e) => e.type === 'available' || e.type === 'not-available' || e.type === 'error' || e.type === 'disabled', 90_000);
  report.check = first;
  if (first?.type === 'available') {
    const mark = events.length;
    await updater.download();
    const done = await waitFor((e) => e.type === 'downloaded' || e.type === 'error', 180_000, mark);
    const after = events.slice(mark);
    report.download = { result: done, progressEvents: after.filter((e) => e.type === 'progress').length, sawSpeed: after.some((e) => e.type === 'progress' && e.bytesPerSecond > 0) };
    if (done?.type === 'downloaded' && install) { report.installRequested = true; write(); report.installStarted = await updater.install(); }
  }
  write();
}

export async function runSelfTest(ctx: SelfTestContext, out: string): Promise<boolean> {
  const report: Record<string, unknown> = {
    selftest: 1, version: ctx.version, packaged: ctx.packaged, execPath: process.execPath, userData: ctx.userData, pid: process.pid,
    launcher: { PORTABLE_EXECUTABLE_FILE: process.env.PORTABLE_EXECUTABLE_FILE ?? null, PORTABLE_EXECUTABLE_DIR: process.env.PORTABLE_EXECUTABLE_DIR ?? null },
    portable: ctx.portable,
  };
  let ok = false;
  try {
    // start() is single-flight: this joins the start the app already began. (The initial status is "missing / not started", so it
    // must not be polled directly.)
    let status = await ctx.engine.start();
    const deadline = Date.now() + 60_000;
    while ((status.state === 'starting') && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
      status = ctx.engine.status();
    }
    report.engine = status;
    if (status.state === 'ready') {
      const result = await new Promise<AnalysisResult>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('search timed out')), 60_000);
        ctx.engine.once('result', (r: AnalysisResult) => { clearTimeout(timer); resolve(r); });
        ctx.engine.analyze({ fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', movetimeMs: 600, multiPv: 1 });
      });
      report.analysis = { bestMove: result.bestMove, depth: result.depth, score: result.lines?.[0]?.score ?? null, cancelled: result.cancelled };
      ok = !!result.bestMove && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(result.bestMove);
    }
  } catch (e) {
    report.error = (e as Error).message;
  }
  report.ok = ok;
  writeFileSync(out, JSON.stringify(report, null, 2));
  return ok;
}
