import type { RGBAImage } from '../image';
import { classifyAll, startLabels, type Exemplar, type SquareGuess } from './classify';
import { extractAll, type PhotoSquare } from './features';
import { warpBoard, type BoardQuads, type Pt } from './warp';

/** What the app remembers about the user's physical set + camera habits. Plain data so it can live in localStorage. */
export interface PhotoExemplars {
  version: 1;
  /** Exposure-independent vectors for empty / white / black decisions. label: 'e' | 'w' | 'b'. */
  coarse: Array<{ label: string; v: number[] }>;
  /** Piece-shape vectors, label = FEN letter. */
  shape: Array<{ label: string; v: number[] }>;
}

export const EMPTY_EXEMPLARS: PhotoExemplars = { version: 1, coarse: [], shape: [] };

const MAX_PER_LABEL = 40;
const K1 = 3;

export interface PhotoRecognition {
  /** 64 guesses in the rectified view's order (row 0 = top-left on screen), before orientation. */
  squares: SquareGuess[];
  features: PhotoSquare[];
  /** 0..1: how face-on the photo is. Low-angle photos make far squares tiny and hidden by pieces. */
  viewQuality: number;
  warped: RGBAImage;
}

const toEx = (list: PhotoExemplars['coarse']): Exemplar[] => list.map((e) => ({ label: e.label, vec: Float32Array.from(e.v) }));

function pieceColor(label: string): 'w' | 'b' { return label === label.toUpperCase() ? 'w' : 'b'; }

/** How face-on a photo is: ratio of the near to the far board edge length, 1 = top-down. */
export function viewQuality(board: BoardQuads, width: number, height: number): number {
  const quad = board.kind === 'quad' ? board.quad : [board.left[0], board.right[1], board.right[2], board.left[3]] as [Pt, Pt, Pt, Pt];
  const len = (a: Pt, b: Pt) => Math.hypot((a.x - b.x) * width, (a.y - b.y) * height);
  const top = len(quad[0], quad[1]), bottom = len(quad[3], quad[2]), left = len(quad[0], quad[3]), right = len(quad[1], quad[2]);
  const edgeRatio = Math.min(top, bottom) / Math.max(top, bottom);
  const foreshort = Math.min(left, right) / Math.max(1, Math.max(top, bottom)); // a board seen from the side looks flat
  return Math.max(0, Math.min(1, Math.min(edgeRatio * 1.2, foreshort * 1.3)));
}

/**
 * Recognise one photograph. `board` holds the corner points in normalised image coordinates (0..1).
 * Without calibration only empty/colour decisions are possible and piece types come back as '?' (the user fills them in).
 */
export function recognizePhoto(img: RGBAImage, board: BoardQuads, ex: PhotoExemplars | null): PhotoRecognition {
  const px = (p: Pt): Pt => ({ x: p.x * img.width, y: p.y * img.height });
  const pb: BoardQuads = board.kind === 'quad'
    ? { kind: 'quad', quad: board.quad.map(px) as [Pt, Pt, Pt, Pt] }
    : { kind: 'split', left: board.left.map(px) as [Pt, Pt, Pt, Pt], right: board.right.map(px) as [Pt, Pt, Pt, Pt] };
  const warped = warpBoard(img, pb, 48, 1);
  const { squares: feats } = extractAll(warped);
  const quality = viewQuality(board, img.width, img.height);

  const coarseEx = toEx(ex?.coarse ?? []);
  if (!coarseEx.length) {
    // No calibration yet: nothing to compare with. Everything is unknown and has to be confirmed.
    return { squares: feats.map((f) => ({ index: f.index, label: '?', confidence: 0, alternatives: [] })), features: feats, viewQuality: quality, warped: warped.image };
  }
  // Stage 1: empty / white / black on the small exposure-independent vector.
  const stage1 = classifyAll(feats.map((f) => ({ ...f, vec: f.coarse })), coarseEx, K1);
  const shapeEx = toEx(ex?.shape ?? []);
  const out: SquareGuess[] = stage1.map((g, i) => {
    if (g.label === 'e') return g;
    const color: 'w' | 'b' = g.label === 'w' ? 'w' : 'b';
    const pool = shapeEx.filter((e) => pieceColor(e.label) === color);
    if (!pool.length) return { ...g, label: color === 'w' ? '?w' : '?b', alternatives: [] };
    const t = classifyAll([feats[i]], pool, 3)[0];
    return { index: g.index, label: t.label, confidence: Math.min(g.confidence, t.confidence), alternatives: t.alternatives };
  });
  return { squares: out, features: feats, viewQuality: quality, warped: warped.image };
}

/** Add labelled squares to the calibration. `labels`: 'e' or FEN letter per square in the rectified view's order. */
export function learnPhoto(prev: PhotoExemplars | null, features: PhotoSquare[], labels: Array<string | null>): PhotoExemplars {
  const out: PhotoExemplars = { version: 1, coarse: [...(prev?.coarse ?? [])], shape: [...(prev?.shape ?? [])] };
  features.forEach((f, i) => {
    const l = labels[i];
    if (!l || l.startsWith('?')) return;
    out.coarse.push({ label: l === 'e' ? 'e' : pieceColor(l), v: Array.from(f.coarse) });
    if (l !== 'e') out.shape.push({ label: l, v: Array.from(f.vec) });
  });
  const cap = (list: PhotoExemplars['coarse']) => {
    const counts = new Map<string, number>(); const kept: typeof list = [];
    for (const e of [...list].reverse()) { const c = counts.get(e.label) ?? 0; if (c >= MAX_PER_LABEL) continue; counts.set(e.label, c + 1); kept.push(e); }
    return kept.reverse();
  };
  out.coarse = cap(out.coarse); out.shape = cap(out.shape);
  return out;
}

/** Calibrate from a photo of the standard starting position (white at the bottom of the photo unless told otherwise). */
export function learnFromStartPosition(prev: PhotoExemplars | null, features: PhotoSquare[], whiteAtBottom: boolean): PhotoExemplars {
  return learnPhoto(prev, features, startLabels(whiteAtBottom));
}

/** Quarter turns clockwise needed so that white's side is at the bottom. Index in → index out. */
export function rotateLabels<T>(items: T[], quarterTurns: number): T[] {
  let cur = items;
  for (let t = 0; t < ((quarterTurns % 4) + 4) % 4; t++) {
    const next = new Array<T>(64);
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) next[c * 8 + (7 - r)] = cur[r * 8 + c];
    cur = next;
  }
  return cur;
}

export interface FusedSquare { index: number; label: string; confidence: number; agreeing: number }

/** Combine several photos of the same board (already rotated to the same orientation) by confidence- and quality-weighted voting. */
export function fusePhotos(views: Array<{ squares: SquareGuess[]; quality: number }>): FusedSquare[] {
  const res: FusedSquare[] = [];
  for (let i = 0; i < 64; i++) {
    const votes = new Map<string, number>();
    let total = 0;
    for (const v of views) {
      const g = v.squares[i];
      if (!g || g.label === '?') continue;
      const w = (0.15 + g.confidence) * (0.2 + v.quality);
      votes.set(g.label, (votes.get(g.label) ?? 0) + w); total += w;
    }
    if (!total) { res.push({ index: i, label: '?', confidence: 0, agreeing: 0 }); continue; }
    const [label, score] = [...votes.entries()].sort((a, b) => b[1] - a[1])[0];
    const agreeing = views.filter((v) => v.squares[i]?.label === label).length;
    res.push({ index: i, label, confidence: Math.min(1, (score / total) * (agreeing / views.length * 0.4 + 0.6)), agreeing });
  }
  return res;
}
