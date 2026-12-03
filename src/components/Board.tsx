import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { Key } from 'chessground/types';
import { Chess } from 'chess.js';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { checkSquare, legalDests, materialInfo } from '../../shared/chess/position';
import { scoreToBar } from '../../shared/uci/parse';
import type { Score } from '../../shared/types';
import type { OverlaySettings } from '../../shared/types';
import { Overlay, type ArrowSpec, type BadgeSpec, type SquareSpec } from './Overlay';
import { useT } from '../lib/i18n';

export interface BoardProps {
  fen: string;
  orientation: 'white' | 'black';
  lastMove: { from: string; to: string } | null;
  overlay: OverlaySettings;
  boardTheme: string;
  arrows: ArrowSpec[];
  squares: SquareSpec[];
  badges?: BadgeSpec[];
  interactive: boolean;
  /** Let only this side move (training: you cannot move the engine's pieces). */
  movableColor?: 'white' | 'black';
  onMove: (from: string, to: string, promotion?: string) => void;
}

function placementOf(fen: string): string { return fen.split(' ')[0]; }

export const Board = memo(function Board(p: BoardProps) {
  const el = useRef<HTMLDivElement>(null);
  const cg = useRef<Api | null>(null);
  const [promo, setPromo] = useState<{ from: string; to: string; color: 'w' | 'b' } | null>(null);
  const onMoveRef = useRef(p.onMove);
  onMoveRef.current = p.onMove;
  const fenRef = useRef(p.fen);
  fenRef.current = p.fen;

  const turn = p.fen.split(' ')[1] === 'b' ? 'black' : 'white';
  const dests = useMemo(() => {
    try { return legalDests(p.fen) as unknown as Map<Key, Key[]>; } catch { return new Map<Key, Key[]>(); }
  }, [p.fen]);
  const canMove = p.interactive && (!p.movableColor || p.movableColor === turn);
  const check = useMemo(() => (p.overlay.showCheck ? checkSquare(p.fen) : null), [p.fen, p.overlay.showCheck]);

  useEffect(() => {
    if (!el.current) return;
    cg.current = Chessground(el.current, {
      fen: placementOf(p.fen), orientation: p.orientation, coordinates: true,
      animation: { enabled: true, duration: 180 },
      premovable: { enabled: false }, drawable: { enabled: false, visible: false },
      draggable: { enabled: true, showGhost: true }, selectable: { enabled: true },
      highlight: { lastMove: true, check: true },
      movable: { free: false, color: undefined, dests: new Map(), showDests: true, events: {
        after: (orig, dest) => {
          const chess = new Chess(fenRef.current);
          const piece = chess.get(orig as never);
          const isPromo = piece?.type === 'p' && (dest[1] === '8' || dest[1] === '1');
          if (isPromo) setPromo({ from: orig, to: dest, color: piece!.color });
          else onMoveRef.current(orig, dest);
        },
      } },
    });
    return () => { cg.current?.destroy(); cg.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    cg.current?.set({
      fen: placementOf(p.fen), orientation: p.orientation, turnColor: turn,
      lastMove: p.lastMove ? [p.lastMove.from as Key, p.lastMove.to as Key] : undefined,
      check: check ? turn : false,
      movable: { color: canMove ? turn : undefined, dests: canMove ? dests : new Map() },
    });
  }, [p.fen, p.orientation, p.lastMove, check, dests, canMove, turn]);

  return (
    <div className={`board-wrap theme-${p.boardTheme}`} data-testid="board">
      <div ref={el} className="cg-wrap" />
      <Overlay arrows={p.arrows} squares={p.squares} badges={p.badges} orientation={p.orientation} />
      {promo && (
        <PromotionPicker
          color={promo.color}
          onPick={(piece) => { onMoveRef.current(promo.from, promo.to, piece); setPromo(null); }}
          onCancel={() => { setPromo(null); cg.current?.set({ fen: placementOf(fenRef.current) }); }}
        />
      )}
    </div>
  );
});

function PromotionPicker({ color, onPick, onCancel }: { color: 'w' | 'b'; onPick: (p: string) => void; onCancel: () => void }) {
  const t = useT();
  const names = { q: 'queen', r: 'rook', b: 'bishop', n: 'knight' } as const;
  return (
    <div className="absolute inset-0 z-10 grid place-items-center bg-black/55 backdrop-blur-[2px]" onClick={onCancel} role="dialog" aria-label={t('promotion')}>
      <div className="card pop-in flex gap-2 p-3" onClick={(e) => e.stopPropagation()}>
        {(['q', 'r', 'b', 'n'] as const).map((k) => (
          <button key={k} className="btn btn-ghost h-16 w-16 !p-1" onClick={() => onPick(k)} title={names[k]} aria-label={names[k]}>
            <span className="cg-wrap block h-full w-full"><piece className={`${names[k]} ${color === 'w' ? 'white' : 'black'} piece-icon`} /></span>
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- side widgets

export function EvalBar({ score, turn, orientation, label }: { score: Score | null; turn: 'w' | 'b'; orientation: 'white' | 'black'; label: string }) {
  const white = score ? (turn === 'w' ? score : ({ kind: score.kind, value: -score.value } as Score)) : null;
  const fill = white ? scoreToBar(white) : 0.5;
  const whiteBottom = orientation === 'white';
  return (
    <div className="relative h-full w-5 overflow-hidden rounded-md bg-[#2b2f36] ring-1 ring-white/5" role="img" aria-label={label} data-testid="evalbar">
      <div className="absolute left-0 right-0 bg-[#f1f3f5] transition-[height] duration-300 ease-out" style={{ height: `${fill * 100}%`, [whiteBottom ? 'bottom' : 'top']: 0 }} />
      <div className="absolute left-0 right-0 top-1/2 h-px bg-[#6b7280]/70" />
    </div>
  );
}

export function CapturedRow({ fen, side, show }: { fen: string; side: 'w' | 'b'; show: boolean }) {
  if (!show) return <div className="h-6" />;
  const m = materialInfo(fen);
  const list = side === 'w' ? m.capturedByWhite : m.capturedByBlack; // pieces captured BY this side
  const color = side === 'w' ? 'black' : 'white';
  const names: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen' };
  const order = ['q', 'r', 'b', 'n', 'p'];
  const sorted = [...list].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const adv = side === 'w' ? m.balance : -m.balance;
  return (
    <div className="captured flex h-6 items-center gap-1 pl-1 text-xs text-mute" data-testid={`captured-${side}`}>
      <span className="cg-wrap flex items-center">
        {sorted.map((t, i) => <piece key={i} className={`${names[t]} ${color}`} />)}
      </span>
      {adv > 0 && <span className="mono ml-2 text-fg/80">+{adv}</span>}
    </div>
  );
}
