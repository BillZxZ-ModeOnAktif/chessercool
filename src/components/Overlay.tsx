import type { OverlaySettings } from '../../shared/types';

export interface ArrowSpec { from: string; to: string; color: string; opacity: number; width: number; dashed?: boolean; label?: string }
export interface SquareSpec { square: string; color: string; opacity: number }
/** Move-quality badge drawn on the top-right corner of a square (Chess.com style). */
export interface BadgeSpec { square: string; color: string; sym: string }

function center(sq: string, orientation: 'white' | 'black'): [number, number] {
  const f = sq.charCodeAt(0) - 97, r = Number(sq[1]);
  const x = orientation === 'white' ? f : 7 - f;
  const y = orientation === 'white' ? 8 - r : r - 1;
  return [x + 0.5, y + 0.5];
}

export function arrowPath(from: [number, number], to: [number, number], w: number): string {
  const dx = to[0] - from[0], dy = to[1] - from[1];
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len, px = -uy, py = ux;
  const headLen = Math.min(0.42, len * 0.6), headW = w * 2.3;
  const sx = from[0] + ux * 0.2, sy = from[1] + uy * 0.2;
  const ex = to[0] - ux * 0.1, ey = to[1] - uy * 0.1; // tip
  const bx = ex - ux * headLen, by = ey - uy * headLen; // base of the head
  const f = (n: number) => n.toFixed(4);
  return `M${f(sx + px * w / 2)},${f(sy + py * w / 2)} L${f(bx + px * w / 2)},${f(by + py * w / 2)} L${f(bx + px * headW / 2)},${f(by + py * headW / 2)} L${f(ex)},${f(ey)} L${f(bx - px * headW / 2)},${f(by - py * headW / 2)} L${f(bx - px * w / 2)},${f(by - py * w / 2)} L${f(sx - px * w / 2)},${f(sy - py * w / 2)} Z`;
}

/** Vector layer above the board: highlighted squares and move arrows. Purely visual (pointer-events: none). */
export function Overlay({ arrows, squares, orientation, badges = [] }: { arrows: ArrowSpec[]; squares: SquareSpec[]; orientation: 'white' | 'black'; badges?: BadgeSpec[] }) {
  return (
    <svg className="pointer-events-none absolute inset-0 z-[3]" viewBox="0 0 8 8" preserveAspectRatio="none" aria-hidden="true" data-testid="overlay">
      {squares.map((s) => {
        const [cx, cy] = center(s.square, orientation);
        return <rect key={s.square + s.color} x={cx - 0.5} y={cy - 0.5} width={1} height={1} fill={s.color} opacity={s.opacity} />;
      })}
      {arrows.map((a, i) => (
        <path
          key={`${a.from}${a.to}${i}`} d={arrowPath(center(a.from, orientation), center(a.to, orientation), a.width)}
          fill={a.dashed ? 'none' : a.color} stroke={a.dashed ? a.color : 'rgba(0,0,0,.25)'} strokeWidth={a.dashed ? 0.045 : 0.012}
          strokeDasharray={a.dashed ? '0.14 0.1' : undefined} opacity={a.opacity} strokeLinejoin="round"
        />
      ))}
      {badges.map((b) => {
        const [cx, cy] = center(b.square, orientation);
        return (
          <g key={`badge${b.square}`} data-testid="move-badge">
            <circle cx={cx + 0.34} cy={cy - 0.34} r={0.2} fill={b.color} stroke="rgba(0,0,0,.35)" strokeWidth={0.02} />
            <text x={cx + 0.34} y={cy - 0.34} textAnchor="middle" dominantBaseline="central" fontSize={b.sym.length > 1 ? 0.2 : 0.26} fontWeight={700} fill="#fff" fontFamily="system-ui, sans-serif">{b.sym}</text>
          </g>
        );
      })}
    </svg>
  );
}

export function lineWidth(o: OverlaySettings): number {
  return 0.05 + o.arrowThickness * 0.022;
}
