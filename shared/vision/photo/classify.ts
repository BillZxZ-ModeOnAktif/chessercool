import type { PhotoSquare } from './features';

/** A labelled example. `label` is 'e' (empty) or a FEN piece letter. */
export interface Exemplar { label: string; vec: Float32Array }

export interface SquareGuess {
  index: number;
  /** 'e' or FEN letter. */
  label: string;
  /** 0..1: agreement of the nearest neighbours, scaled by how close they are. */
  confidence: number;
  /** Next best labels, best first (for the correction UI). */
  alternatives: string[];
}

function dist2(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; }
  return s;
}

/** Distance between the typical neighbour in a view and a typical unrelated square, used to scale confidence. */
export function classifyAll(squares: PhotoSquare[], ex: Exemplar[], k = 3): SquareGuess[] {
  return squares.map((sq) => {
    const ds = ex.map((e) => ({ label: e.label, d: dist2(sq.vec, e.vec) })).sort((a, b) => a.d - b.d);
    // Per-label best distance, then vote among the k nearest *labels* weighted by closeness.
    const best = new Map<string, number>();
    for (const x of ds) if (!best.has(x.label)) best.set(x.label, x.d);
    const ranked = [...best.entries()].sort((a, b) => a[1] - b[1]);
    const near = ds.slice(0, k);
    const votes = new Map<string, number>();
    for (const n of near) votes.set(n.label, (votes.get(n.label) ?? 0) + 1 / (n.d + 0.05));
    let label = ranked[0][0], top = -1;
    for (const [l, v] of votes) if (v > top) { top = v; label = l; }
    const total = [...votes.values()].reduce((a, b) => a + b, 0);
    const agreement = top / total;
    const d1 = ranked[0][1], d2 = ranked[1]?.[1] ?? d1 * 2;
    const margin = Math.min(1, Math.max(0, (d2 - d1) / (d1 + d2 + 1e-6) * 4));
    return { index: sq.index, label, confidence: Math.min(agreement, 0.35 + margin * 0.65), alternatives: ranked.map((r) => r[0]).filter((l) => l !== label).slice(0, 3) };
  });
}

/** Standard starting position as labels in image order for a board seen with white at the bottom (a8 top-left). */
export function startLabels(whiteAtBottom = true): string[] {
  const back = 'rnbqkbnr';
  const rows: string[][] = [
    back.split(''), Array(8).fill('p'), ...Array(4).fill(null).map(() => Array(8).fill('e')), Array(8).fill('P'), back.toUpperCase().split(''),
  ];
  const flat = rows.flat();
  return whiteAtBottom ? flat : flat.reverse();
}
