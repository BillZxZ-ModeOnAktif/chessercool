import { Chess } from 'chess.js';
import { START_FEN, validateFen } from './fen';
import { addMove, createTree, type MoveTree } from './tree';

export type PgnHeaders = Record<string, string>;

export interface ParsedGame {
  headers: PgnHeaders;
  tree: MoveTree;
  result: string;
  /** Non-fatal problems (unknown NAGs, trailing junk). */
  warnings: string[];
}

export interface PgnParseResult {
  games: ParsedGame[];
  /** Games that could not be read, with the reason. Corrupted PGN never throws. */
  errors: Array<{ index: number; message: string }>;
}

const MAX_PGN_BYTES = 20 * 1024 * 1024;

/** Split a multi-game PGN file at each game's tag section. */
export function splitGames(text: string): string[] {
  const norm = text.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '');
  const games: string[] = [];
  let cur: string[] = [];
  let inMoves = false;
  for (const line of norm.split('\n')) {
    const isTag = /^\s*\[\s*\w+\s+".*"\s*\]\s*$/.test(line);
    if (isTag && inMoves) {
      games.push(cur.join('\n'));
      cur = [];
      inMoves = false;
    }
    if (!isTag && line.trim() !== '') inMoves = true;
    cur.push(line);
  }
  if (cur.join('').trim()) games.push(cur.join('\n'));
  return games.filter((g) => g.trim().length > 0);
}

export function parseHeaders(text: string): { headers: PgnHeaders; movetext: string } {
  const headers: PgnHeaders = {};
  const lines = text.split('\n');
  let i = 0;
  for (; i < lines.length; i++) {
    const m = lines[i].match(/^\s*\[\s*(\w+)\s+"((?:[^"\\]|\\.)*)"\s*\]\s*$/);
    if (m) headers[m[1]] = m[2].replace(/\\(["\\])/g, '$1');
    else if (lines[i].trim() === '' && Object.keys(headers).length === 0) continue;
    else break;
  }
  return { headers, movetext: lines.slice(i).join('\n') };
}

type Token =
  | { t: 'move'; v: string }
  | { t: 'open' } | { t: 'close' }
  | { t: 'comment'; v: string }
  | { t: 'nag'; v: number }
  | { t: 'result'; v: string };

function tokenize(movetext: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  const s = movetext;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '{') {
      const j = s.indexOf('}', i);
      if (j < 0) throw new Error('Unterminated comment in PGN');
      out.push({ t: 'comment', v: s.slice(i + 1, j).trim() });
      i = j + 1; continue;
    }
    if (c === ';') {
      const j = s.indexOf('\n', i);
      out.push({ t: 'comment', v: s.slice(i + 1, j < 0 ? s.length : j).trim() });
      i = j < 0 ? s.length : j + 1; continue;
    }
    if (c === '(') { out.push({ t: 'open' }); i++; continue; }
    if (c === ')') { out.push({ t: 'close' }); i++; continue; }
    if (c === '$') {
      const m = s.slice(i).match(/^\$(\d+)/);
      if (m) { out.push({ t: 'nag', v: Number(m[1]) }); i += m[0].length; continue; }
    }
    const word = s.slice(i).match(/^[^\s(){};]+/);
    if (!word) { i++; continue; }
    const w = word[0];
    i += w.length;
    if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(w)) { out.push({ t: 'result', v: w }); continue; }
    // Strip move numbers like "12." / "12..." / "12...e5".
    const stripped = w.replace(/^\d+\.(\.\.)?/, '');
    if (stripped === '' || /^\.+$/.test(stripped)) continue;
    const cleaned = stripped.replace(/[!?]+$/, '');
    if (cleaned) out.push({ t: 'move', v: cleaned });
  }
  return out;
}

