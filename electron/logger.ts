import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { join } from 'node:path';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export interface Logger {
  debug(msg: string, ctx?: Record<string, unknown>): void;
  info(msg: string, ctx?: Record<string, unknown>): void;
  warn(msg: string, ctx?: Record<string, unknown>): void;
  error(msg: string, ctx?: Record<string, unknown>): void;
  child(scope: string): Logger;
}

/** Remove user-identifying path segments and cap very long values before anything reaches the log file. */
export function redact(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') {
    let s = value;
    try {
      const home = homedir();
      if (home && home.length > 3) s = s.split(home).join('~');
      const user = userInfo().username;
      if (user && user.length > 2) s = s.replace(new RegExp(`([\\\\/])${user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([\\\\/]|$)`, 'gi'), '$1<user>$2');
    } catch { /* userInfo can throw in restricted environments */ }
    // FEN / PGN contents are user data; log only that they exist, not what they contain.
    if (s.length > 400) s = `${s.slice(0, 400)}… [${s.length} chars]`;
    return s;
  }
  if (depth > 3) return '[depth]';
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => redact(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/pgn|token|password|secret|clipboard|image|dataurl|screenshot/i.test(k)) { out[k] = '[omitted]'; continue; }
      out[k] = redact(v, depth + 1);
    }
    return out;
  }
  return value;
}

export interface LoggerOptions {
  dir: string;
  level?: LogLevel;
  maxBytes?: number;
  keep?: number;
  /** Also print to the console (dev). */
  console?: boolean;
}

/** JSON-lines logger with size-based rotation (app.log → app.1.log → …). Never throws. */
export function createLogger(opts: LoggerOptions, scope = 'app'): Logger {
  const level = opts.level ?? 'info';
  const maxBytes = opts.maxBytes ?? 2 * 1024 * 1024;
  const keep = opts.keep ?? 3;
  const file = join(opts.dir, 'app.log');
  try { mkdirSync(opts.dir, { recursive: true }); } catch { /* ignore */ }

  const rotate = () => {
    try {
      if (!existsSync(file) || statSync(file).size < maxBytes) return;
      for (let i = keep - 1; i >= 1; i--) {
        const from = join(opts.dir, `app.${i}.log`);
        if (existsSync(from)) renameSync(from, join(opts.dir, `app.${i + 1}.log`));
      }
      renameSync(file, join(opts.dir, 'app.1.log'));
    } catch { /* ignore */ }
  };

  const write = (lvl: LogLevel, sc: string, msg: string, ctx?: Record<string, unknown>) => {
    if (ORDER[lvl] < ORDER[level]) return;
    const rec = { t: new Date().toISOString(), level: lvl, scope: sc, msg: redact(msg), ...(ctx ? { ctx: redact(ctx) } : {}) };
    const line = JSON.stringify(rec);
    try {
      rotate();
      appendFileSync(file, line + '\n');
    } catch { /* logging must never crash the app */ }
    if (opts.console) (lvl === 'error' ? console.error : lvl === 'warn' ? console.warn : console.log)(line);
  };

  const make = (sc: string): Logger => ({
    debug: (m, c) => write('debug', sc, m, c),
    info: (m, c) => write('info', sc, m, c),
    warn: (m, c) => write('warn', sc, m, c),
    error: (m, c) => write('error', sc, m, c),
    child: (s) => make(`${sc}.${s}`),
  });
  return make(scope);
}

export const nullLogger: Logger = {
  debug() {}, info() {}, warn() {}, error() {},
  child() { return nullLogger; },
};
