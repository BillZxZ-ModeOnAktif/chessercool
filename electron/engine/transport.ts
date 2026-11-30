import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

/** Line-oriented duplex channel to a UCI engine. Abstracted so the manager can be tested without a real process. */
export interface EngineTransport {
  write(line: string): void;
  onLine(cb: (line: string) => void): void;
  onStderr(cb: (line: string) => void): void;
  onExit(cb: (code: number | null, signal: string | null) => void): void;
  kill(): void;
}

export interface SpawnSpec {
  command: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
}

class ProcessTransport implements EngineTransport {
  private lineCbs: Array<(l: string) => void> = [];
  private errCbs: Array<(l: string) => void> = [];
  private exitCbs: Array<(c: number | null, s: string | null) => void> = [];
  private outBuf = '';
  private errBuf = '';
  private child: ChildProcessWithoutNullStreams;

  constructor(spec: SpawnSpec) {
    // shell:false — the command and arguments are never interpreted by a shell.
    this.child = spawn(spec.command, spec.args, { stdio: 'pipe', shell: false, windowsHide: true, env: spec.env ?? process.env });
    this.child.stdout.setEncoding('utf8');
    this.child.stderr.setEncoding('utf8');
    this.child.stdout.on('data', (d: string) => {
      this.outBuf += d;
      let i: number;
      while ((i = this.outBuf.indexOf('\n')) >= 0) {
        const line = this.outBuf.slice(0, i).replace(/\r$/, '');
        this.outBuf = this.outBuf.slice(i + 1);
        if (line) for (const cb of this.lineCbs) cb(line);
      }
    });
    this.child.stderr.on('data', (d: string) => {
      this.errBuf += d;
      let i: number;
      while ((i = this.errBuf.indexOf('\n')) >= 0) {
        const line = this.errBuf.slice(0, i).replace(/\r$/, '');
        this.errBuf = this.errBuf.slice(i + 1);
        if (line) for (const cb of this.errCbs) cb(line);
      }
    });
    this.child.on('error', (e) => { for (const cb of this.errCbs) cb(`spawn error: ${e.message}`); for (const cb of this.exitCbs) cb(null, 'spawn-error'); });
    this.child.on('exit', (code, signal) => { for (const cb of this.exitCbs) cb(code, signal); });
    this.child.stdin.on('error', () => { /* EPIPE after exit is expected */ });
  }

  write(line: string): void {
    if (this.child.stdin.writable) this.child.stdin.write(line + '\n');
  }
  onLine(cb: (l: string) => void): void { this.lineCbs.push(cb); }
  onStderr(cb: (l: string) => void): void { this.errCbs.push(cb); }
  onExit(cb: (c: number | null, s: string | null) => void): void { this.exitCbs.push(cb); }
  kill(): void {
    try { this.child.stdin.end(); } catch { /* ignore */ }
    try { this.child.kill(); } catch { /* ignore */ }
  }
}

export type TransportFactory = (spec: SpawnSpec) => EngineTransport;

export const processTransportFactory: TransportFactory = (spec) => new ProcessTransport(spec);
