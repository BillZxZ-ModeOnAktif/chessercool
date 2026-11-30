import { Chess } from 'chess.js';

/**
 * A board as 64 entries in FEN reading order: index 0 = a8, 7 = h8, 56 = a1, 63 = h1.
 * Entries are FEN piece letters ('P','n',...) or null.
 */
export type Placement = (string | null)[];

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
export const EMPTY_FEN = '8/8/8/8/8/8/8/8 w - - 0 1';

export const PIECE_LETTERS = 'PNBRQKpnbrqk';

export function squareName(index: number): string {
  return 'abcdefgh'[index % 8] + String(8 - Math.floor(index / 8));
}

export function squareIndex(name: string): number {
  const f = name.charCodeAt(0) - 97;
  const r = Number(name[1]);
  if (f < 0 || f > 7 || !(r >= 1 && r <= 8)) throw new Error(`Bad square: ${name}`);
  return (8 - r) * 8 + f;
}

export function emptyPlacement(): Placement {
  return Array<string | null>(64).fill(null);
}

export function placementFromFen(fen: string): Placement {
  const rows = fen.trim().split(/\s+/)[0].split('/');
  if (rows.length !== 8) throw new Error('FEN placement must have 8 ranks');
  const out: Placement = [];
  for (const row of rows) {
    let n = 0;
    for (const ch of row) {
      if (/[1-8]/.test(ch)) {
        for (let i = 0; i < Number(ch); i++) { out.push(null); n++; }
      } else if (PIECE_LETTERS.includes(ch)) {
        out.push(ch); n++;
      } else {
        throw new Error(`Invalid FEN character "${ch}"`);
      }
    }
    if (n !== 8) throw new Error('Each FEN rank must describe 8 files');
  }
  return out;
}

export function placementToFen(p: Placement): string {
  const rows: string[] = [];
  for (let r = 0; r < 8; r++) {
    let row = '';
    let empty = 0;
    for (let f = 0; f < 8; f++) {
      const c = p[r * 8 + f];
      if (!c) { empty++; continue; }
      if (empty) { row += empty; empty = 0; }
      row += c;
    }
    if (empty) row += empty;
    rows.push(row);
  }
  return rows.join('/');
}

/** Rotate a board by 180 degrees (used when a screenshot has Black at the bottom). */
export function rotate180(p: Placement): Placement {
  return [...p].reverse();
}

export interface FenParts {
  placement: string;
  turn: 'w' | 'b';
  castling: string;
  enPassant: string;
  halfmove: number;
  fullmove: number;
}

export function parseFenParts(fen: string): FenParts {
  const f = fen.trim().split(/\s+/);
  if (f.length < 2) throw new Error('FEN needs at least a placement and a side to move');
  const turn = f[1];
  if (turn !== 'w' && turn !== 'b') throw new Error('Side to move must be "w" or "b"');
  return {
    placement: f[0],
    turn,
    castling: f[2] ?? '-',
    enPassant: f[3] ?? '-',
    halfmove: f[4] !== undefined ? Number(f[4]) : 0,
    fullmove: f[5] !== undefined ? Number(f[5]) : 1,
  };
}

export function buildFen(p: Placement, opts: { turn?: 'w' | 'b'; castling?: string; enPassant?: string; halfmove?: number; fullmove?: number } = {}): string {
  return [
    placementToFen(p),
    opts.turn ?? 'w',
    opts.castling && opts.castling.length ? opts.castling : '-',
    opts.enPassant ?? '-',
    opts.halfmove ?? 0,
    opts.fullmove ?? 1,
  ].join(' ');
}

/** Castling rights that are *possible* given where kings and rooks stand. */
export function plausibleCastling(p: Placement): string {
  let s = '';
  if (p[60] === 'K' && p[63] === 'R') s += 'K';
  if (p[60] === 'K' && p[56] === 'R') s += 'Q';
  if (p[4] === 'k' && p[7] === 'r') s += 'k';
  if (p[4] === 'k' && p[0] === 'r') s += 'q';
  return s || '-';
}

export interface FenIssue {
  code:
    | 'format' | 'placement' | 'turn' | 'castling' | 'enpassant' | 'counters'
    | 'kings' | 'pawns' | 'pieces' | 'check' | 'adjacent-kings' | 'promotion';
  message: string;
}

export interface FenValidation {
  ok: boolean;
  issues: FenIssue[];
  /** Normalized six-field FEN when parseable, else null. */
  fen: string | null;
}

/**
 * Strict FEN validation. Goes beyond chess.js: piece counts, promotion arithmetic,
 * pawn ranks, adjacent kings, "side not to move is in check", castling and en-passant sanity.
 */
