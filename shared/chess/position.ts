import { Chess, type Move, type Square, type PieceSymbol, type Color } from 'chess.js';
import { placementFromFen, squareName, type Placement } from './fen';

export const PIECE_VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/** Destination map in the shape chessground expects: from -> [to, ...]. */
export function legalDests(fen: string): Map<string, string[]> {
  const chess = new Chess(fen);
  const dests = new Map<string, string[]>();
  for (const m of chess.moves({ verbose: true })) {
    const arr = dests.get(m.from) ?? [];
    arr.push(m.to);
    dests.set(m.from, arr);
  }
  return dests;
}

export interface UciMoveInfo {
  san: string;
  from: string;
  to: string;
  piece: string;
  captured?: string;
  promotion?: string;
  flags: string;
  fenAfter: string;
  givesCheck: boolean;
  isMate: boolean;
}

/** Apply a UCI move to a FEN. Returns null if the move is illegal in that position. */
export function applyUci(fen: string, uci: string): UciMoveInfo | null {
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return null;
  const chess = new Chess(fen);
  let m: Move;
  try {
    m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  } catch {
    return null;
  }
  return {
    san: m.san, from: m.from, to: m.to, piece: m.piece, captured: m.captured,
    promotion: m.promotion, flags: m.flags, fenAfter: chess.fen(),
    givesCheck: chess.inCheck(), isMate: chess.isCheckmate(),
  };
}

export interface PvStep { uci: string; san: string; fenBefore: string; fenAfter: string; moveNumber: number; color: Color }

/** Convert a UCI principal variation to SAN steps. Stops at the first illegal move. */
export function pvToSteps(fen: string, pv: string[], maxPlies = 40): PvStep[] {
  const chess = new Chess(fen);
  const steps: PvStep[] = [];
  for (const uci of pv.slice(0, maxPlies)) {
    const before = chess.fen();
    const color = chess.turn();
    const moveNumber = chess.moveNumber();
    let m: Move;
    try {
      m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    } catch {
      break;
    }
    steps.push({ uci, san: m.san, fenBefore: before, fenAfter: chess.fen(), moveNumber, color });
  }
  return steps;
}

/** "12. Nf3 Nc6 13. Bb5" or "12... Nc6 13. Bb5". */
export function formatPv(fen: string, pv: string[], maxPlies = 12): string {
  const steps = pvToSteps(fen, pv, maxPlies);
  let out = '';
  steps.forEach((s, i) => {
    if (s.color === 'w') out += `${s.moveNumber}. ${s.san} `;
    else out += i === 0 ? `${s.moveNumber}... ${s.san} ` : `${s.san} `;
  });
  return out.trim();
}

export interface MaterialInfo {
  white: Record<'p' | 'n' | 'b' | 'r' | 'q', number>;
  black: Record<'p' | 'n' | 'b' | 'r' | 'q', number>;
  whitePoints: number;
  blackPoints: number;
  /** White minus Black, in pawns. */
  balance: number;
  /** Pieces missing from each side relative to the standard set (captured by the opponent). */
  capturedByWhite: string[]; // black pieces White has taken, e.g. ['p','p','n']
  capturedByBlack: string[]; // white pieces Black has taken (lower-case type letters)
}

export function materialInfo(fenOrPlacement: string | Placement): MaterialInfo {
  const pl = typeof fenOrPlacement === 'string' ? placementFromFen(fenOrPlacement) : fenOrPlacement;
  const zero = () => ({ p: 0, n: 0, b: 0, r: 0, q: 0 });
  const white = zero(), black = zero();
  for (const c of pl) {
    if (!c || c.toLowerCase() === 'k') continue;
    const t = c.toLowerCase() as 'p' | 'n' | 'b' | 'r' | 'q';
    if (c === c.toUpperCase()) white[t]++; else black[t]++;
  }
  const pts = (m: typeof white) => m.p + 3 * m.n + 3 * m.b + 5 * m.r + 9 * m.q;
  const start = { p: 8, n: 2, b: 2, r: 2, q: 1 };
  const captured = (m: typeof white) => {
    const out: string[] = [];
    // A promotion makes a "missing pawn" and an "extra piece"; count missing pieces first, then pawns net of promotions.
    let promoted = 0;
    for (const t of ['q', 'r', 'b', 'n'] as const) promoted += Math.max(0, m[t] - start[t]);
    for (const t of ['q', 'r', 'b', 'n'] as const) {
      for (let i = 0; i < Math.max(0, start[t] - m[t]); i++) out.push(t);
    }
    const missingPawns = Math.max(0, start.p - m.p - promoted);
    for (let i = 0; i < missingPawns; i++) out.push('p');
    return out;
  };
  return {
    white, black,
    whitePoints: pts(white), blackPoints: pts(black), balance: pts(white) - pts(black),
    capturedByBlack: captured(white), capturedByWhite: captured(black),
  };
}

