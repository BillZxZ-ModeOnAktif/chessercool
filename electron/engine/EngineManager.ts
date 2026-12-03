import { EventEmitter } from 'node:events';
import { validateFen } from '../../shared/chess/fen';
import { parseBestMove, parseId, parseInfo, parseOption, toEngineLine, type UciOption } from '../../shared/uci/parse';
import type { AnalysisRequest, AnalysisResult, AnalysisUpdate, EngineCapabilities, EngineLine, EngineStatus, StrengthApplied } from '../../shared/types';
import { nullLogger, type Logger } from '../../shared/nullLogger';
import type { EngineTransport, SpawnSpec, TransportFactory } from './transport';

export interface EngineLaunch {
  spec: SpawnSpec;
  kind: NonNullable<EngineStatus['kind']>;
  label: string;
  path: string;
}

export interface EngineConfig {
  threads: number;
  hashMb: number;
}

export interface EngineManagerOptions {
  factory: TransportFactory;
  logger?: Logger;
  /** Max time to wait for `uciok` (WASM engines load a large network, so this is generous). */
  startTimeoutMs?: number;
  /** Max time without any output from a running search before the engine is considered hung. */
  stallTimeoutMs?: number;
  /** Minimum gap between `update` events. */
  updateIntervalMs?: number;
  maxRestarts?: number;
}

interface Search {
  id: number;
  req: AnalysisRequest;
  lines: Map<number, EngineLine>;
  depth: number;
  nodes: number;
  nps: number;
  timeMs: number;
  hashfull?: number;
  stopRequested: boolean;
  strengthApplied?: StrengthApplied;
}

type Phase = 'off' | 'starting' | 'idle' | 'syncing' | 'searching' | 'stopping';

/**
 * Owns exactly one UCI engine process.
 *  • `start()` performs the real `uci` / `isready` handshake; analysis is impossible until it succeeds.
 *  • `analyze()` supersedes any running or queued search; stale output from the old search is discarded.
 *  • Events: `status` (EngineStatus), `update` (AnalysisUpdate, throttled), `result` (AnalysisResult).
 * All numbers and moves come from the engine's own output.
 */
export class EngineManager extends EventEmitter {
  private t: EngineTransport | null = null;
  private phase: Phase = 'off';
  private launch: EngineLaunch | null = null;
  private options = new Map<string, UciOption>();
  private idName: string | undefined;
  private idAuthor: string | undefined;
  private seq = 0;
  private pending: { id: number; req: AnalysisRequest } | null = null;
  private active: Search | null = null;
  private config: EngineConfig = { threads: 1, hashMb: 64 };
  private appliedConfig: Partial<EngineConfig> = {};
  private appliedMultiPv = 0;
  /** Last value sent for each strength option, so unchanged ones are not resent. */
  private appliedStrengthOpts = new Map<string, string>();
  private lastStrength: StrengthApplied | undefined;
  private integrity: EngineStatus['integrity'] = 'unchecked';
  private lastError: string | undefined;
  private waiters: Array<{ re: RegExp; resolve: (line: string) => void; reject: (e: Error) => void }> = [];
  private disposed = false;
  private stallTimer: NodeJS.Timeout | null = null;
  private lastEmit = 0;
  private flushTimer: NodeJS.Timeout | null = null;
  private restarts: number[] = [];
  private readonly log: Logger;
  private readonly startTimeoutMs: number;
  private readonly stallTimeoutMs: number;
  private readonly updateIntervalMs: number;
  private readonly maxRestarts: number;

  constructor(private readonly opts: EngineManagerOptions) {
    super();
    this.log = (opts.logger ?? nullLogger).child('engine');
    this.startTimeoutMs = opts.startTimeoutMs ?? 60_000;
    this.stallTimeoutMs = opts.stallTimeoutMs ?? 90_000;
    this.updateIntervalMs = opts.updateIntervalMs ?? 80;
    this.maxRestarts = opts.maxRestarts ?? 3;
  }

  // ---------------------------------------------------------------- status

