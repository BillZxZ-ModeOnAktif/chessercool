import type { EngineLine, Score } from '../types';

/** Pure parsing helpers for the UCI protocol. No I/O, fully unit-tested. */

export interface ParsedInfo {
  multipv: number;
  depth?: number;
  seldepth?: number;
  score?: Score;
  bound?: 'lower' | 'upper';
  nodes?: number;
  nps?: number;
  timeMs?: number;
  hashfull?: number;
  tbhits?: number;
  pv?: string[];
  currmove?: string;
  string?: string;
}

const MOVE_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

export function isUciMove(s: string): boolean {
  return MOVE_RE.test(s);
}

/** Parse an `info ...` line. Returns null for lines that are not info lines. */
export function parseInfo(line: string): ParsedInfo | null {
  const t = line.trim().split(/\s+/);
  if (t[0] !== 'info') return null;
  const out: ParsedInfo = { multipv: 1 };
  for (let i = 1; i < t.length; i++) {
    const k = t[i];
    const num = () => {
      const v = Number(t[i + 1]);
      i += 1;
      return Number.isFinite(v) ? v : undefined;
    };
    switch (k) {
      case 'depth': out.depth = num(); break;
      case 'seldepth': out.seldepth = num(); break;
      case 'multipv': out.multipv = num() ?? 1; break;
      case 'nodes': out.nodes = num(); break;
      case 'nps': out.nps = num(); break;
      case 'time': out.timeMs = num(); break;
      case 'hashfull': out.hashfull = num(); break;
      case 'tbhits': out.tbhits = num(); break;
      case 'score': {
        const kind = t[i + 1];
        const v = Number(t[i + 2]);
        if ((kind === 'cp' || kind === 'mate') && Number.isFinite(v)) {
          out.score = { kind, value: v };
        }
        i += 2;
        if (t[i + 1] === 'lowerbound') { out.bound = 'lower'; i += 1; }
        else if (t[i + 1] === 'upperbound') { out.bound = 'upper'; i += 1; }
        break;
      }
      case 'currmove': out.currmove = t[i + 1]; i += 1; break;
      case 'pv': {
        out.pv = t.slice(i + 1).filter(isUciMove);
        i = t.length;
        break;
      }
      case 'string': out.string = t.slice(i + 1).join(' '); i = t.length; break;
      default: break;
    }
  }
  return out;
}

/** Convert a parsed info record into an EngineLine, if it carries a usable PV and score. */
export function toEngineLine(p: ParsedInfo): EngineLine | null {
  if (!p.score || !p.pv || p.pv.length === 0 || p.depth === undefined) return null;
  return {
    multipv: p.multipv,
    depth: p.depth,
    seldepth: p.seldepth,
    score: p.score,
    bound: p.bound,
    nodes: p.nodes,
    nps: p.nps,
    timeMs: p.timeMs,
    hashfull: p.hashfull,
    pv: p.pv,
  };
}

export interface BestMove {
  move: string | null;
  ponder: string | null;
}

export function parseBestMove(line: string): BestMove | null {
  const t = line.trim().split(/\s+/);
  if (t[0] !== 'bestmove') return null;
  const move = t[1] && t[1] !== '(none)' && t[1] !== '0000' ? t[1] : null;
  const pi = t.indexOf('ponder');
  const ponder = pi >= 0 && t[pi + 1] ? t[pi + 1] : null;
  return { move, ponder };
}

export interface UciOption {
  name: string;
  type: string;
  default?: string;
  min?: number;
  max?: number;
  vars?: string[];
}

/** Parse `option name Threads type spin default 1 min 1 max 1024`. */
export function parseOption(line: string): UciOption | null {
  const m = line.trim().match(/^option\s+name\s+(.+?)\s+type\s+(\S+)(.*)$/);
  if (!m) return null;
  const rest = m[3] ?? '';
  const grab = (key: string) => {
    const r = rest.match(new RegExp(`${key}\\s+(\\S+)`));
    return r ? r[1] : undefined;
  };
  const opt: UciOption = { name: m[1], type: m[2] };
  const def = rest.match(/default\s+(.*?)(?:\s+(?:min|max|var)\s|$)/);
  if (def) opt.default = def[1];
  const min = grab('min');
  const max = grab('max');
  if (min !== undefined && Number.isFinite(Number(min))) opt.min = Number(min);
  if (max !== undefined && Number.isFinite(Number(max))) opt.max = Number(max);
  const vars = [...rest.matchAll(/var\s+(\S+)/g)].map((v) => v[1]);
  if (vars.length) opt.vars = vars;
  return opt;
}

export function parseId(line: string): { key: 'name' | 'author'; value: string } | null {
  const m = line.trim().match(/^id\s+(name|author)\s+(.+)$/);
  return m ? { key: m[1] as 'name' | 'author', value: m[2] } : null;
}

/** Flip a side-to-move score to White's point of view. */
export function scoreForWhite(score: Score, sideToMove: 'w' | 'b'): Score {
  return sideToMove === 'w' ? score : { kind: score.kind, value: -score.value };
}

/** Human-readable evaluation: "+0.35", "-1.20", "#3", "#-2". `score` must already be from White's view. */
export function formatScore(score: Score): string {
  if (score.kind === 'mate') {
    if (score.value === 0) return '#0';
    return score.value > 0 ? `#${score.value}` : `#-${Math.abs(score.value)}`;
  }
  const pawns = score.value / 100;
  const s = Math.abs(pawns).toFixed(2);
  return pawns > 0 ? `+${s}` : pawns < 0 ? `-${s}` : '0.00';
}

/** Map a White-POV score to a 0..1 bar fill (1 = White winning). Uses a standard logistic. */
export function scoreToBar(score: Score): number {
  if (score.kind === 'mate') return score.value > 0 ? 1 : score.value < 0 ? 0 : 0.5;
  const w = 1 / (1 + Math.exp(-score.value / 173.718));
  return Math.min(1, Math.max(0, w));
}

/** Absolute value that sorts mates above any centipawn score, for comparing lines. */
export function scoreSortValue(score: Score): number {
  if (score.kind === 'cp') return score.value;
  const sign = score.value >= 0 ? 1 : -1;
  return sign * (100000 - Math.min(Math.abs(score.value), 999));
}
