import type { ArrowSpec, SquareSpec } from '../components/Overlay';
import { lineWidth } from '../components/Overlay';
import type { EngineLine } from '../../shared/types';
import { currentFen, type AppState } from './store';

export function currentLines(s: AppState): EngineLine[] {
  const a = s.analysis;
  const src = a.update ?? a.result;
  if (!src || src.request.fen !== currentFen(s)) return [];
  return src.lines;
}

const sqOf = (uci: string) => ({ from: uci.slice(0, 2), to: uci.slice(2, 4) });

/** Arrows and square highlights derived from the current engine lines. Settings drive count, colours, thickness, opacity. */
export function computeOverlay(s: AppState): { arrows: ArrowSpec[]; squares: SquareSpec[] } {
  const o = s.settings?.overlay;
  if (!o) return { arrows: [], squares: [] };
  const lines = currentLines(s);
  const arrows: ArrowSpec[] = [];
  const squares: SquareSpec[] = [];
  const w = lineWidth(o);

  if (o.showArrows && lines.length) {
    const chosen = s.selectedLine ? lines.filter((l) => l.multipv === s.selectedLine) : lines.slice(0, o.arrowCount);
    chosen.forEach((l, i) => {
      const mv = l.pv[0];
      if (!mv || mv.length < 4) return;
      const { from, to } = sqOf(mv);
      const best = l.multipv === 1;
      arrows.push({ from, to, color: best ? o.bestColor : o.altColor, opacity: best ? 0.9 : Math.max(0.35, 0.75 - i * 0.12), width: best ? w : w * 0.8 });
    });
  }
  if (o.showThreats && s.threat && s.threat.fen === currentFen(s) && s.threat.move.length >= 4) {
    const { from, to } = sqOf(s.threat.move);
    arrows.push({ from, to, color: o.threatColor, opacity: 0.8, width: w * 0.8, dashed: true });
    if (o.showHighlights) squares.push({ square: to, color: o.threatColor, opacity: o.highlightOpacity * 0.7 });
  }
  if (o.showHighlights && lines.length) {
    const top = s.selectedLine ? lines.find((l) => l.multipv === s.selectedLine) : lines[0];
    const mv = top?.pv[0];
    if (mv && mv.length >= 4) {
      const { from, to } = sqOf(mv);
      squares.push({ square: from, color: o.bestColor, opacity: o.highlightOpacity * 0.8 }, { square: to, color: o.bestColor, opacity: o.highlightOpacity });
    }
  }
  return { arrows, squares };
}