  status(): EngineStatus {
    const base: EngineStatus = {
      state: this.phase === 'off' ? (this.lastError ? 'error' : this.launch ? 'stopped' : 'missing')
        : this.phase === 'starting' ? 'starting'
        : this.phase === 'searching' || this.phase === 'stopping' || this.phase === 'syncing' ? 'searching'
        : 'ready',
      name: this.idName,
      author: this.idAuthor,
      kind: this.launch?.kind,
      path: this.launch?.path,
      integrity: this.integrity,
      message: this.lastError,
    };
    const thr = this.options.get('Threads');
    if (thr?.max) base.maxThreads = thr.max;
    if (this.options.size) base.capabilities = this.capabilities();
    base.threads = this.appliedConfig.threads;
    base.hashMb = this.appliedConfig.hashMb;
    return base;
  }

  /** The strength-related options this engine build advertises. Nothing is assumed: an option that is not listed is absent. */
  capabilities(): EngineCapabilities {
    const lim = this.options.get('UCI_LimitStrength');
    const elo = this.options.get('UCI_Elo');
    const skill = this.options.get('Skill Level');
    return {
      limitStrength: !!lim && lim.type === 'check',
      elo: elo && elo.type === 'spin' ? { min: elo.min ?? 1320, max: elo.max ?? 3190 } : null,
      skillLevel: skill && skill.type === 'spin' ? { min: skill.min ?? 0, max: skill.max ?? 20 } : null,
      multiPv: this.options.has('MultiPV'),
      showWdl: this.options.has('UCI_ShowWDL'),
    };
  }

  private emitStatus(): void { this.emit('status', this.status()); }

  setIntegrity(v: EngineStatus['integrity']): void { this.integrity = v; }

  isReady(): boolean { return this.phase === 'idle' || this.phase === 'syncing' || this.phase === 'searching' || this.phase === 'stopping'; }

  // ---------------------------------------------------------------- lifecycle

  /** Spawn the engine and complete the UCI handshake. Rejects (and stays disabled) if the engine does not answer. */
  async start(launch: EngineLaunch): Promise<EngineStatus> {
    if (this.disposed) throw new Error('Engine manager has been disposed');
    await this.shutdown(false);
    this.launch = launch;
    this.lastError = undefined;
    this.phase = 'starting';
    this.options.clear();
    this.idName = this.idAuthor = undefined;
    this.appliedConfig = {};
    this.appliedMultiPv = 0;
    this.appliedStrengthOpts.clear();
    this.lastStrength = undefined;
    this.emitStatus();
    this.log.info('starting engine', { kind: launch.kind, label: launch.label });

    let t: EngineTransport;
    try {
      t = this.opts.factory(launch.spec);
    } catch (e) {
      return this.fail(`Could not start the engine: ${(e as Error).message}`);
    }
    this.t = t;
    t.onLine((l) => this.onLine(l));
    t.onStderr((l) => this.log.debug('engine stderr', { line: l }));
    t.onExit((code, sig) => this.onExit(t, code, sig));

    t.write('uci');
    try {
      await this.waitFor(/^uciok$/, this.startTimeoutMs);
      if (!this.idName || !/stockfish/i.test(this.idName)) {
        // Not necessarily an error for custom engines, but we only promise Stockfish behaviour.
        this.log.warn('engine does not identify as Stockfish', { id: this.idName });
      }
      t.write('isready');
      await this.waitFor(/^readyok$/, this.startTimeoutMs);
    } catch (e) {
      const msg = `The engine did not complete the UCI handshake (${(e as Error).message}).`;
      this.killTransport();
      return this.fail(msg);
    }
    if (this.t !== t) return this.status(); // replaced or disposed while starting
    this.phase = 'idle';
    this.log.info('engine ready', { name: this.idName });
    this.emitStatus();
    this.pump();
    return this.status();
  }

  private fail(message: string): EngineStatus {
    this.lastError = message;
    this.phase = 'off';
    this.log.error(message);
    this.emitStatus();
    return this.status();
  }

  private onExit(t: EngineTransport, code: number | null, signal: string | null): void {
    if (this.t !== t) return; // an old process we already replaced
    this.t = null;
    const wasActive = this.active;
    const wasStarting = this.phase === 'starting';
    this.log.warn('engine exited', { code, signal, phase: this.phase });
    this.clearTimers();
    this.rejectWaiters(new Error('engine exited'));
    this.active = null;
    this.phase = 'off';
    if (this.disposed) return;
    if (wasActive) this.emitResult(wasActive, null, null, true);
    if (wasStarting) return; // start() reports the failure itself
    this.lastError = `The engine stopped unexpectedly (${signal ?? `exit code ${code}`}).`;
    this.emitStatus();
    // One bounded automatic restart so a crash does not strand the user.
    const now = Date.now();
    this.restarts = this.restarts.filter((x) => now - x < 60_000);
    if (this.launch && this.restarts.length < this.maxRestarts) {
      this.restarts.push(now);
      const launch = this.launch;
      setTimeout(() => { if (!this.disposed && this.phase === 'off') void this.start(launch); }, 400);
    }
  }