/** Parse one game (tags + movetext) including comments, NAGs and nested variations. Throws on illegal moves. */
export function parseGame(text: string): ParsedGame {
  const { headers, movetext } = parseHeaders(text);
  let startFen = START_FEN;
  if (headers.SetUp === '1' && headers.FEN) {
    const v = validateFen(headers.FEN);
    if (!v.ok || !v.fen) throw new Error(`Invalid FEN header: ${v.issues[0]?.message ?? 'unknown'}`);
    startFen = v.fen;
  }
  let tree = createTree(startFen);
  const warnings: string[] = [];
  let result = headers.Result ?? '*';

  // `cur` is the node of the last played move; `prev` the node before it, used when a variation opens.
  let cur = 0;
  const stack: Array<{ cur: number; prev: number }> = [];
  let prev = 0;
  for (const tok of tokenize(movetext)) {
    switch (tok.t) {
      case 'move': {
        const parent = cur;
        try {
          const r = addMove(tree, parent, tok.v);
          tree = r.tree; prev = parent; cur = r.id;
        } catch {
          const fen = tree.nodes[parent].fen;
          throw new Error(`Illegal or unreadable move "${tok.v}" in position ${fen}`);
        }
        break;
      }
      case 'open':
        if (cur === 0) throw new Error('Variation before the first move');
        stack.push({ cur, prev });
        cur = prev; // the variation is an alternative to the last move
        break;
      case 'close': {
        const top = stack.pop();
        if (!top) throw new Error('Unbalanced ")" in PGN');
        cur = top.cur; prev = top.prev;
        break;
      }
      case 'comment': {
        const n = tree.nodes[cur];
        tree = { ...tree, nodes: { ...tree.nodes, [cur]: { ...n, comment: n.comment ? `${n.comment} ${tok.v}` : tok.v } } };
        break;
      }
      case 'nag': {
        const n = tree.nodes[cur];
        tree = { ...tree, nodes: { ...tree.nodes, [cur]: { ...n, nags: [...(n.nags ?? []), tok.v] } } };
        break;
      }
      case 'result':
        result = tok.v;
        break;
    }
  }
  if (stack.length) warnings.push('Unclosed variation parenthesis at end of game.');
  return { headers, tree, result, warnings };
}

/** Parse PGN text (possibly many games). Corrupted games are reported in `errors`, not thrown. */
export function parsePgn(text: string): PgnParseResult {
  if (typeof text !== 'string') return { games: [], errors: [{ index: 0, message: 'PGN input is not text.' }] };
  if (text.length > MAX_PGN_BYTES) return { games: [], errors: [{ index: 0, message: 'PGN file is larger than 20 MB.' }] };
  const games: ParsedGame[] = [];
  const errors: PgnParseResult['errors'] = [];
  const chunks = splitGames(text);
  if (chunks.length === 0) errors.push({ index: 0, message: 'No PGN game found.' });
  chunks.forEach((chunk, index) => {
    try {
      const g = parseGame(chunk);
      games.push(g);
    } catch (e) {
      errors.push({ index, message: (e as Error).message });
    }
  });
  return { games, errors };
}

function escapeHeader(v: string): string {
  return v.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/** Serialize a tree to PGN (main line plus variations in parentheses). */
export function exportPgn(tree: MoveTree, headers: PgnHeaders = {}, result = '*'): string {
  const h: PgnHeaders = { Event: '?', Site: '?', Date: '????.??.??', Round: '?', White: '?', Black: '?', ...headers, Result: result };
  const root = tree.nodes[0];
  if (root.fen !== START_FEN) { h.SetUp = '1'; h.FEN = root.fen; }
  const tagBlock = Object.entries(h).map(([k, v]) => `[${k} "${escapeHeader(v)}"]`).join('\n');

  const write = (id: number, ply: number, forceNumber: boolean): string => {
    const node = tree.nodes[id];
    const fenParts = tree.nodes[node.parent ?? 0].fen.split(' ');
    const white = fenParts[1] === 'w';
    const moveNo = Number(fenParts[5] ?? '1');
    let s = '';
    if (white) s += `${moveNo}. `;
    else if (forceNumber) s += `${moveNo}... `;
    s += node.san;
    for (const n of node.nags ?? []) s += ` $${n}`;
    if (node.comment) s += ` {${node.comment.replace(/[{}]/g, '')}}`;
    return s;
  };

  const walk = (fromId: number): string => {
    const parts: string[] = [];
    let id = fromId;
    let force = true;
    while (true) {
      const node = tree.nodes[id];
      if (!node.children.length) break;
      const [main, ...alts] = node.children;
      parts.push(write(main, 0, force));
      force = false;
      for (const a of alts) {
        parts.push(`(${write(a, 0, true)}${tree.nodes[a].children.length ? ' ' + walk(a) : ''})`);
        force = true;
      }
      id = main;
    }
    return parts.join(' ');
  };

  return `${tagBlock}\n\n${walk(0)} ${result}`.trim() + '\n';
}

/** Quick check used by the UI: is this text plausibly a PGN game? */
export function looksLikePgn(text: string): boolean {
  return /\b1\.\s*\S/.test(text) || /^\s*\[\s*\w+\s+"/m.test(text);
}

/** Replay helper for tests/UI: SAN list of the main line. */
export function mainlineSans(game: ParsedGame): string[] {
  const out: string[] = [];
  let id = 0;
  while (game.tree.nodes[id].children.length) {
    id = game.tree.nodes[id].children[0];
    out.push(game.tree.nodes[id].san);
  }
  return out;
}

export { Chess };
