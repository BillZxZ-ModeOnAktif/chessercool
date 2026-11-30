import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon';
import { useT } from '../lib/i18n';

export function Modal({ title, onClose, children, wide = false, footer }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; footer?: ReactNode }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    ref.current?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/60 p-6 backdrop-blur-sm" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={`card pop-in flex max-h-[92vh] flex-col outline-none ${wide ? 'w-[min(1080px,96vw)]' : 'w-[min(640px,94vw)]'}`}>
        <div className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 className="text-[15px] font-semibold">{title}</h2>
          <button className="btn btn-ghost btn-icon" onClick={onClose} aria-label={t('close')}><Icon name="x" /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-5">{children}</div>
        {footer && <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

export function Toggle({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 py-1.5">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5" />
      <span><span className="block">{label}</span>{hint && <span className="block text-xs text-mute">{hint}</span>}</span>
    </label>
  );
}

export function Slider({ label, value, min, max, step = 1, onChange, format }: { label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; format?: (v: number) => string }) {
  // Shows the value live while dragging but commits once on release, so a drag does not restart the engine on every tick.
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const commit = () => { if (v !== value) onChange(v); };
  return (
    <label className="block py-1.5">
      <span className="mb-1 flex justify-between text-mute"><span>{label}</span><span className="mono text-fg">{format ? format(v) : v}</span></span>
      <input type="range" className="w-full" min={min} max={max} step={step} value={v} onChange={(e) => setV(Number(e.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit} />
    </label>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block py-1.5"><span className="mb-1 block text-mute">{label}</span>{children}</label>;
}

export function Select<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: Array<[T, string]> }) {
  return (
    <select className="input" value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
}

export function Section({ title, children, icon }: { title: string; children: ReactNode; icon?: Parameters<typeof Icon>[0]['name'] }) {
  return (
    <section className="card p-5">
      <h3 className="mb-3 flex items-center gap-2 text-[13px] font-semibold uppercase tracking-wide text-mute">{icon && <Icon name={icon} size={15} />}{title}</h3>
      {children}
    </section>
  );
}

const PIECE_NAME: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

/** A chess piece drawn with the same artwork as the board (chessground's cburnett set). */
export function PieceIcon({ piece }: { piece: string }) {
  const color = piece === piece.toUpperCase() ? 'white' : 'black';
  return <span className="cg-wrap block h-full w-full"><piece className={`${PIECE_NAME[piece.toLowerCase()]} ${color} piece-icon`} /></span>;
}
