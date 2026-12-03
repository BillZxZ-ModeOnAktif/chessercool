import { useEffect, useMemo } from 'react';
import { gradePractice, MOVE_CLASSES, summarize, type MoveClass, type MoveReview } from '../../shared/review';
import { cancelReview, factText, fmtEval, gameForReview, restoreReview, runReview } from '../lib/reviewRun';
import { useT } from '../lib/i18n';
import { useAppState, useDispatch } from '../lib/store';
import { reviewStore, useStore } from '../lib/trainStore';
import { Icon, Logo } from './Icon';

/** Chess.com-like badge colours and symbols. */
export const CLASS_STYLE: Record<MoveClass, { color: string; sym: string }> = {
  brilliant: { color: '#1baca6', sym: '!!' }, great: { color: '#5c8bb0', sym: '!' }, best: { color: '#81b64c', sym: '★' },
  excellent: { color: '#96bc4b', sym: '👍' }, good: { color: '#a3b18a', sym: '✓' }, book: { color: '#a88865', sym: '📖' },
  inaccuracy: { color: '#f7c631', sym: '?!' }, mistake: { color: '#e58f2a', sym: '?' }, miss: { color: '#ff7769', sym: '✗' }, blunder: { color: '#ca3431', sym: '??' },
};
const CLASS_TONE_STYLE = (c: MoveClass) => ({ color: CLASS_STYLE[c].color });
export const CLASS_TONE: Record<MoveClass, string> = Object.fromEntries(MOVE_CLASSES.map((c) => [c, ''])) as Record<MoveClass, string>;