  private killTransport(): void {
    const t = this.t;
    this.t = null;
    this.clearTimers();
    if (t) { try { t.write('quit'); } catch { /* ignore */ } setTimeout(() => t.kill(), 300).unref?.(); }
  }

  private async shutdown(final: boolean): Promise<void> {
    this.rejectWaiters(new Error('shutdown'));
    this.pending = null;
    this.active = null;
    this.killTransport();
    this.phase = 'off';
    if (final) this.disposed = true;
  }

  async restart(): Promise<EngineStatus> {
    if (!this.launch) return this.status();
    this.restarts = [];
    return this.start(this.launch);
  }

  dispose(): void {
    void this.shutdown(true);
    this.removeAllListeners();
  }

  // ---------------------------------------------------------------- configuration

  /** Threads/Hash apply at the start of the next search (they need an idle engine). */
  configure(cfg: Partial<EngineConfig>): void {
    this.config = { ...this.config, ...cfg };
  }

  // ---------------------------------------------------------------- analysis

  /** Request an analysis. Replaces whatever is running or queued. Returns the search id. */
  analyze(req: AnalysisRequest): number {
    if (this.phase === 'off' || this.phase === 'starting') {
      throw new Error(this.phase === 'starting' ? 'The engine is still starting.' : (this.lastError ?? 'The engine is not available.'));
    }
    const v = validateFen(req.fen);
    if (!v.ok || !v.fen) throw new Error(`Invalid position: ${v.issues[0]?.message ?? 'unknown problem'}`);
    const multiPv = Math.max(1, Math.min(32, Math.floor(req.multiPv || 1)));
    const clean: AnalysisRequest = { ...req, fen: v.fen, multiPv };
    if (clean.depth !== undefined) clean.depth = Math.max(1, Math.min(60, Math.floor(clean.depth)));
    if (clean.movetimeMs !== undefined) clean.movetimeMs = Math.max(50, Math.min(3_600_000, Math.floor(clean.movetimeMs)));
    if (clean.searchMoves) clean.searchMoves = clean.searchMoves.filter((m) => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(m));
    const id = ++this.seq;
    this.pending = { id, req: clean };
    this.pump();
    return id;
  }

  /** Cancel the running search and drop anything queued. The best move found so far is still reported in `result`. */
  stop(): void {
    this.pending = null;
    if (this.phase === 'searching' && this.active) this.requestStop();
  }

  private requestStop(): void {
    if (!this.active || this.phase === 'stopping') return;
    this.active.stopRequested = true;
    this.phase = 'stopping';
    this.t?.write('stop');
    this.emitStatus();
  }

  /** Advance the state machine: stop the running search, or sync options and start the pending one. */
  private pump(): void {
    if (!this.t) return;
    if (this.phase === 'searching') {
      if (this.pending) this.requestStop();
      return;
    }
    if (this.phase !== 'idle' || !this.pending) return;
    const job = this.pending;
    this.phase = 'syncing';
    this.emitStatus();
    this.sendOptions(job.req);
    this.t.write('isready');
    this.waitFor(/^readyok$/, 30_000).then(() => {
      if (this.phase !== 'syncing' || !this.t) return;
      // A newer request may have replaced this one while options were syncing.
      const latest = this.pending;
      if (!latest) { this.phase = 'idle'; this.emitStatus(); return; }
      this.pending = null;
      this.beginSearch(latest);
    }).catch(() => {
      if (this.phase === 'syncing') this.handleHang('the engine did not answer `isready`');
    });
  }

  private setOpt(name: string, value: string | number): void {
    const o = this.options.get(name);
    if (!o) return; // option not supported by this engine build
    this.t?.write(`setoption name ${name} value ${value}`);
  }