export function validateFen(input: string): FenValidation {
  const issues: FenIssue[] = [];
  const text = (input ?? '').trim().replace(/\s+/g, ' ');
  if (!text) return { ok: false, issues: [{ code: 'format', message: 'FEN is empty.' }], fen: null };
  if (text.length > 120) return { ok: false, issues: [{ code: 'format', message: 'FEN is too long.' }], fen: null };

  const fields = text.split(' ');
  if (fields.length !== 4 && fields.length !== 6) {
    return { ok: false, issues: [{ code: 'format', message: `FEN must have 4 or 6 fields, found ${fields.length}.` }], fen: null };
  }
  let placement: Placement;
  try {
    placement = placementFromFen(text);
  } catch (e) {
    return { ok: false, issues: [{ code: 'placement', message: (e as Error).message }], fen: null };
  }
  const [, turn, castling, ep, half = '0', full = '1'] = fields;
  if (turn !== 'w' && turn !== 'b') issues.push({ code: 'turn', message: 'Side to move must be "w" or "b".' });
  if (!/^(-|[KQkq]{1,4})$/.test(castling)) issues.push({ code: 'castling', message: 'Castling field is invalid.' });
  if (!/^(-|[a-h][36])$/.test(ep)) issues.push({ code: 'enpassant', message: 'En-passant square is invalid.' });
  if (!/^\d+$/.test(half) || !/^[1-9]\d*$/.test(full)) issues.push({ code: 'counters', message: 'Move counters must be numbers (fullmove ≥ 1).' });

  const count = (c: string) => placement.filter((x) => x === c).length;
  const wK = count('K'), bK = count('k');
  if (wK !== 1 || bK !== 1) issues.push({ code: 'kings', message: `Each side needs exactly one king (White ${wK}, Black ${bK}).` });

  for (let i = 0; i < 8; i++) {
    if (placement[i] === 'P' || placement[i] === 'p' || placement[56 + i] === 'P' || placement[56 + i] === 'p') {
      issues.push({ code: 'pawns', message: 'Pawns cannot stand on the first or eighth rank.' });
      break;
    }
  }
  for (const side of ['w', 'b'] as const) {
    const L = side === 'w' ? 'PNBRQK' : 'pnbrqk';
    const n = (c: string) => count(L[PIECE_LETTERS.slice(0, 6).indexOf(c)]);
    const pawns = n('P'), knights = n('N'), bishops = n('B'), rooks = n('R'), queens = n('Q');
    const total = pawns + knights + bishops + rooks + queens + 1;
    const name = side === 'w' ? 'White' : 'Black';
    if (pawns > 8) issues.push({ code: 'pawns', message: `${name} has more than 8 pawns.` });
    if (total > 16) issues.push({ code: 'pieces', message: `${name} has more than 16 pieces.` });
    const extra = Math.max(0, queens - 1) + Math.max(0, rooks - 2) + Math.max(0, bishops - 2) + Math.max(0, knights - 2);
    if (extra > 8 - Math.min(8, pawns)) issues.push({ code: 'promotion', message: `${name} has more promoted pieces than missing pawns allow.` });
  }

  if (wK === 1 && bK === 1) {
    const a = placement.indexOf('K'), b = placement.indexOf('k');
    if (Math.abs((a % 8) - (b % 8)) <= 1 && Math.abs(Math.floor(a / 8) - Math.floor(b / 8)) <= 1) {
      issues.push({ code: 'adjacent-kings', message: 'The two kings cannot stand next to each other.' });
    }
  }

  if (castling !== '-' && /^[KQkq]+$/.test(castling)) {
    const need: Record<string, [number, string, number, string]> = {
      K: [60, 'K', 63, 'R'], Q: [60, 'K', 56, 'R'], k: [4, 'k', 7, 'r'], q: [4, 'k', 0, 'r'],
    };
    for (const ch of castling) {
      const [ki, kp, ri, rp] = need[ch];
      if (placement[ki] !== kp || placement[ri] !== rp) {
        issues.push({ code: 'castling', message: `Castling right "${ch}" is set but the king/rook are not on their home squares.` });
      }
    }
  }

  if (ep !== '-' && /^[a-h][36]$/.test(ep) && (turn === 'w' || turn === 'b')) {
    const rankOk = (turn === 'w' && ep[1] === '6') || (turn === 'b' && ep[1] === '3');
    const idx = squareIndex(ep);
    const pawnIdx = turn === 'w' ? idx + 8 : idx - 8;
    const pawn = turn === 'w' ? 'p' : 'P';
    if (!rankOk || placement[pawnIdx] !== pawn || placement[idx]) {
      issues.push({ code: 'enpassant', message: 'En-passant square is inconsistent with the position.' });
    }
  }

  // "Side not to move is in check" is illegal. Needs both kings, so only test when the rest is sane.
  if (!issues.some((i) => i.code === 'kings' || i.code === 'placement' || i.code === 'adjacent-kings') && (turn === 'w' || turn === 'b')) {
    try {
      const normalized = `${text.split(' ').slice(0, 4).join(' ')} ${half} ${full}`;
      const chess = new Chess(normalized, { skipValidation: true });
      const idleColor = turn === 'w' ? 'b' : 'w';
      const kingSq = squareName(placement.indexOf(idleColor === 'w' ? 'K' : 'k'));
      if (chess.isAttacked(kingSq as never, turn)) {
        issues.push({ code: 'check', message: `${idleColor === 'w' ? 'White' : 'Black'} king is in check but it is not that side's move.` });
      }
    } catch {
      issues.push({ code: 'format', message: 'The position could not be loaded.' });
    }
  }

  const normalized = `${fields.slice(0, 4).join(' ')} ${fields.length === 6 ? half : '0'} ${fields.length === 6 ? full : '1'}`;
  return { ok: issues.length === 0, issues, fen: normalized };
}

/** Full FEN, or throws with a human-readable message. */
export function requireValidFen(input: string): string {
  const v = validateFen(input);
  if (!v.ok || !v.fen) throw new Error(v.issues.map((i) => i.message).join(' ') || 'Invalid FEN');
  return v.fen;
}

export function sideToMove(fen: string): 'w' | 'b' {
  return fen.trim().split(/\s+/)[1] === 'b' ? 'b' : 'w';
}