/** Square of the king that is currently in check, or null. */
export function checkSquare(fen: string): string | null {
  const chess = new Chess(fen);
  if (!chess.inCheck()) return null;
  const turn = chess.turn();
  const pl = placementFromFen(fen);
  const idx = pl.indexOf(turn === 'w' ? 'K' : 'k');
  return idx >= 0 ? squareName(idx) : null;
}

export interface HangingPiece { square: string; piece: string; attackedBy: string[]; defendedBy: string[]; reason: 'undefended' | 'attacked by lesser piece' }

/** Static scan: pieces that are attacked and either undefended or attacked by a cheaper piece. */
export function hangingPieces(fen: string): HangingPiece[] {
  const chess = new Chess(fen, { skipValidation: true });
  const pl = placementFromFen(fen);
  const out: HangingPiece[] = [];
  pl.forEach((c, i) => {
    if (!c || c.toLowerCase() === 'k') return;
    const color: Color = c === c.toUpperCase() ? 'w' : 'b';
    const opp: Color = color === 'w' ? 'b' : 'w';
    const sq = squareName(i) as Square;
    const attackers = chess.attackers(sq, opp);
    if (!attackers.length) return;
    const defenders = chess.attackers(sq, color);
    const value = PIECE_VALUE[c.toLowerCase()];
    const attackerValues = attackers.map((a) => PIECE_VALUE[(chess.get(a)?.type ?? 'k') as string] ?? 99);
    const minAttacker = Math.min(...attackerValues.map((v, k) => (chess.get(attackers[k])?.type === 'k' ? 99 : v)));
    if (defenders.length === 0) {
      out.push({ square: sq, piece: c, attackedBy: attackers, defendedBy: defenders, reason: 'undefended' });
    } else if (minAttacker < value) {
      out.push({ square: sq, piece: c, attackedBy: attackers, defendedBy: defenders, reason: 'attacked by lesser piece' });
    }
  });
  return out;
}

/** FEN with the side to move flipped and en-passant cleared ("null move"), or null if the mover is in check. */
export function nullMoveFen(fen: string): string | null {
  const parts = fen.trim().split(/\s+/);
  const chess = new Chess(fen, { skipValidation: true });
  if (chess.inCheck()) return null;
  parts[1] = parts[1] === 'w' ? 'b' : 'w';
  parts[3] = '-';
  const f = [...parts];
  while (f.length < 6) f.push(f.length === 4 ? '0' : '1');
  return f.join(' ');
}

export type MoveTag = 'checkmate' | 'check' | 'capture' | 'promotion' | 'castling' | 'en passant' | 'sacrifice';

/** Describe what a move does, from the board alone (no engine claims). */
export function tagMove(fen: string, uci: string): MoveTag[] {
  const info = applyUci(fen, uci);
  if (!info) return [];
  const tags: MoveTag[] = [];
  if (info.isMate) tags.push('checkmate');
  else if (info.givesCheck) tags.push('check');
  if (info.captured) tags.push('capture');
  if (info.promotion) tags.push('promotion');
  if (info.flags.includes('k') || info.flags.includes('q')) tags.push('castling');
  if (info.flags.includes('e')) tags.push('en passant');
  // Moving a piece onto a square where the opponent can take it for less than it is worth and nothing defends it.
  const after = new Chess(info.fenAfter, { skipValidation: true });
  const mover: Color = fen.split(' ')[1] === 'w' ? 'w' : 'b';
  const opp: Color = mover === 'w' ? 'b' : 'w';
  const sq = info.to as Square;
  const att = after.attackers(sq, opp);
  if (att.length && info.piece !== 'k') {
    const def = after.attackers(sq, mover);
    const val = PIECE_VALUE[(info.promotion ?? info.piece) as PieceSymbol];
    const cheapest = Math.min(...att.map((a) => (after.get(a)?.type === 'k' ? 99 : PIECE_VALUE[after.get(a)?.type as string])));
    const gain = info.captured ? PIECE_VALUE[info.captured] : 0;
    if ((!def.length && val > gain) || (cheapest < val && gain < val - cheapest)) tags.push('sacrifice');
  }
  return tags;
}

/** Fold a long move list into pairs for display: [ [1, 'e4', 'e5'], ... ]. */
export function mainlinePairs(sans: string[], startMove = 1, blackFirst = false): Array<[number, string | null, string | null]> {
  const rows: Array<[number, string | null, string | null]> = [];
  let n = startMove;
  let i = 0;
  if (blackFirst && sans.length) { rows.push([n, null, sans[0]]); i = 1; n++; }
  for (; i < sans.length; i += 2) rows.push([n++, sans[i], sans[i + 1] ?? null]);
  return rows;
}
