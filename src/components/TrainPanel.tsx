import { useEffect, useRef } from 'react';
import { createTree, mainline } from '../../shared/chess/tree';
import { START_FEN } from '../../shared/chess/fen';
import { TRAINING_PRESETS, presetById, strengthFor, type PresetId } from '../../shared/training';
import { isTerminal } from '../lib/controller';
import { searchOnce, newTag } from '../lib/engineRun';
import { useT } from '../lib/i18n';
import { api } from '../lib/api';
import { currentFen, useAppState, useDispatch } from '../lib/store';
import { autoReview, liveStep } from '../lib/reviewRun';
import { summarize } from '../../shared/review';
import { reviewStore } from '../lib/trainStore';
import { trainStore, useStore } from '../lib/trainStore';
import { Icon } from './Icon';
import { Select } from './ui';

/** Right-hand panel of the "Train vs engine" screen: opponent level, colour, game controls and the engine's reply loop. */
const mainlineLength = (tree: Parameters<typeof mainline>[0]) => mainline(tree).length;

export function TrainPanel() {
  const t = useT();
  const d = useDispatch();
  const s = useAppState();
  const tr = useStore(trainStore);
  const sRef = useRef(s); sRef.current = s;
  const tried = useRef('');

  const fen = currentFen(s);
  const node = s.tree.nodes[s.nodeId];
  const terminal = isTerminal(fen);
  const turn = fen.split(' ')[1];
  const mine = tr.side === 'white' ? 'w' : 'b';
  const engineOk = s.engine.state === 'ready' || s.engine.state === 'searching';
  const isLeaf = node.children.length === 0;
  const preset = presetById(tr.preset);
  const engineToMove = tr.playing && !terminal && isLeaf && turn !== mine;

  // The engine's turn: one search at a time, with the chosen strength, dropped if the game was abandoned meanwhile.
  useEffect(() => {
    if (!engineToMove || tr.thinking || !engineOk) return;
    const key = `${tr.gameId}|${fen}`;
    if (tried.current === key) return; // a failed/cancelled attempt is retried only by the button
    tried.current = key;
    const gid = tr.gameId;
    const p = presetById(tr.preset);
    trainStore.set({ thinking: true, error: null });
    searchOnce({ fen, movetimeMs: p.movetimeMs, multiPv: 1, purpose: 'train', tag: newTag('train'), strength: strengthFor(p) })
      .then((r) => {
        const cur = trainStore.get();
        trainStore.set({ thinking: false, applied: r.strengthApplied ?? null, appliedMs: p.movetimeMs });
        if (cur.gameId !== gid || !cur.playing || r.cancelled || !r.bestMove) return;
        if (currentFen(sRef.current) !== fen) return;
        d({ type: 'playMove', from: r.bestMove.slice(0, 2), to: r.bestMove.slice(2, 4), promotion: r.bestMove[4] });
      })
      .catch((e: Error) => trainStore.set({ thinking: false, error: e.message }));
  }, [engineToMove, tr.thinking, tr.gameId, tr.preset, fen, engineOk, d]);

  // While it is the human's turn the engine is idle: use that time to evaluate the moves already played (one position at a time).
  // The engine's own reply search supersedes this search, so the game never waits for the analysis.
  const treeRef = useRef(s.tree); treeRef.current = s.tree;
  const plies = s.tree.nodes[s.nodeId].parent === null ? 0 : mainlineLength(s.tree);
  useEffect(() => {
    if (!tr.playing || terminal || tr.thinking || engineToMove || !engineOk || node.parent === null) return;
    let stop = false;
    void (async () => { while (!stop && (await liveStep(treeRef.current))) { /* next position */ } })();
    return () => { stop = true; };
  }, [tr.playing, terminal, tr.thinking, engineToMove, engineOk, node.parent, plies, fen]);

  // The game is over (checkmate, draw, resignation): rate it right away, no button needed, and show the review.
  const autoFor = useRef(-1);
  useEffect(() => {
    const over = terminal || tr.over === 'resigned';
    if (!over || autoFor.current === tr.gameId || tr.gameId === 0) return;
    if (s.tree.nodes[0].children.length === 0) return;
    autoFor.current = tr.gameId;
    void api.engine.stop().catch(() => undefined);
    trainStore.set({ playing: false, thinking: false });
    autoReview(treeRef.current);
    d({ type: 'view', view: 'review' });
  }, [terminal, tr.over, tr.gameId, d, s.tree]);

  const start = () => {
    const side = tr.color === 'random' ? (Math.random() < 0.5 ? 'white' : 'black') : tr.color;
    void api.engine.stop().catch(() => undefined);
    tried.current = '';
    d({ type: 'loadTree', tree: createTree(START_FEN), title: `${t('nav_train')}: ${t(`preset_${tr.preset}` as never)}` });
    d({ type: 'orientation', value: side });
    trainStore.set({ playing: true, side, thinking: false, over: null, error: null, applied: null, gameId: tr.gameId + 1 });
  };
  const resign = () => { void api.engine.stop().catch(() => undefined); trainStore.set({ playing: false, thinking: false, over: 'resigned' }); };
  const canTakeBack = tr.playing && !tr.thinking && isLeaf && turn === mine && !!node.parent && node.parent !== 0 && s.tree.nodes[node.parent].parent !== null;
  const takeBack = () => { const userNode = node.parent; if (userNode !== null) { tried.current = ''; d({ type: 'deleteNode', nodeId: userNode }); } };

  const applied = tr.applied;
  const appliedText = !applied ? null
    : applied.mode === 'elo' ? t('train_applied_elo', { value: applied.value ?? '', ms: tr.appliedMs })
    : applied.mode === 'skill' ? t('train_applied_skill', { value: applied.value ?? '', ms: tr.appliedMs })
    : applied.mode === 'full' ? t('train_applied_full', { ms: tr.appliedMs })
    : t('train_applied_unsupported');
  const status = !tr.playing && !terminal ? (tr.over === 'resigned' ? t('train_resigned') : t('train_not_started'))
    : terminal ? `${t('train_over')}: ${t(terminal)}${terminal === 'checkmate' ? ` (${turn === 'w' ? t('side_black') : t('side_white')})` : ''}`
    : tr.thinking ? t('train_thinking') : turn === mine ? t('train_your_turn') : '…';
  const canReview = s.tree.nodes[0].children.length > 0;

  return (
    <aside className="card flex min-h-0 flex-col overflow-auto p-4 text-sm" data-testid="train-panel">
      <h2 className="flex items-center gap-2 font-semibold"><Icon name="target" size={16} />{t('train_title')}</h2>
      <p className="mt-1 text-xs text-mute">{t('train_intro')}</p>
      <p className="mt-2 rounded-lg bg-warn/10 p-2 text-xs text-warn" data-testid="train-fair">{t('train_fair')}</p>

      <label className="mt-3 block"><span className="mb-1 block text-mute">{t('train_level')}</span>
        <Select value={tr.preset} onChange={(v: PresetId) => trainStore.set({ preset: v })}
          options={TRAINING_PRESETS.map((p) => [p.id, `${t(`preset_${p.id}` as never)}${p.elo ? ` · ~${p.elo}` : ''}`] as [PresetId, string])} />
      </label>
      <p className="mt-1 text-[11px] text-faint">{preset.elo ? t('train_elo_note') : ''}</p>
      <label className="mt-2 block"><span className="mb-1 block text-mute">{t('train_color')}</span>
        <Select value={tr.color} onChange={(v) => trainStore.set({ color: v })} options={[['white', t('color_white')], ['black', t('color_black')], ['random', t('color_random')]]} />
      </label>

      <div className="mt-3 flex flex-wrap gap-2">
        <button className="btn btn-primary" onClick={start} disabled={!engineOk} data-testid="train-start"><Icon name="play" size={13} />{t('train_start')}</button>
        <button className="btn" onClick={takeBack} disabled={!canTakeBack} data-testid="train-takeback"><Icon name="chevronLeft" size={14} />{t('train_takeback')}</button>
        <button className="btn" onClick={resign} disabled={!tr.playing || !!terminal} data-testid="train-resign">{t('train_resign')}</button>
      </div>

      <div className="mt-4 rounded-lg bg-panel2 p-3" data-testid="train-status">
        <div className="flex items-center gap-2 font-medium">{tr.thinking && <Icon name="refresh" size={13} className="spin" />}{status}</div>
        {appliedText && <p className="mt-1 text-[11px] text-mute" data-testid="train-applied">{appliedText}</p>}
        {applied?.note && <p className="mt-1 text-[11px] text-warn">{applied.note}</p>}
        {tr.error && (
          <p className="mt-1 text-[11px] text-bad">{tr.error} <button className="underline" onClick={() => { tried.current = ''; trainStore.set({ error: null }); }}>Retry</button></p>
        )}
      </div>

      <LiveStats />

      {(terminal || tr.over === 'resigned' || (tr.playing && canReview)) && canReview && (
        <button className="btn mt-3" onClick={() => { void api.engine.stop().catch(() => undefined); trainStore.set({ playing: false, thinking: false }); d({ type: 'view', view: 'review' }); }} data-testid="train-review">
          <Icon name="eye" size={14} />{t('train_review')}
        </button>
      )}
    </aside>
  );
}

