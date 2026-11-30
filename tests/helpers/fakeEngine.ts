import type { EngineTransport, SpawnSpec, TransportFactory } from '../../electron/engine/transport';

/**
 * TEST DOUBLE ONLY. A scripted UCI peer used to test EngineManager's state machine (queueing, cancellation,
 * stale-output discarding, hang/crash handling). It is never bundled or used by the application, and none of its
 * output is evidence about Stockfish — see tests/engine.real.test.ts for the real engine.
 */
export interface FakeEngineOptions {
  /** If set, the engine never answers `uci`. */
  silent?: boolean;
  /** Milliseconds a `go` search "runs" before the natural bestmove. */
  searchMs?: number;
  /** Do not emit any info lines after `go` and never finish (to test the stall watchdog). */
  hangOnGo?: boolean;
  options?: string[];
}

export class FakeEngine implements EngineTransport {
  lines: string[] = [];
  private lineCb: ((l: string) => void) | null = null;
  private exitCb: ((c: number | null, s: string | null) => void) | null = null;
  private timers: NodeJS.Timeout[] = [];
  private searching = false;
  private multipv = 1;
  alive = true;

  constructor(private readonly o: FakeEngineOptions = {}) {}

  private emit(line: string): void { queueMicrotask(() => this.lineCb?.(line)); }

  write(line: string): void {
    this.lines.push(line);
    const [cmd, ...rest] = line.split(' ');
    if (cmd === 'uci') {
      if (this.o.silent) return;
      this.emit('id name FakeUCI 1');
      this.emit('id author tests');
      for (const opt of this.o.options ?? [
        'option name Threads type spin default 1 min 1 max 8',
        'option name Hash type spin default 16 min 1 max 1024',
        'option name MultiPV type spin default 1 min 1 max 256',
      ]) this.emit(opt);
      this.emit('uciok');
    } else if (cmd === 'isready') {
      this.emit('readyok');
    } else if (cmd === 'setoption') {
      const m = line.match(/name MultiPV value (\d+)/);
      if (m) this.multipv = Number(m[1]);
    } else if (cmd === 'go') {
      if (this.o.hangOnGo) { this.searching = true; return; }
      this.searching = true;
      const depthMatch = rest.join(' ').match(/depth (\d+)/);
      const maxDepth = depthMatch ? Number(depthMatch[1]) : 99;
      const total = this.o.searchMs ?? 50;
      const steps = 3;
      for (let i = 1; i <= steps; i++) {
        this.timers.push(setTimeout(() => {
          if (!this.searching) return;
          for (let pv = 1; pv <= this.multipv; pv++) {
            this.emit(`info depth ${Math.min(maxDepth, i * 4)} seldepth ${i * 5} multipv ${pv} score cp ${20 - pv * 10 + i} nodes ${i * 1000} nps ${i * 50000} hashfull 1 time ${i * 10} pv e2e4 e7e5`);
          }
        }, (total / (steps + 1)) * i));
      }
      if (!/infinite/.test(line)) this.timers.push(setTimeout(() => this.finish('e2e4'), total));
    } else if (cmd === 'stop') {
      if (this.searching) this.timers.push(setTimeout(() => this.finish('e2e4'), 2));
    } else if (cmd === 'quit') {
      this.kill();
    }
  }

  private finish(move: string): void {
    if (!this.searching) return;
    this.searching = false;
    this.emit(`bestmove ${move} ponder e7e5`);
  }

  /** Simulate a crash. */
  crash(): void { this.alive = false; this.timers.forEach(clearTimeout); queueMicrotask(() => this.exitCb?.(1, null)); }

  onLine(cb: (l: string) => void): void { this.lineCb = cb; }
  onStderr(): void { /* none */ }
  onExit(cb: (c: number | null, s: string | null) => void): void { this.exitCb = cb; }
  kill(): void {
    if (!this.alive) return;
    this.alive = false;
    this.timers.forEach(clearTimeout);
    queueMicrotask(() => this.exitCb?.(0, null));
  }
}

export function fakeFactory(o: FakeEngineOptions = {}): { factory: TransportFactory; engines: FakeEngine[] } {
  const engines: FakeEngine[] = [];
  const factory: TransportFactory = (_spec: SpawnSpec) => { const e = new FakeEngine(o); engines.push(e); return e; };
  return { factory, engines };
}
