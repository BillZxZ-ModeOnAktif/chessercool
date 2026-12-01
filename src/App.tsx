import { useEffect, useMemo } from 'react';
import { currentFen, useAppState, useDispatch } from './lib/store';
import { useT } from './lib/i18n';
import { computeOverlay, currentLines } from './lib/overlay';
import { Board, CapturedRow, EvalBar } from './components/Board';
import { Sidebar } from './components/Sidebar';
import { EnginePanel } from './components/EnginePanel';
import { BottomPanel } from './components/BottomPanel';
import { SettingsView } from './components/SettingsView';
import { Toasts, UpdateBanner } from './components/Banners';
import { FenDialog } from './components/dialogs/FenDialog';
import { PgnDialog } from './components/dialogs/PgnDialog';
import { ShotDialog } from './components/dialogs/ShotDialog';
import { CapturePanel } from './components/dialogs/CapturePanel';
import { Icon } from './components/Icon';
import { TrainPanel } from './components/TrainPanel';
import { ReviewPanel } from './components/ReviewPanel';
import { trainStore, reviewStore, useStore } from './lib/trainStore';
import { mainline } from '../shared/chess/tree';
import { isTerminal } from './lib/controller';
import { newAnalysis } from './lib/actions';

export function App() {
  const s = useAppState();
  const t = useT();
  const theme = s.settings?.ui.theme ?? 'dark';
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => { document.documentElement.lang = s.settings?.ui.language ?? 'en'; }, [s.settings?.ui.language]);

  return (
    <div className="flex h-full min-h-0 bg-bg text-fg">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <UpdateBanner />
        {s.view === 'settings' ? <SettingsView /> : <AnalysisView />}
      </div>
      {s.dialog === 'fen' && <FenDialog />}
      {s.dialog === 'pgn' && <PgnDialog />}
      {s.dialog === 'shot' && <ShotDialog />}
      {s.dialog === 'capture' && <CapturePanel />}
      <Toasts />
      <span className="sr-only">{t('appName')}</span>
    </div>
  );
}

function AnalysisView() {
  const s = useAppState();
  const d = useDispatch();
  const t = useT();
  const fen = currentFen(s);
  const node = s.tree.nodes[s.nodeId];
  const o = s.settings!.overlay;
  const overlay = useMemo(() => computeOverlay(s), [s.settings, s.analysis, s.threat, s.selectedLine, s.nodeId, s.tree]); // eslint-disable-line react-hooks/exhaustive-deps
  const lines = currentLines(s);
  const tr = useStore(trainStore);
  const rv = useStore(reviewStore);
  const view = s.view;
  // The bar shows the live analysis, or (in Review) the evaluation of the reviewed position; never in Train.
  const reviewScore = useMemo(() => {
    if (view !== 'review' || !rv.evals.length) return null;
    const idx = s.nodeId === 0 ? 0 : mainline(s.tree).indexOf(s.nodeId) + 1;
    return idx > 0 || s.nodeId === 0 ? rv.evals[idx]?.lines[0]?.score ?? null : null;
  }, [view, rv.evals, s.nodeId, s.tree]);
  const topScore = view === 'train' ? null : view === 'review' ? reviewScore : lines[0]?.score ?? null;
  const turn = (fen.split(' ')[1] === 'b' ? 'b' : 'w') as 'w' | 'b';
  const lastMove = node.uci ? { from: node.uci.slice(0, 2), to: node.uci.slice(2, 4) } : null;
  const topSide: 'w' | 'b' = s.orientation === 'white' ? 'b' : 'w';
  const terminal = isTerminal(fen);

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_380px] grid-rows-[auto_minmax(0,1fr)] gap-4 p-4">
      <header className="col-span-2 flex items-center justify-between">
        <div className="min-w-0">
          <h1 className="truncate text-lg font-semibold" data-testid="title">{s.title || t('empty_title')}</h1>
          <p className="truncate text-xs text-mute">
            {s.title ? [s.headers.Event, s.headers.Date, s.gameResult !== '*' ? s.gameResult : null].filter(Boolean).join(' · ') || t('fair_play') : t('empty_body')}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {terminal && view === 'analysis' && <span className="chip !text-warn">{t('game_over')}: {t(terminal)}</span>}
          <button className="btn" onClick={() => void newAnalysis(d)} title={t('new_analysis_hint')} data-testid="reset"><Icon name="refresh" size={15} />{t('new_analysis')}</button>
          <button className="btn" onClick={() => d({ type: 'orientation', value: s.orientation === 'white' ? 'black' : 'white' })}><Icon name="flip" size={15} />{t('flip')}</button>
        </div>
      </header>

      <div className="grid min-h-0 grid-rows-[minmax(0,1fr)_220px] gap-4">
        <div className="min-h-0 [container-type:size]" data-testid="board-area">
          <div className="mx-auto flex items-stretch gap-3" style={{ width: 'min(calc(100cqw - 0.5rem), calc(100cqh - 3.2rem + 1.25rem + 0.75rem))' }}>
            <EvalBar score={topScore} turn={turn} orientation={s.orientation} label={t('evaluation')} />
            <div className="min-w-0 flex-1">
              <CapturedRow fen={fen} side={topSide} show={o.showCaptured} />
              <Board fen={fen} orientation={s.orientation} lastMove={lastMove} overlay={o} boardTheme={s.settings!.ui.boardTheme}
                arrows={view === 'analysis' && (o.showArrows || o.showThreats) ? overlay.arrows : []} squares={view === 'analysis' ? overlay.squares : []}
                interactive={view !== 'train' || (tr.playing && !terminal)} movableColor={view === 'train' ? tr.side : undefined}
                onMove={(from, to, promotion) => d({ type: 'playMove', from, to, promotion })} />
              <CapturedRow fen={fen} side={topSide === 'w' ? 'b' : 'w'} show={o.showCaptured} />
            </div>
          </div>
        </div>
        <BottomPanel />
      </div>
      {view === 'train' ? <TrainPanel /> : view === 'review' ? <ReviewPanel /> : <EnginePanel />}
    </div>
  );
}