  private sendOptions(req: AnalysisRequest): void {
    const thr = this.options.get('Threads');
    const hash = this.options.get('Hash');
    if (thr && this.appliedConfig.threads !== this.config.threads) {
      const v = Math.max(thr.min ?? 1, Math.min(thr.max ?? 1024, this.config.threads));
      this.setOpt('Threads', v);
      this.appliedConfig.threads = v;
    }
    if (hash && this.appliedConfig.hashMb !== this.config.hashMb) {
      const v = Math.max(hash.min ?? 1, Math.min(hash.max ?? 33_554_432, this.config.hashMb));
      this.setOpt('Hash', v);
      this.appliedConfig.hashMb = v;
    }
    if (this.appliedMultiPv !== req.multiPv) {
      this.setOpt('MultiPV', req.multiPv);
      this.appliedMultiPv = req.multiPv;
    }
    this.lastStrength = this.applyStrength(req);
  }

  private setStrengthOpt(name: string, value: string | number): void {
    const v = String(value);
    if (this.appliedStrengthOpts.get(name) === v) return;
    this.setOpt(name, v);
    this.appliedStrengthOpts.set(name, v);
  }

  /**
   * Apply (or reset) the playing-strength limit. Only options the engine advertised are touched, the value is clamped to the
   * advertised range, and the outcome is reported on the result so the UI never claims a strength that was not applied.
   * A request without `strength` always restores full strength, so analysis after a training game is never weakened.
   */
  private applyStrength(req: AnalysisRequest): StrengthApplied {
    const lim = this.options.get('UCI_LimitStrength');
    const elo = this.options.get('UCI_Elo');
    const skill = this.options.get('Skill Level');
    const want = req.strength;
    const clamp = (v: number, o: UciOption, lo: number, hi: number) => Math.max(o.min ?? lo, Math.min(o.max ?? hi, Math.round(v)));
    const full = () => {
      if (lim) this.setStrengthOpt('UCI_LimitStrength', 'false');
      if (skill) this.setStrengthOpt('Skill Level', skill.max ?? 20);
    };
    if (!want || (want.elo === undefined && want.skill === undefined)) { full(); return { mode: 'full' }; }
    if (want.elo !== undefined && lim && elo) {
      const v = clamp(want.elo, elo, 1320, 3190);
      this.setStrengthOpt('UCI_LimitStrength', 'true');
      this.setStrengthOpt('UCI_Elo', v);
      if (skill) this.setStrengthOpt('Skill Level', skill.max ?? 20);
      return { mode: 'elo', value: v, note: v !== want.elo ? `Requested ${want.elo}; this engine accepts ${elo.min ?? 1320}-${elo.max ?? 3190}.` : undefined };
    }
    if (want.skill !== undefined && skill) {
      const v = clamp(want.skill, skill, 0, 20);
      if (lim) this.setStrengthOpt('UCI_LimitStrength', 'false');
      this.setStrengthOpt('Skill Level', v);
      return { mode: 'skill', value: v, note: want.elo !== undefined ? 'UCI_Elo is not available in this engine build; used Skill Level instead.' : undefined };
    }
    full();
    return { mode: 'unsupported', note: 'This engine build does not advertise UCI_Elo or Skill Level, so it plays at full strength.' };
  }

  private beginSearch(job: { id: number; req: AnalysisRequest }): void {
    const { req } = job;
    this.active = { id: job.id, req, lines: new Map(), depth: 0, nodes: 0, nps: 0, timeMs: 0, stopRequested: false, strengthApplied: this.lastStrength };
    this.phase = 'searching';
    this.t!.write(`position fen ${req.fen}`);
    let go = 'go';
    if (req.searchMoves?.length) go += ` searchmoves ${req.searchMoves.join(' ')}`;
    if (req.depth !== undefined) go += ` depth ${req.depth}`;
    if (req.movetimeMs !== undefined) go += ` movetime ${req.movetimeMs}`;
    if (req.depth === undefined && req.movetimeMs === undefined) go += ' infinite';
    this.t!.write(go);
    this.armStall();
    this.emitStatus();
    this.log.debug('search started', { id: job.id, go });
  }

  // ---------------------------------------------------------------- output handling

  private onLine(line: string): void {
    // Settle waiters first (uciok, readyok).
    for (let i = 0; i < this.waiters.length; i++) {
      const w = this.waiters[i];
      if (w.re.test(line)) { this.waiters.splice(i, 1); w.resolve(line); break; }
    }
    const id = parseId(line);
    if (id) { if (id.key === 'name') this.idName = id.value; else this.idAuthor = id.value; return; }
    if (line.startsWith('option ')) {
      const o = parseOption(line);
      if (o) this.options.set(o.name, o);
      return;
    }
    if (line.startsWith('info ')) { this.onInfo(line); return; }
    if (line.startsWith('bestmove')) { this.onBestMove(line); return; }
  }

