import { useState, type ReactElement } from 'react';
import { hangingPieces, materialInfo } from '../../shared/chess/position';
import { isMainline, mainline, type MoveTree } from '../../shared/chess/tree';
import { formatScore, scoreForWhite } from '../../shared/uci/parse';
import { copyText, exportPgnFile } from '../lib/actions';
import { startAlternatives } from '../lib/controller';
import { useT } from '../lib/i18n';
import { currentFen, useAppState, useDispatch } from '../lib/store';
import { gameForReview } from '../lib/reviewRun';
import { reviewStore, useStore } from '../lib/trainStore';
import { Icon } from './Icon';
import { CLASS_STYLE, MoveBadge } from './ReviewPanel';

type Tab = 'moves' | 'variations' | 'position';

export function BottomPanel() {
  const t = useT();
  const [tab, setTab] = useState<Tab>('moves');
  const s = useAppState();
  const d = useDispatch();
  const hasKids = s.tree.nodes[s.nodeId].children.length > 0;
  return (
    <section className="card flex min-h-0 flex-col overflow-hidden" aria-label={t('moves')}>
      <div className="flex items-center justify-between border-b border-line px-2">
        <div role="tablist" className="flex">
          {(['moves', 'variations', 'position'] as Tab[]).map((k) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
              className={`relative px-4 py-2.5 text-sm ${tab === k ? 'text-fg' : 'text-mute hover:text-fg'}`}>
              {t(`tab_${k}` as 'tab_moves')}
              {tab === k && <span className="absolute inset-x-3 bottom-0 h-0.5 rounded bg-accent" />}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1 pr-1">
          <NavButtons />
          <button className="btn btn-ghost btn-icon" title={t('export_pgn')} aria-label={t('export_pgn')} onClick={() => exportPgnFile(d, s)}><Icon name="download" /></button>
          <button className="btn btn-ghost btn-icon" title={t('copy_fen')} aria-label={t('copy_fen')} onClick={() => copyText(d, currentFen(s), t('copied'))}><Icon name="copy" /></button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-3">
        {tab === 'moves' && <MoveList />}
        {tab === 'variations' && <Variations hasKids={hasKids} />}
        {tab === 'position' && <PositionInfo />}
      </div>
    </section>
  );
}

function NavButtons() {
  const s = useAppState();
  const d = useDispatch();
  const t = useT();
  const node = s.tree.nodes[s.nodeId];
  const ml = mainline(s.tree);
  const last = (() => { let n = s.nodeId; while (s.tree.nodes[n].children.length) n = s.tree.nodes[n].children[0]; return n; })();
  void ml;
  const b = (icon: 'chevronsLeft' | 'chevronLeft' | 'chevronRight' | 'chevronsRight', dis: boolean, go: number, label: string) => (
    <button className="btn btn-ghost btn-icon" disabled={dis} aria-label={label} title={label} onClick={() => d({ type: 'goto', nodeId: go })}><Icon name={icon} /></button>
  );
  return (
    <div className="mr-1 flex" data-testid="nav">
      {b('chevronsLeft', s.nodeId === 0, 0, 'Start (Home)')}
      {b('chevronLeft', node.parent === null, node.parent ?? 0, 'Back (←)')}
      {b('chevronRight', node.children.length === 0, node.children[0] ?? 0, 'Forward (→)')}
      {b('chevronsRight', last === s.nodeId, last, 'End')}
      <button className="btn btn-ghost btn-icon" aria-label={t('flip')} title={`${t('flip')} (F)`} onClick={() => d({ type: 'orientation', value: s.orientation === 'white' ? 'black' : 'white' })}><Icon name="flip" /></button>
    </div>
  );
}

/** Mainline as numbered move pairs; side variations as indented lines under the move where they branch. */
function MoveList() {
  const s = useAppState();
  const d = useDispatch();
  const t = useT();
  const tree = s.tree;
  const rv = useStore(reviewStore);
  const fresh = rv.key === gameForReview(tree).key;
  const ml = mainline(tree);
  if (ml.length === 0) return <div className="p-4 text-sm text-mute">{t('start_position')}</div>;
  const startTurn = tree.nodes[0].fen.split(' ')[1] === 'b' ? 'b' : 'w';
  const startNum = Number(tree.nodes[0].fen.split(' ')[5]) || 1;

  const cell = (id: number, label: string) => (
    <button key={id} onClick={() => d({ type: 'goto', nodeId: id })} data-testid={`mv-${id}`}
      className={`mono rounded px-1.5 py-0.5 text-left text-[13px] hover:bg-raise ${s.nodeId === id ? 'bg-accent/25 text-fg ring-1 ring-accent/50' : ''}`}>{label}{(() => { const r = fresh ? rv.reviews.find((x) => x.nodeId === id) : undefined; return r && !r.unevaluated ? <span className="ml-1 inline-block align-middle" title={CLASS_STYLE[r.cls].sym}><MoveBadge cls={r.cls} size={14} /></span> : null; })()}</button>
  );

  const rows: ReactElement[] = [];
  let ply = startTurn === 'b' ? 1 : 0;
  let pair: { num: number; w?: number; b?: number } | null = null;
  const flush = () => { if (pair) { const p = pair; rows.push(
    <div key={`r${p.num}`} className="grid grid-cols-[2.5rem_1fr_1fr] items-center">
      <span className="mono text-xs text-faint">{p.num}.</span>
      {p.w !== undefined ? cell(p.w, tree.nodes[p.w].san) : <span className="mono px-1.5 text-faint">…</span>}
      {p.b !== undefined ? cell(p.b, tree.nodes[p.b].san) : <span />}
    </div>); pair = null; } };
  ml.forEach((id) => {
    const num = startNum + Math.floor(ply / 2);
    const white = ply % 2 === 0;
    if (white || !pair) { flush(); pair = { num }; }
    if (white) pair!.w = id; else pair!.b = id;
    ply++;
  });
  flush();
  return <div className="selectable" data-testid="movelist">{rows}</div>;
}

function Variations({ hasKids }: { hasKids: boolean }) {
  const s = useAppState();
  const d = useDispatch();
  const t = useT();
  const node = s.tree.nodes[s.nodeId];
  const alt = s.alt.parent === s.nodeId ? s.alt : null;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn" disabled={!hasKids || s.engine.state !== 'ready' || s.alt.running} onClick={() => startAlternatives()}><Icon name="layers" size={14} />{t('evaluate_alternatives')}</button>
        {s.alt.running && <span className="text-xs text-mute animate-pulse-soft">{t('analysing_alt')}</span>}
      </div>
      {node.children.length === 0 && <p className="text-sm text-mute">Play a move on the board or add an engine line with the branch button to start exploring variations.</p>}
      <ul className="space-y-1" data-testid="variations">
        {node.children.map((c, i) => {
          const ch = s.tree.nodes[c];
          const a = alt?.items.find((x) => x.nodeId === c);
          const turnAfter = ch.fen.split(' ')[1] as 'w' | 'b';
          return (
            <li key={c} className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-raise">
              <button className="mono flex-1 text-left" onClick={() => d({ type: 'goto', nodeId: c })}>
                {i === 0 ? <span className="mr-2 text-xs text-faint">main</span> : <span className="mr-2 text-xs text-faint">var {i}</span>}{ch.san}
              </button>
              {a && (a.pending ? <span className="text-xs text-faint">…</span> : a.score ? (
                <span className="mono text-xs">{formatScore(scoreForWhite(a.score, turnAfter))}<span className="ml-1 text-faint">d{a.depth}</span></span>
              ) : null)}
              {i > 0 && <button className="btn btn-ghost !px-2 !py-0.5 text-xs" onClick={() => d({ type: 'promoteNode', nodeId: c })}>{t('promote')}</button>}
              <button className="btn btn-ghost btn-icon" aria-label={t('delete')} title={t('delete')} onClick={() => d({ type: 'deleteNode', nodeId: c })}><Icon name="trash" size={14} /></button>
            </li>
          );
        })}
      </ul>
      {!isMainline(s.tree, s.nodeId) && <p className="text-xs text-faint">You are inside a side variation.</p>}
    </div>
  );
}

function PositionInfo() {
  const s = useAppState();
  const t = useT();
  const fen = currentFen(s);
  const m = materialInfo(fen);
  let hang: ReturnType<typeof hangingPieces> = [];
  try { hang = hangingPieces(fen); } catch { /* invalid */ }
  const parts = fen.split(' ');
  return (
    <dl className="grid grid-cols-[9rem_1fr] gap-y-2 text-sm selectable">
      <dt className="text-mute">FEN</dt><dd className="mono break-all" data-testid="fen">{fen}</dd>
      <dt className="text-mute">{t('side_to_move')}</dt><dd>{parts[1] === 'w' ? t('white') : t('black')}</dd>
      <dt className="text-mute">{t('castling')}</dt><dd className="mono">{parts[2]}</dd>
      <dt className="text-mute">{t('material')}</dt><dd className="mono">{t('white')} {m.whitePoints} · {t('black')} {m.blackPoints}{m.balance !== 0 && <span className="ml-2 text-faint">({m.balance > 0 ? '+' : ''}{m.balance})</span>}</dd>
      <dt className="text-mute">{t('hanging')}</dt><dd>{hang.length ? hang.map((h) => <span key={h.square} className="chip mr-1">{h.piece.toUpperCase()}{h.square} · {h.reason}</span>) : '—'}</dd>
    </dl>
  );
}

export type { MoveTree };
