import data from './data/openings.json';

/**
 * Opening theory from the Lichess chess-openings database (CC0): every position reached by a named line.
 * Positions are keyed by placement + side to move + castling rights (en passant ignored) → FNV-1a 32-bit.
 * Rebuild the data with `node scripts/build-openings.mjs <checkout of lichess-org/chess-openings>`.
 */
const BOOK = new Set<number>(data.book as number[]);
const NAMES = data.names as Record<string, string>;

export function positionKey(fen: string): number {
  const f = fen.split(' ');
  const s = `${f[0]} ${f[1]} ${f[2]}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h;
}

export const isBookPosition = (fen: string): boolean => BOOK.has(positionKey(fen));

/** "C20 King's Pawn Game" style label when the position ends a named line, otherwise null. */
export function openingName(fen: string): string | null {
  return NAMES[String(positionKey(fen))] ?? null;
}
