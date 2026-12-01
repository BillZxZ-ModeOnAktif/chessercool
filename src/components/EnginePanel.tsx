import { useMemo } from 'react';
import { tacticsFor, type TacticTag } from '../../shared/review';
import { hangingPieces, nullMoveFen, pvToSteps } from '../../shared/chess/position';
import { formatScore, scoreForWhite } from '../../shared/uci/parse';
import type { EngineLine, Score } from '../../shared/types';
import { api } from '../lib/api';
import { copyText } from '../lib/actions';
import { isTerminal } from '../lib/controller';
import { fmtNum, fmtTime } from '../lib/format';
import { useT, type TFn } from '../lib/i18n';
import { currentLines } from '../lib/overlay';
import { currentFen, useAppState, useDispatch } from '../lib/store';
import { Icon } from './Icon';

export function scoreText(score: Score | null | undefined, turn: 'w' | 'b', t: TFn): string {
  if (!score) return '–';
  const w = scoreForWhite(score, turn);
  return formatScore(w).replace(/^\+?(#)/, '$1').replace(/^#-?0$/, t('checkmate'));
}

function scoreTone(score: Score | null, turn: 'w' | 'b'): string {
  if (!score) return 'text-mute';
  const w = scoreForWhite(score, turn);
  const v = w.kind === 'mate' ? Math.sign(w.value || 0) * 1000 : w.value;
  return v > 25 ? 'text-fg' : v < -25 ? 'text-fg' : 'text-mute';
}

export function EnginePanel() {
  const s = useAppState();
  const d = useDispatch();
  const t = useT();
  const fen = currentFen(s);
  const turn = (fen.split(' ')[1] === 'b' ? 'b' : 'w') as 'w' | 'b';
  const lines = currentLines(s);
  const src = s.analysis.update ?? s.analysis.result;
  const terminal = isTerminal(fen);
  const eng = s.engine;
  const engineOk = eng.state === 'ready' || eng.state === 'searching';
  const running = s.analysis.running;
  const top: EngineLine | undefined = lines[0];
  const tac = useMemo(() => { try { return tacticsFor(fen, lines).filter((x) => x.k !== 'hanging'); } catch { return []; } }, [fen, lines]);
  const notes = useMemo(() => { try { return hangingPieces(fen); } catch { return []; } }, [fen]);

  const statusLabel =
    eng.state === 'ready' ? (running ? t('engine_searching') : t('engine_ready'))
      : eng.state === 'searching' ? t('engine_searching')
      : eng.state === 'starting' ? t('engine_starting')
      : eng.state === 'missing' ? t('engine_missing')
      : eng.state === 'error' ? t('engine_error') : t('engine_stopped');
  const dot = engineOk ? (running ? 'bg-warn animate-pulse-soft' : 'bg-good') : eng.state === 'starting' ? 'bg-warn animate-pulse-soft' : 'bg-bad';

  return (
    <aside className="card flex min-h-0 flex-col overflow-hidden" aria-label={t('engine')}>
      <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 font-semibold"><Icon name="cpu" size={16} /><span className="truncate" data-testid="engine-name">{eng.name ?? 'Stockfish'}</span></div>
          <div className="mt-0.5 flex items-center gap-2 text-xs text-mute">
            <span className={`inline-block h-2 w-2 rounded-full ${dot}`} /> <span data-testid="engine-status">{statusLabel}</span>
            {eng.kind && <span className="chip">{eng.kind === 'custom' ? 'UCI' : eng.kind === 'bundled-lite' ? 'lite' : 'full'}</span>}
            {eng.integrity === 'verified' && <span className="chip" title={t('integrity_verified')}><Icon name="shield" size={11} />SHA-256</span>}
            {eng.integrity === 'mismatch' && <span className="chip !text-bad" title={t('integrity_mismatch')}><Icon name="alert" size={11} />{t('integrity_mismatch')}</span>}
          </div>
        </div>
        <div className="flex items-center gap-1">
          {running
            ? <button className="btn" onClick={() => { api.engine.stop().catch(() => undefined); d({ type: 'paused', value: true }); d({ type: 'analysisStopped' }); }}><Icon name="stop" size={13} />{t('stop')}</button>
            : <button className="btn btn-primary" disabled={!engineOk || !!terminal} onClick={() => d({ type: 'refresh' })} data-testid="analyse"><Icon name="play" size={13} />{t('start')}</button>}
          <button className="btn btn-icon btn-ghost" disabled={!engineOk || !!terminal} onClick={() => d({ type: 'refresh' })} title={t('refresh')} aria-label={t('refresh')}><Icon name="refresh" /></button>
        </div>
      </header>

      {(eng.state === 'missing' || eng.state === 'error') && (
        <div className="m-3 rounded-lg border border-bad/40 bg-bad/10 p-3 text-sm">
          <div className="font-semibold text-bad">{eng.state === 'missing' ? t('engine_missing') : t('engine_error')}</div>
          <div className="mt-1 text-mute selectable">{eng.message}</div>
          <button className="btn mt-2" onClick={() => api.engine.restart().catch(() => undefined)}><Icon name="refresh" size={14} />{t('restart_engine')}</button>
        </div>
      )}

      <div className="border-b border-line px-4 py-4">
        {terminal ? (
          <div className="text-xl font-semibold" data-testid="terminal">{t(terminal)}</div>
        ) : (
          <div className="flex items-end justify-between">
            <div>
              <div className="text-xs uppercase tracking-wide text-faint">{t('evaluation')}</div>
              <div className={`mono text-4xl font-semibold leading-none ${scoreTone(top?.score ?? null, turn)}`} data-testid="eval">{top ? scoreText(top.score, turn, t) : '–'}</div>
            </div>
            <div className="text-right text-xs text-mute">
              <div>{t('depth')} <span className="mono text-fg" data-testid="depth">{src?.depth ?? '–'}</span></div>
              <div>{s.analysis.fromCache ? <span className="chip">cache</span> : running ? <span className="chip animate-pulse-soft">live</span> : null}</div>
            </div>
          </div>
        )}
        <div className="mt-4 grid grid-cols-3 gap-2 text-xs">
          <Stat label={t('nodes')} value={fmtNum(src?.nodes)} />
          <Stat label={t('nps')} value={fmtNum(src?.nps)} />
          <Stat label={t('time')} value={fmtTime(src?.timeMs)} />
        </div>
        {s.analysis.error && <div className="mt-3 rounded-md bg-bad/10 p-2 text-xs text-bad">{s.analysis.error}</div>}
        {!s.settings?.engine.autoAnalyze && !running && !s.analysis.result && !terminal && <div className="mt-3 text-xs text-mute">{t('analysis_idle')}</div>}
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        <div className="flex items-center justify-between px-4 pb-1 pt-3 text-xs uppercase tracking-wide text-faint">
          <span>{t('lines')}</span>
          {top && <button className="btn btn-ghost !px-2 !py-0.5 text-xs" onClick={() => copyText(d, fen, t('copied'))}><Icon name="copy" size={12} />{t('copy_fen')}</button>}
        </div>
        {lines.length === 0 && !terminal && <div className="px-4 py-3 text-sm text-mute">{eng.state === 'ready' ? t('no_analysis') : statusLabel}</div>}
        <ol className="px-2 pb-2" data-testid="lines">
          {lines.map((l) => <LineRow key={l.multipv} line={l} fen={fen} turn={turn} selected={s.selectedLine === l.multipv} />)}
        </ol>

        {(s.threat || notes.length > 0 || tac.length > 0) && (
          <div className="border-t border-line px-4 py-3 text-sm">
            <div className="mb-1 text-xs uppercase tracking-wide text-faint">{t('tactics')}</div>
            {s.threat && s.threat.fen === fen && (
              <div className="mb-1 flex items-center gap-2 text-mute"><span className="inline-block h-2 w-2 rounded-full" style={{ background: s.settings?.overlay.threatColor }} />
                {t('threats')}: <span className="mono text-fg">{(() => { const nf = nullMoveFen(fen); const st = nf ? pvToSteps(nf, s.threat!.pv, 1) : []; return st[0]?.san ?? s.threat!.move; })()}</span></div>
            )}
            {tac.length > 0 && <div className="mb-1 flex flex-wrap gap-1" data-testid="tactic-chips">{tac.map((x, i) => <span key={i} className="chip !text-fg">{tacticText(x, t)}</span>)}</div>}
            {notes.length > 0 && (
              <div className="text-mute">{t('hanging')}: {notes.map((n) => <span key={n.square} className="chip mr-1" title={n.reason}>{n.piece.toUpperCase()}{n.square}</span>)}</div>
            )}
          </div>
        )}
      </div>
      <footer className="border-t border-line px-4 py-2 text-[11px] leading-snug text-faint">{t('fair_play')}</footer>
    </aside>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return <div className="rounded-lg bg-panel2 px-2.5 py-1.5"><div className="text-[10px] uppercase tracking-wide text-faint">{label}</div><div className="mono text-sm">{value}</div></div>;
}

function LineRow({ line, fen, turn, selected }: { line: EngineLine; fen: string; turn: 'w' | 'b'; selected: boolean }) {
  const d = useDispatch();
  const t = useT();
  const steps = useMemo(() => pvToSteps(fen, line.pv, 14), [fen, line.pv]);
  const text = steps.map((st, i) => (st.color === 'w' ? `${st.moveNumber}. ` : i === 0 ? `${st.moveNumber}… ` : '') + st.san).join(' ');
  const sc = scoreForWhite(line.score, turn);
  const good = (sc.kind === 'mate' ? sc.value : sc.value) > 0;
  return (
    <li>
      <div
        role="button" tabIndex={0}
        onClick={() => d({ type: 'selectLine', multipv: selected ? null : line.multipv })}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); d({ type: 'selectLine', multipv: selected ? null : line.multipv }); } }}
        className={`group flex cursor-pointer items-start gap-2 rounded-lg px-2 py-2 text-left hover:bg-raise ${selected ? 'bg-raise ring-1 ring-accent/50' : ''}`}
        data-testid={`line-${line.multipv}`}
      >
        <span className={`mono mt-0.5 w-16 shrink-0 rounded-md px-1.5 py-0.5 text-center text-xs font-semibold ${good ? 'bg-[#f1f3f5] text-[#11161c]' : 'bg-[#2b2f36] text-[#f1f3f5]'}`}>{scoreText(line.score, turn, t)}</span>
        <span className="min-w-0 flex-1 text-[13px] leading-snug selectable"><span className="mono">{text || line.pv.join(' ')}</span></span>
        <button className="btn btn-ghost btn-icon opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100" title={t('add_line')} aria-label={t('add_line')}
          onClick={(e) => { e.stopPropagation(); d({ type: 'addLine', pv: line.pv.slice(0, 14) }); }}><Icon name="branch" size={14} /></button>
      </div>
    </li>
  );
}

function tacticText(x: TacticTag, t: TFn): string {
  switch (x.k) {
    case 'forcedMate': return t('tac_forcedMate', { n: x.n });
    case 'matedSoon': return t('tac_matedSoon', { n: x.n });
    case 'winsPiece': return t('tac_winsPiece', { piece: t(`piece_${x.piece}` as never), san: x.san });
    case 'givesCheck': return t('tac_givesCheck', { san: x.san });
    case 'promotes': return t('tac_promotes', { san: x.san });
    case 'onlyMove': return t('tac_onlyMove', { san: x.san });
    case 'hanging': return t('tac_hanging', { list: x.pieces.join(' ') });
  }
}
