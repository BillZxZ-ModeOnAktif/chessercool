import { median } from './image';
import type { PieceType, ShapeTemplate, TemplateSet } from './classify';
import type { SquareRecognition } from './recognize';

/**
 * "Learn from this board": turn a recognition result plus the user's verified truth (image order, FEN letters or null)
 * into theme-specific templates and fill-luminance anchors. These are stored per user and merged with the built-in set,
 * which is how the app adapts to piece sets it has never seen (including Chess.com's own).
 */
export function learnFromTruth(squares: SquareRecognition[], truth: Array<string | null>): TemplateSet {
  const templates: ShapeTemplate[] = [];
  const whiteLums: number[] = [], blackLums: number[] = [];
  squares.forEach((s, i) => {
    const t = truth[i];
    if (!t || !s.features.isPiece) return;
    templates.push({ type: t.toLowerCase() as PieceType, shape: Float32Array.from(s.features.shape), norm: Float32Array.from(s.features.norm), aspect: s.features.aspect, source: 'learned' });
    (t === t.toUpperCase() ? whiteLums : blackLums).push(s.features.fillLum);
  });
  return {
    templates,
    whiteLum: whiteLums.length ? median(whiteLums) : undefined,
    blackLum: blackLums.length ? median(blackLums) : undefined,
  };
}

/** Add `incoming` learned data to `existing`, capping exemplars per type so the set stays small and fast. */
export function mergeLearned(existing: TemplateSet | null, incoming: TemplateSet, perTypeCap = 12): TemplateSet {
  const all = [...(existing?.templates ?? []), ...incoming.templates];
  const counts = new Map<PieceType, number>();
  const kept: ShapeTemplate[] = [];
  // Newest first so recent corrections win when trimming.
  for (const t of all.reverse()) {
    const c = counts.get(t.type) ?? 0;
    if (c >= perTypeCap) continue;
    counts.set(t.type, c + 1);
    kept.push(t);
  }
  return {
    templates: kept.reverse(),
    whiteLum: incoming.whiteLum ?? existing?.whiteLum,
    blackLum: incoming.blackLum ?? existing?.blackLum,
  };
}
