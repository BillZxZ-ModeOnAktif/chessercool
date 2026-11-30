import { GRID, type SquareFeatures } from './squares';

export type PieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
export const PIECE_TYPES: PieceType[] = ['p', 'n', 'b', 'r', 'q', 'k'];

export interface ShapeTemplate {
  type: PieceType;
  shape: Float32Array;
  norm: Float32Array;
  aspect: number;
  source: 'builtin' | 'learned';
}

/** Everything the classifier knows: shape exemplars plus the luminance of white/black piece fills in the user's theme. */
export interface TemplateSet {
  templates: ShapeTemplate[];
  /** Learned median fill luminance of white / black pieces (undefined → generic 0.5 threshold). */
  whiteLum?: number;
  blackLum?: number;
}

/** 1 − soft Jaccard similarity of two silhouettes. 0 = identical, 1 = disjoint. */
export function shapeDistance(a: Float32Array, b: Float32Array): number {
  let inter = 0, uni = 0;
  for (let i = 0; i < a.length; i++) {
    inter += Math.min(a[i], b[i]);
    uni += Math.max(a[i], b[i]);
  }
  return uni === 0 ? 1 : 1 - inter / uni;
}

/** Combined fixed-frame + scale-invariant distance between a square and a template. */
export function templateDistance(f: Pick<SquareFeatures, 'shape' | 'norm' | 'aspect'>, t: ShapeTemplate): number {
  const fixed = shapeDistance(f.shape, t.shape);
  const norm = shapeDistance(f.norm, t.norm) + 0.12 * Math.abs(Math.log(f.aspect / t.aspect));
  return 0.5 * fixed + 0.5 * norm;
}

export interface Classification {
  /** FEN letter, uppercase = white. */
  piece: string;
  type: PieceType;
  color: 'w' | 'b';
  confidence: number;
  typeConfidence: number;
  colorConfidence: number;
  /** Best distance per piece type (lower = closer), sorted ascending. */
  ranking: Array<{ type: PieceType; dist: number }>;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export function colorThreshold(set: TemplateSet): number {
  if (set.whiteLum !== undefined && set.blackLum !== undefined && set.whiteLum > set.blackLum) {
    return (set.whiteLum + set.blackLum) / 2;
  }
  return 0.5;
}

export function classifySquare(f: SquareFeatures, set: TemplateSet): Classification {
  const best = new Map<PieceType, number>();
  for (const t of set.templates) {
    const d = templateDistance(f, t);
    // Learned exemplars are the user's own theme: trust them a little more.
    const adj = t.source === 'learned' ? d * 0.85 : d;
    const prev = best.get(t.type);
    if (prev === undefined || adj < prev) best.set(t.type, adj);
  }
  const ranking = PIECE_TYPES.filter((t) => best.has(t)).map((t) => ({ type: t, dist: best.get(t)! })).sort((a, b) => a.dist - b.dist);
  const first = ranking[0], second = ranking[1];
  const d1 = first ? first.dist : 1;
  const d2 = second ? second.dist : 1;
  const typeConfidence = clamp01((0.28 - d1) / 0.16) * 0.55 + clamp01((d2 - d1) / 0.1) * 0.45;
  const thr = colorThreshold(set);
  const spread = set.whiteLum !== undefined && set.blackLum !== undefined ? Math.max(0.15, (set.whiteLum - set.blackLum) / 2) : 0.28;
  const color: 'w' | 'b' = f.fillLum >= thr ? 'w' : 'b';
  const colorConfidence = clamp01(Math.abs(f.fillLum - thr) / spread);
  const type = first ? first.type : 'p';
  return {
    piece: color === 'w' ? type.toUpperCase() : type,
    type, color,
    typeConfidence, colorConfidence,
    confidence: Math.min(typeConfidence, colorConfidence * 1.15),
    ranking,
  };
}

// ---------- (de)serialization of template sets ----------

export interface SerializedTemplateSet {
  version: 1;
  grid: number;
  templates: Array<{ t: PieceType; b64: string; nb64: string; aspect: number; src?: 'builtin' | 'learned' }>;
  whiteLum?: number;
  blackLum?: number;
}

function toB64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function fromB64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export function serializeTemplates(set: TemplateSet, only?: 'builtin' | 'learned'): SerializedTemplateSet {
  return {
    version: 1,
    grid: GRID,
    templates: set.templates.filter((t) => !only || t.source === only).map((t) => ({
      t: t.type, src: t.source, aspect: Math.round(t.aspect * 1000) / 1000,
      b64: toB64(Uint8Array.from(t.shape, (v) => Math.round(v * 255))),
      nb64: toB64(Uint8Array.from(t.norm, (v) => Math.round(v * 255))),
    })),
    whiteLum: set.whiteLum,
    blackLum: set.blackLum,
  };
}

export function deserializeTemplates(s: SerializedTemplateSet, defaultSource: 'builtin' | 'learned' = 'builtin'): TemplateSet {
  if (!s || s.version !== 1 || s.grid !== GRID || !Array.isArray(s.templates)) throw new Error('Unsupported template set');
  const templates: ShapeTemplate[] = [];
  for (const t of s.templates) {
    if (!PIECE_TYPES.includes(t.t)) continue;
    const bytes = fromB64(t.b64), nbytes = fromB64(t.nb64);
    if (bytes.length !== GRID * GRID || nbytes.length !== GRID * GRID || !(t.aspect > 0)) continue;
    templates.push({
      type: t.t, source: t.src ?? defaultSource, aspect: t.aspect,
      shape: Float32Array.from(bytes, (b) => b / 255), norm: Float32Array.from(nbytes, (b) => b / 255),
    });
  }
  return { templates, whiteLum: s.whiteLum, blackLum: s.blackLum };
}

export function mergeTemplateSets(base: TemplateSet, learned: TemplateSet | null): TemplateSet {
  if (!learned) return base;
  return {
    templates: [...base.templates, ...learned.templates.map((t) => ({ ...t, source: 'learned' as const }))],
    whiteLum: learned.whiteLum ?? base.whiteLum,
    blackLum: learned.blackLum ?? base.blackLum,
  };
}
