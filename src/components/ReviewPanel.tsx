import { useEffect, useMemo } from 'react';
import { gradePractice, summarize, type MoveClass, type MoveReview } from '../../shared/review';
import { cancelReview, factText, fmtEval, gameForReview, runReview } from '../lib/reviewRun';
import { useT } from '../lib/i18n';
import { useAppState, useDispatch } from '../lib/store';
import { reviewStore, useStore } from '../lib/trainStore';
import { Icon } from './Icon';

export const CLASS_TONE: Record<MoveClass, string> = {
  best: 'text-good', good: 'text-mute', inaccuracy: 'text-warn', mistake: 'text-warn', blunder: 'text-bad',
};
const CLASS_DOT: Record<MoveClass, string> = { best: 'bg-good', good: 'bg-faint', inaccuracy: 'bg-warn', mistake: 'bg-warn', blunder: 'bg-bad' };

/** Right-hand panel of the "Game review" screen. */
export function ReviewPanel() {
  const t = useT();
  const d = useDispatch();
  const s = useAppState();
  const rv = useStore(reviewStore);
  const game = useMemo(() => gameForReview(s.tree), [s.tree]);
  const fresh = rv.key === game.key && rv.reviews.length > 0;
  const engineOk = s.engine.state === 'ready' || s.engine.state === 'searching';
  useEffect(() => () => { if (reviewStore.get().running) cancelReview(); }, []);

  const w = fresh ? summarize(rv.reviews, 'w') : null;
  const b = fresh ? summarize(rv.reviews, 'b') : null;
  const cur = fresh ? rv.reviews.find((r) => r.nodeId === s.nodeId) : undefined;
  const unevaluated = fresh && rv.reviews.some((r) => r.unevaluated);

  // Practice: when the user answers from the position before the mistake, grade the move against the stored best line.
  const drill = rv.drill;
  useEffect(() => {
    if (!drill || drill.answer) return;
    const n = s.tree.nodes[s.nodeId];
    if (!n || n.parent !== drill.parent || n.id === drill.mistakeNode) return;
    const pos = rv.practice.find((p) => p.id === drill.positionId);
    if (!pos) return;
    reviewStore.set({ drill: { ...drill, answer: { uci: n.uci, grade: gradePractice(pos, n.uci) } } });
  }, [s.nodeId, s.tree, drill, rv.practice]);

  const startDrill = (positionId: string) => {
    const mistake = s.tree.nodes[Number(positionId)];
    if (!mistake || mistake.parent === null) return;
    d({ type: 'goto', nodeId: mistake.parent });
    reviewStore.set({ drill: { positionId, parent: mistake.parent, mistakeNode: mistake.id, answer: null } });
  };
  const drillPos = drill ? rv.practice.find((p) => p.id === drill.positionId) : undefined;

  return (
    <aside className="card flex min-h-0 flex-col gap-3 overflow-auto p-4 text-sm" data-testid="review-panel">
      <div>
        <h2 className="flex items-center gap-2 font-semibold"><Icon name="layers" size={16} />{t('review_title')}</h2>
        <p className="mt-1 text-xs text-mute">{t('review_intro')}</p>
      </div>

      {game.moves.length === 0 ? <p className="rounded-lg bg-panel2 p-3 text-mute" data-testid="review-empty">{t('review_no_game')}</p> : (
        <>
          <div className="flex items-end gap-2">
            <label className="min-w-0 flex-1"><span className="mb-1 block text-mute">{t('review_depth')}: <span className="mono text-fg">{rv.depth}</span></span>
              <input type="range" className="w-full" min={8} max={20} value={rv.depth} disabled={rv.running} onChange={(e) => reviewStore.set({ depth: Number(e.target.value) })} /></label>
            {!rv.running
              ? <button className="btn btn-primary" disabled={!engineOk} onClick={() => void runReview(s.tree, rv.depth)} data-testid="review-start"><Icon name="play" size={13} />{t('review_start')}</button>
              : <button className="btn" onClick={cancelReview} data-testid="review-stop"><Icon name="stop" size={13} />{t('review_stop')}</button>}
          </div>
          {rv.running && (
            <div data-testid="review-progress">
              <div className="h-1.5 overflow-hidden rounded bg-panel2"><div className="h-full bg-accent transition-all" style={{ width: `${(rv.done / Math.max(1, rv.total)) * 100}%` }} /></div>
              <p className="mt-1 text-[11px] text-mute">{t('review_progress', { n: Math.min(rv.done + 1, rv.total), total: rv.total })}</p>
            </div>
          )}
          {rv.error && <p className="text-xs text-bad">{t('review_error')}: {rv.error}</p>}
        </>
      )}

      {fresh && w && b && (
        <>
          <div className="grid grid-cols-2 gap-2" data-testid="review-summary">
            {([['w', w, t('side_white')], ['b', b, t('side_black')]] as const).map(([k, sm, label]) => (
              <div key={k} className="rounded-lg bg-panel2 p-3">
                <div className="text-[10px] uppercase tracking-wide text-faint">{label} · {t('review_accuracy')}</div>
                <div className="mono text-xl font-semibold" data-testid={`acc-${k}`}>{sm.accuracy === null ? 'n/a' : `${sm.accuracy.toFixed(1)}%`}</div>
                <div className="mt-1 flex flex-wrap gap-x-2 text-[11px]">
                  {(['best', 'good', 'inaccuracy', 'mistake', 'blunder'] as const).map((c) => (
                    <span key={c} className={CLASS_TONE[c]}>{sm.counts[c]} {t(`cls_${c}` as never)}</span>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-faint">{t('review_note')}</p>
          {unevaluated && <p className="text-[11px] text-warn">{t('review_partial')}</p>}

          {cur && <MoveCard r={cur} />}

          <div>
            <div className="mb-1 text-[10px] uppercase tracking-wide text-faint">{t('review_moves')}</div>
            <ul className="max-h-48 space-y-0.5 overflow-auto" data-testid="review-list">
              {rv.reviews.map((r) => (
                <li key={r.nodeId}>
                  <button className={`flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs ${r.nodeId === s.nodeId ? 'bg-accent/15' : 'hover:bg-raise'}`} onClick={() => d({ type: 'goto', nodeId: r.nodeId })}>
                    <span className="mono w-10 text-faint">{r.moveNumber}{r.color === 'w' ? '.' : '…'}</span>
                    <span className="mono w-16">{r.san}</span>
                    <span className={`inline-block h-2 w-2 rounded-full ${r.unevaluated ? 'bg-line' : CLASS_DOT[r.cls]}`} />
                    <span className={r.unevaluated ? 'text-faint' : CLASS_TONE[r.cls]}>{r.unevaluated ? 'n/a' : t(`cls_${r.cls}` as never)}</span>
                    <span className="mono ml-auto text-faint">{fmtEval(r.evalAfter)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div data-testid="practice">
            <div className="mb-1 text-[10px] uppercase tracking-wide text-faint">{t('practice_title')}</div>
            {rv.practice.length === 0 && <p className="text-xs text-mute">{t('practice_empty')}</p>}
            <ul className="space-y-1">
              {rv.practice.slice(0, 8).map((p) => (
                <li key={p.id} className="flex items-center gap-2 text-xs">
                  <span className={`inline-block h-2 w-2 rounded-full ${CLASS_DOT[p.cls]}`} />
                  <span className="mono">{p.moveNumber}{p.color === 'w' ? '.' : '…'} {p.playedSan}</span>
                  <span className="text-faint">{t(`cls_${p.cls}` as never)}</span>
                  <button className="btn btn-ghost ml-auto !py-0.5 text-xs" onClick={() => startDrill(p.id)} data-testid="practice-try">{t('practice_try')}</button>
                </li>
              ))}
            </ul>
            {drill && drillPos && (
              <div className="mt-2 rounded-lg bg-panel2 p-3 text-xs" data-testid="drill">
                <p className="text-mute">{t('practice_played', { san: drillPos.playedSan, n: drillPos.moveNumber })}</p>
                {!drill.answer && <p className="mt-1 font-medium">{t('practice_prompt', { side: drillPos.color === 'w' ? t('side_white') : t('side_black') })}</p>}
                {drill.answer && (
                  <p className={`mt-1 font-medium ${drill.answer.grade === 'wrong' ? 'text-bad' : 'text-good'}`} data-testid="drill-result">
                    {drill.answer.grade === 'best' ? t('practice_best') : drill.answer.grade === 'good' ? t('practice_good') : t('practice_wrong', { best: drillPos.bestSan })}
                  </p>
                )}
                <div className="mt-2 flex gap-2">
                  {drill.answer && drill.answer.grade === 'wrong' && <button className="btn btn-ghost !py-0.5 text-xs" onClick={() => startDrill(drill.positionId)}>{t('practice_try')}</button>}
                  <button className="btn btn-ghost !py-0.5 text-xs" onClick={() => { reviewStore.set({ drill: null }); d({ type: 'goto', nodeId: drill.mistakeNode }); }}>{t('practice_exit')}</button>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </aside>
  );
}

function MoveCard({ r }: { r: MoveReview }) {
  const t = useT();
  return (
    <div className="rounded-lg bg-panel2 p-3 text-xs" data-testid="move-card">
      <div className="flex items-center gap-2">
        <span className="mono font-semibold">{r.moveNumber}{r.color === 'w' ? '.' : '…'} {r.san}</span>
        {r.unevaluated ? <span className="text-faint">n/a</span> : <span className={`font-medium ${CLASS_TONE[r.cls]}`}>{t(`cls_${r.cls}` as never)}</span>}
        {!r.unevaluated && <span className="mono ml-auto text-faint">{r.accuracy.toFixed(0)}%</span>}
      </div>
      {!r.unevaluated && <p className="mt-1 text-mute">{t('fact_eval', { before: fmtEval(r.evalBefore), after: fmtEval(r.evalAfter) })}</p>}
      {r.facts.map((f, i) => <p key={i} className="mt-1" data-testid="fact">{factText(f, t)}</p>)}
    </div>
  );
}
