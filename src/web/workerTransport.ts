import type { EngineTransport } from '../../electron/engine/transport';

/**
 * Talks UCI to the Stockfish WASM build running in a dedicated Web Worker (the bundled single-thread "lite" build).
 * The worker answers with one message per output line; commands are posted as strings.
 */
export class WorkerTransport implements EngineTransport {
  private lineCbs: Array<(l: string) => void> = [];
  private errCbs: Array<(l: string) => void> = [];
  private exitCbs: Array<(c: number | null, s: string | null) => void> = [];
  private worker: Worker | null;

  constructor(url: string) {
    this.worker = new Worker(url);
    this.worker.onmessage = (e: MessageEvent<unknown>) => {
      const text = typeof e.data === 'string' ? e.data : '';
      for (const raw of text.split('\n')) {
        const line = raw.replace(/\r$/, '');
        if (line) for (const cb of this.lineCbs) cb(line);
      }
    };
    this.worker.onerror = (e) => {
      for (const cb of this.errCbs) cb(`worker error: ${e.message}`);
      for (const cb of this.exitCbs) cb(null, 'worker-error');
      this.worker = null;
    };
  }

  write(line: string): void { this.worker?.postMessage(line); }
  onLine(cb: (l: string) => void): void { this.lineCbs.push(cb); }
  onStderr(cb: (l: string) => void): void { this.errCbs.push(cb); }
  onExit(cb: (c: number | null, s: string | null) => void): void { this.exitCbs.push(cb); }
  kill(): void { this.worker?.terminate(); this.worker = null; }
}
