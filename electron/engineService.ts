import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import type { AnalysisRequest, AppSettings, EngineStatus } from '../shared/types';
import { EngineManager, type EngineLaunch } from './engine/EngineManager';
import { FULL_ENTRY, LITE_ENTRY, resolveLaunchCandidates, verifyBundledEngine } from './engine/locate';
import { processTransportFactory } from './engine/transport';
import { nullLogger, type Logger } from './logger';

export interface EngineServiceDeps {
  engineDir: string;
  nodeExecutable: string;
  getSettings: () => AppSettings;
  getCustomPath: () => string | null;
  logger?: Logger;
}

/**
 * Wires settings, discovery, integrity checking and the EngineManager together.
 * Tries candidates in order (custom → preferred bundled flavour → other flavour) until one completes the UCI handshake.
 */
export class EngineService extends EventEmitter {
  readonly manager: EngineManager;
  private readonly log: Logger;
  private starting: Promise<EngineStatus> | null = null;
  private lastStatus: EngineStatus = { state: 'missing', message: 'Engine not started.' };

  constructor(private readonly d: EngineServiceDeps) {
    super();
    this.log = (d.logger ?? nullLogger).child('engine-service');
    this.manager = new EngineManager({ factory: processTransportFactory, logger: d.logger });
    this.manager.on('status', (s: EngineStatus) => { this.lastStatus = s; this.emit('status', s); });
    this.manager.on('update', (u) => this.emit('update', u));
    this.manager.on('result', (r) => this.emit('result', r));
  }

  status(): EngineStatus { return this.manager.status().state === 'missing' ? this.lastStatus : this.manager.status(); }

  start(): Promise<EngineStatus> {
    if (!this.starting) this.starting = this.doStart().finally(() => { this.starting = null; });
    return this.starting;
  }

  private async doStart(): Promise<EngineStatus> {
    const s = this.d.getSettings();
    const { candidates, tried } = await resolveLaunchCandidates({
      engineDir: this.d.engineDir, nodeExecutable: this.d.nodeExecutable, preferLite: s.engine.preferLite, customPath: this.d.getCustomPath(),
    });
    if (!candidates.length) {
      this.log.error('no engine found', { tried });
      this.lastStatus = { state: 'missing', message: 'No Stockfish engine was found. Reinstall Chess Vision AI, or choose an engine executable in Settings.' };
      this.emit('status', this.lastStatus);
      return this.lastStatus;
    }
    // Integrity of bundled files (custom engines are the user's responsibility).
    const bundledEntries = [FULL_ENTRY, LITE_ENTRY];
    const integrity = await verifyBundledEngine(this.d.engineDir, bundledEntries);
    this.manager.setIntegrity(integrity.status);
    if (integrity.status === 'mismatch') this.log.error('bundled engine failed integrity check', { detail: integrity.detail });

    let last: EngineStatus = this.lastStatus;
    for (const c of candidates) {
      if (c.kind !== 'custom' && integrity.status === 'mismatch') {
        last = { state: 'error', integrity: 'mismatch', message: `The bundled engine files are damaged (${integrity.detail}). Please reinstall Chess Vision AI.` };
        continue;
      }
      this.applyConfig();
      last = await this.manager.start(c as EngineLaunch);
      if (last.state === 'ready') return last;
      this.log.warn('candidate failed', { kind: c.kind, message: last.message });
    }
    this.lastStatus = last;
    this.emit('status', last);
    return last;
  }

  applyConfig(): void {
    const s = this.d.getSettings().engine;
    this.manager.configure({ threads: s.threads, hashMb: s.hashMb });
  }

  async restart(): Promise<EngineStatus> {
    this.manager.stop();
    return this.start();
  }

  analyze(req: AnalysisRequest): number {
    this.applyConfig();
    return this.manager.analyze(req);
  }

  stop(): void { this.manager.stop(); }
  dispose(): void { this.manager.dispose(); this.removeAllListeners(); }
}

export function bundledEngineDir(opts: { packaged: boolean; resourcesPath: string; appPath: string }): string {
  return opts.packaged ? join(opts.resourcesPath, 'engine') : join(opts.appPath, 'resources', 'engine');
}