/** Running accuracy and move counts of the game in progress, from the live analysis (hidden until the first moves are rated). */
function LiveStats() {
  const t = useT();
  const rv = useStore(reviewStore);
  if (!rv.live || !rv.reviews.length) return null;
  const rows = ([['w', t('side_white')], ['b', t('side_black')]] as const).map(([c, label]) => ({ c, label, sm: summarize(rv.reviews, c) }));
  const rated = rv.reviews.filter((r) => !r.unevaluated).length;
  return (
    <div className="mt-3 rounded-lg bg-panel2 p-3 text-xs" data-testid="live-stats">
      <div className="mb-1 flex items-center justify-between text-[10px] uppercase tracking-wide text-faint"><span>{t('live_title')}</span><span>{rated}/{rv.reviews.length}</span></div>
      {rows.map(({ c, label, sm }) => (
        <div key={c} className="flex items-center gap-2 py-0.5">
          <span className="w-14 text-mute">{label}</span>
          <span className="mono w-14" data-testid={`live-acc-${c}`}>{sm.accuracy === null ? 'n/a' : `${sm.accuracy.toFixed(0)}%`}</span>
          <span className="text-faint">{sm.counts.blunder} ?? · {sm.counts.mistake} ? · {sm.counts.brilliant + sm.counts.great} !</span>
        </div>
      ))}
    </div>
  );
}