  private onInfo(line: string): void {
    const s = this.active;
    if (!s || this.phase !== 'searching') return; // output of a stopped/foreign search is discarded
    this.armStall();
    const p = parseInfo(line);
    if (!p) return;
    if (p.nodes !== undefined) s.nodes = p.nodes;
    if (p.nps !== undefined) s.nps = p.nps;
    if (p.timeMs !== undefined) s.timeMs = p.timeMs;
    if (p.hashfull !== undefined) s.hashfull = p.hashfull;
    const el = toEngineLine(p);
    if (!el) return;
    // Ignore bound updates unless nothing better exists for this slot (aspiration-window noise).
    if (el.bound && s.lines.has(el.multipv) && s.lines.get(el.multipv)!.depth >= el.depth) return;
    s.lines.set(el.multipv, el);
    s.depth = Math.max(s.depth, el.depth);
    this.scheduleUpdate();
  }

  private snapshot(s: Search): AnalysisUpdate {
    const lines = [...s.lines.values()].sort((a, b) => a.multipv - b.multipv);
    return { searchId: s.id, request: s.req, lines, depth: s.depth, nodes: s.nodes, nps: s.nps, timeMs: s.timeMs, hashfull: s.hashfull };
  }

  private scheduleUpdate(): void {
    const now = Date.now();
    const wait = this.updateIntervalMs - (now - this.lastEmit);
    if (wait <= 0) { this.flushUpdate(); return; }
    if (!this.flushTimer) this.flushTimer = setTimeout(() => this.flushUpdate(), wait);
  }

  private flushUpdate(): void {
    if (this.flushTimer) { clearTimeout(this.flushTimer); this.flushTimer = null; }
    if (!this.active || this.phase !== 'searching') return;
    this.lastEmit = Date.now();
    this.emit('update', this.snapshot(this.active));
  }

  private onBestMove(line: string): void {
    const s = this.active;
    const bm = parseBestMove(line);
    if (!s || !bm) return;
    this.clearTimers();
    this.active = null;
    this.phase = 'idle';
    this.emitResult(s, bm.move, bm.ponder, s.stopRequested);
    this.emitStatus();
    this.pump();
  }

  private emitResult(s: Search, bestMove: string | null, ponder: string | null, cancelled: boolean): void {
    const result: AnalysisResult = { ...this.snapshot(s), bestMove, ponder, cancelled, strengthApplied: s.strengthApplied };
    this.emit('result', result);
  }

  // ---------------------------------------------------------------- watchdog / helpers

  private armStall(): void {
    if (this.stallTimer) clearTimeout(this.stallTimer);
    this.stallTimer = setTimeout(() => this.handleHang('the engine stopped producing output'), this.stallTimeoutMs);
    this.stallTimer.unref?.();
  }

  private handleHang(reason: string): void {
    this.log.error('engine hang detected', { reason });
    this.lastError = `The engine stopped responding (${reason}); it will be restarted.`;
    const launch = this.launch;
    this.killTransport();
    const s = this.active;
    this.active = null;
    this.phase = 'off';
    if (s) this.emitResult(s, null, null, true);
    this.emitStatus();
    if (launch && !this.disposed) setTimeout(() => void this.start(launch), 200);
  }

  private clearTimers(): void {
    if (this.stallTimer) { clearTimeout(this.stallTimer); this.stallTimer = null; }
    if (this.flushTimer) { clearTimeout(this.flushTimer); this.flushTimer = null; }
  }

  private waitFor(re: RegExp, timeoutMs: number): Promise<string> {
    return new Promise((resolve, reject) => {
      const waiter = {
        re,
        resolve: (line: string) => { clearTimeout(timer); resolve(line); },
        reject: (e: Error) => { clearTimeout(timer); reject(e); },
      };
      const timer = setTimeout(() => {
        const i = this.waiters.indexOf(waiter);
        if (i >= 0) this.waiters.splice(i, 1);
        reject(new Error(`timeout after ${Math.round(timeoutMs / 1000)}s`));
      }, timeoutMs);
      timer.unref?.();
      this.waiters.push(waiter);
    });
  }

  private rejectWaiters(err: Error): void {
    for (const w of this.waiters.splice(0)) w.reject(err);
  }
}
