import { writeFileSync } from 'node:fs';
import type { EngineService } from './engineService';
import type { PortableLocation } from './portable/locate';
import type { AnalysisResult } from '../shared/types';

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