export function MoveBadge({ cls, size = 18 }: { cls: MoveClass; size?: number }) {
  const t = useT();
  const st = CLASS_STYLE[cls];
  return <span className="inline-grid shrink-0 place-items-center rounded-full font-bold leading-none text-white" data-testid={`badge-${cls}`} role="img"
    aria-label={t(`cls_${cls}` as never)} title={`${t(`cls_${cls}` as never)} — ${t(`cls_${cls}_tip` as never)}`}
    style={{ background: st.color, width: size, height: size, fontSize: size * 0.5 }}>{st.sym}</span>;
}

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
  // Re-opening a game that was reviewed before (even in an earlier session) shows the saved result.
  useEffect(() => { restoreReview(s.tree); }, [game.key]); // eslint-disable-line react-hooks/exhaustive-deps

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
      <div className="rise-in" data-testid="review-header">
        <div className="flex items-center gap-2.5"><Logo size={28} /><div className="leading-tight"><h2 className="font-semibold tracking-wide">{t('review_header')}</h2><div className="text-[10px] uppercase tracking-[.18em] text-accent">ChessVisionAI</div></div></div>
        <p className="mt-2 flex items-center gap-2 text-xs text-mute" data-testid="review-status">
          <span className={`inline-block h-2 w-2 rounded-full ${rv.running ? 'bg-warn animate-pulse-soft' : rv.live ? 'bg-accent animate-pulse-soft' : fresh ? 'bg-good' : 'bg-line'}`} />
          {rv.running ? t('review_status_running') : rv.live && fresh ? t('review_status_live') : fresh ? t('review_status_done') : t('review_status_idle')}
          {s.gameResult !== '*' && <span className="ml-auto mono text-fg">{t('result_label')}: {s.gameResult}</span>}
        </p>
        <p className="mt-1 text-xs text-faint">{t('review_intro')}</p>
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
          <div className="grid grid-cols-4 gap-2 text-center" data-testid="review-overview">
            {([
              ['stat_total', rv.reviews.length, ''],
              ['stat_brilliant', w.counts.brilliant + b.counts.brilliant, CLASS_STYLE.brilliant.color],
              ['stat_mistakes', w.counts.mistake + b.counts.mistake + w.counts.miss + b.counts.miss, CLASS_STYLE.mistake.color],
              ['stat_blunders', w.counts.blunder + b.counts.blunder, CLASS_STYLE.blunder.color],
            ] as const).map(([k, v, color], i) => (
              <div key={k} className="rise-in rounded-lg bg-panel2 px-1 py-2" style={{ animationDelay: `${i * 60}ms` }}>
                <div className="mono text-lg font-semibold" style={color ? { color } : undefined} data-testid={k}>{v}</div>
                <div className="text-[10px] uppercase tracking-wide text-faint">{t(k)}</div>
              </div>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2" data-testid="review-summary">
            {([['w', w, t('side_white')], ['b', b, t('side_black')]] as const).map(([k, sm, label], i) => (
              <div key={k} className="rise-in rounded-lg bg-panel2 p-3" style={{ animationDelay: `${240 + i * 80}ms` }}>
                <div className="text-[10px] uppercase tracking-wide text-faint">{label} · {t('review_accuracy')}</div>
                <div className="mono text-xl font-semibold" data-testid={`acc-${k}`}>{sm.accuracy === null ? 'n/a' : `${sm.accuracy.toFixed(1)}%`}</div>
                <div className="mt-1 h-1.5 overflow-hidden rounded bg-bg"><div className="grow-x h-full bg-accent" style={{ width: `${sm.accuracy ?? 0}%` }} /></div>
                <div className="mt-2 text-[10px] uppercase tracking-wide text-faint">{t('est_rating')}</div>
                <div className="mono text-base" data-testid={`rating-${k}`} title={t('est_note')}>
                  {sm.rating ? `~${sm.rating.elo}` : 'n/a'}
                  {sm.rating && <span className="ml-1 text-[10px] text-faint">({sm.rating.low}–{sm.rating.high}){!sm.rating.reliable && ` · ${t('est_uncertain')}`}</span>}
                </div>
                <div className="mt-2 grid grid-cols-1 gap-y-0.5 text-[11px]">
                  {MOVE_CLASSES.filter((c) => c !== 'book' || sm.counts.book > 0).map((c) => (
                    <span key={c} className="flex items-center gap-1.5" data-testid={`count-${k}-${c}`}><MoveBadge cls={c} size={14} /><span className="text-mute">{t(`cls_${c}` as never)}</span><span className="mono ml-auto">{sm.counts[c]}</span></span>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-faint">{t('est_note')}</p>
          <p className="text-[11px] text-faint">{t('review_note')}</p>
          {unevaluated && <p className="text-[11px] text-warn">{t('review_partial')}</p>}

          {cur && <MoveCard r={cur} />}

          <div>
            <div className="mb-1 text-[10px] uppercase tracking-wide text-faint">{t('review_moves')}</div>
            <ul className="max-h-64 space-y-0.5 overflow-auto" data-testid="review-list">
              {rv.reviews.map((r) => (
                <li key={r.nodeId}>
                  <button className={`flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs ${r.nodeId === s.nodeId ? 'bg-accent/15' : 'hover:bg-raise'}`} onClick={() => d({ type: 'goto', nodeId: r.nodeId })}>
                    <span className="mono w-10 text-faint">{r.moveNumber}{r.color === 'w' ? '.' : '…'}</span>
                    <span className="mono w-16">{r.san}</span>
                    {r.unevaluated ? <span className="inline-block h-4 w-4 rounded-full bg-line" /> : <MoveBadge cls={r.cls} size={16} />}
                    <span style={r.unevaluated ? undefined : CLASS_TONE_STYLE(r.cls)} className={r.unevaluated ? 'text-faint' : ''}>{r.unevaluated ? 'n/a' : t(`cls_${r.cls}` as never)}</span>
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
                  <MoveBadge cls={p.cls} size={14} />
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
    <div className="rise-in rounded-lg bg-panel2 p-3 text-xs" data-testid="move-card" key={r.nodeId}>
      <div className="flex items-center gap-2">
        <span className="mono font-semibold">{r.moveNumber}{r.color === 'w' ? '.' : '…'} {r.san}</span>
        {r.unevaluated ? <span className="text-faint">n/a</span> : <><MoveBadge cls={r.cls} /><span className="font-medium" style={CLASS_TONE_STYLE(r.cls)}>{t(`cls_${r.cls}` as never)}</span></>}
        {!r.unevaluated && <span className="mono ml-auto text-faint" title={t('review_accuracy')}>{r.accuracy.toFixed(0)}%</span>}
      </div>
      {!r.unevaluated && <p className="mt-1 text-faint">{t(`cls_${r.cls}_tip` as never)}</p>}
      {!r.unevaluated && <p className="mt-1 text-mute" data-testid="move-eval">{t('eval_before_after')}: {t('fact_eval', { before: fmtEval(r.evalBefore), after: fmtEval(r.evalAfter) })}</p>}
      {r.facts.map((f, i) => <p key={i} className="mt-1" data-testid="fact">{factText(f, t)}</p>)}
      {!r.unevaluated && r.bestSan && (
        <p className="mt-2" data-testid="move-best">
          <span className="text-mute">{t('best_move')}: </span><span className="mono font-semibold text-good">{r.bestSan}</span>
          {r.playedIsBest && <span className="ml-2 text-faint">{t('played_best')}</span>}
        </p>
      )}
      {!r.unevaluated && r.bestLine.length > 1 && (
        <p className="mt-1 text-mute" data-testid="move-line"><span>{t('best_line')}: </span><span className="mono text-fg">{r.bestLine.join(' ')}</span></p>
      )}
    </div>
  );
}
