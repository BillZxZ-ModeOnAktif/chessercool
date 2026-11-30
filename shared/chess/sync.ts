import { Chess } from 'chess.js';
import { START_FEN, placementFromFen, placementToFen, squareName, type Placement } from './fen';

/**
 * Position synchronisation for analysis-board sessions.
 * Input: a validated, confirmed recognition (placement + orientation handled upstream).
 * Output: what changed relative to the previous accepted position and which FEN to analyse.
 */

export interface ChangedSquare { square: string; before: string | null; after: string | null }

export function diffPlacements(a: Placement, b: Placement): ChangedSquare[] {
  const out: ChangedSquare[] = [];
  for (let i = 0; i < 64; i++) {
    if ((a[i] ?? null) !== (b[i] ?? null)) out.push({ square: squareName(i), before: a[i] ?? null, after: b[i] ?? null });
  }
  return out;
}

export type SyncDecision =
  | { kind: 'unchanged' }
  | { kind: 'move'; fen: string; moves: Array<{ uci: string; san: string }>; changed: ChangedSquare[] }
  | { kind: 'navigated'; fen: string; changed: ChangedSquare[] }
  | { kind: 'setup'; fen: string; changed: ChangedSquare[]; assumptions: string[] };

function placementKey(fen: string): string {
  return fen.split(' ')[0];
}

/** Find a legal sequence of up to `maxPlies` moves from `fen` that yields exactly this placement. */
export function findMoveSequence(fen: string, targetPlacement: string, maxPlies = 2): Array<{ uci: string; san: string; fen: string }> | null {
  const search = (f: string, depth: number): Array<{ uci: string; san: string; fen: string }> | null => {
    const chess = new Chess(f);
    for (const m of chess.moves({ verbose: true })) {
      const c2 = new Chess(f);
      c2.move(m);
      const nf = c2.fen();
      const step = { uci: m.from + m.to + (m.promotion ?? ''), san: m.san, fen: nf };
      if (placementKey(nf) === targetPlacement) return [step];
      if (depth > 1) {
        const rest = search(nf, depth - 1);
        if (rest) return [step, ...rest];
      }
    }
    return null;
  };
  return search(fen, maxPlies);
}

/**
 * Tracks the sequence of positions seen in a capture session.
 * Prevents duplicate engine calculations and explains how the board changed.
 */
export class PositionSynchronizer {
  private current: string | null = null;
  private seen = new Map<string, string>(); // placement → full FEN (most recent)

  get fen(): string | null { return this.current; }

  reset(fen?: string): void {
    this.current = fen ?? null;
    this.seen.clear();
    if (fen) this.seen.set(placementKey(fen), fen);
  }

  /**
   * @param placement  confirmed board in FEN order
   * @param fallback   side-to-move / castling to use if the position cannot be derived from the previous one
   */
  ingest(placement: Placement, fallback: { turn: 'w' | 'b'; castling: string }): SyncDecision {
    const key = placementToFen(placement);
    const prev = this.current;
    if (prev && placementKey(prev) === key) return { kind: 'unchanged' };

    const changed = prev ? diffPlacements(placementFromFen(prev), placement) : [];

    if (prev) {
      // 1) One or two legal moves from the previous position.
      try {
        const seq = findMoveSequence(prev, key, 2);
        if (seq) {
          const fen = seq[seq.length - 1].fen;
          this.accept(fen);
          return { kind: 'move', fen, moves: seq.map(({ uci, san }) => ({ uci, san })), changed };
        }
      } catch {
        /* prev not loadable: fall through to setup */
      }
      // 2) The user stepped back/forward to a position seen earlier in this session.
      const earlier = this.seen.get(key);
      if (earlier) {
        this.accept(earlier);
        return { kind: 'navigated', fen: earlier, changed };
      }
    }

    // 3) A different position altogether (new setup, new game): rebuild a FEN from assumptions.
    const assumptions: string[] = [];
    if (!prev) assumptions.push('First position of the session.');
    assumptions.push(`Side to move taken as ${fallback.turn === 'w' ? 'White' : 'Black'}.`);
    const fen = `${key} ${fallback.turn} ${fallback.castling || '-'} - 0 1`;
    this.accept(fen);
    return { kind: 'setup', fen, changed, assumptions };
  }

  private accept(fen: string): void {
    this.current = fen;
    this.seen.set(placementKey(fen), fen);
  }
}

export { START_FEN };
