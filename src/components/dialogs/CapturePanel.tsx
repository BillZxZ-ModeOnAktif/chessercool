import { useCallback, useEffect, useRef, useState } from 'react';
import { PositionSynchronizer } from '../../../shared/chess/sync';
import type { CaptureSource } from '../../../shared/types';
import { interpretRecognition, type Interpretation } from '../../../shared/vision/interpret';
import type { Rect } from '../../../shared/vision/image';
import type { RecognitionResult } from '../../../shared/vision/recognize';
import { api } from '../../lib/api';
import { loadFen, newAnalysis, toast } from '../../lib/actions';
import { decodeImage } from '../../lib/imageDecode';
import { useT } from '../../lib/i18n';
import { setPendingImage } from '../../lib/pending';
import { vision } from '../../lib/visionClient';
import { currentFen, useAppState, useDispatch } from '../../lib/store';
import { Icon } from '../Icon';
import { Select } from '../ui';

/** Anything that makes the reading unsafe to feed to the engine without a human look. (An assumed side to move is shown, not blocking.) */
function blockingReasons(i: Interpretation, rec: RecognitionResult, userOrientation: boolean): string[] {
  const out: string[] = [];
  if (i.issues.length) out.push(i.issues[0].message);
  if (rec.unfamiliarStyle) out.push('unfamiliar piece artwork');
  if (i.uncertain.length) out.push(`${i.uncertain.length} uncertain square(s)`);
  if (!userOrientation && i.orientationConfidence < 0.3) out.push('ambiguous orientation');
  return out;
}

export function CapturePanel() {
  const t = useT();
  const d = useDispatch();
  const state = useAppState();
  const stateRef = useRef(state);
  stateRef.current = state;

  const [sources, setSources] = useState<CaptureSource[]>([]);
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [attested, setAttested] = useState(false);
  const [auto, setAuto] = useState(false);
  const [orient, setOrient] = useState<'auto' | 'white' | 'black'>('auto');
  const [status, setStatus] = useState<{ kind: 'idle' | 'ok' | 'warn' | 'bad'; text: string }>({ kind: 'idle', text: '' });
  const [busy, setBusy] = useState(false);
  const lastBytes = useRef<Uint8Array | null>(null);
  const lastRect = useRef<Rect | null>(null);
  const sync = useRef(new PositionSynchronizer());
  const inFlight = useRef(false);
  const close = () => d({ type: 'dialog', dialog: null });

  const refreshList = useCallback(async () => {
    try { setSources(await api.capture.listSources()); } catch (e) { setStatus({ kind: 'bad', text: (e as Error).message }); }
  }, []);
  useEffect(() => {
    void refreshList();
    const h = setInterval(() => void refreshList(), 3000); // pick up a browser tab that is opened or retitled while this panel is open
    return () => clearInterval(h);
  }, [refreshList]);
  useEffect(() => {
    const onReset = () => { sync.current.reset(); lastRect.current = null; lastBytes.current = null; setAuto(false); setStatus({ kind: 'idle', text: '' }); };
    window.addEventListener('cva:reset', onReset);
    return () => window.removeEventListener('cva:reset', onReset);
  }, []);

  const capture = useCallback(async () => {
    if (!sourceId || inFlight.current) return;
    inFlight.current = true; setBusy(true);
    try {
      const shot = await api.capture.grab({ sourceId, attested });
      lastBytes.current = shot.bytes;
      const img = await decodeImage(shot.bytes);
      let rec = await vision.recognize(img, lastRect.current ?? undefined);
      if ((rec.error || rec.squares.length !== 64) && lastRect.current) { lastRect.current = null; rec = await vision.recognize(img); }
      if (rec.error || rec.squares.length !== 64 || !rec.rect) { setStatus({ kind: 'warn', text: rec.error ?? t('capture_status_uncertain') }); return; }
      lastRect.current = rec.rect;
      const prevFen = sync.current.fen;
      const turnHint = prevFen ? (prevFen.split(' ')[1] as 'w' | 'b') : 'auto';
      const interp = interpretRecognition(rec, { orientation: orient, turn: turnHint === 'auto' ? 'auto' : undefined });
      const block = blockingReasons(interp, rec, orient !== 'auto');
      if (block.length) { setStatus({ kind: 'warn', text: `${t('capture_status_uncertain')} (${block.join(', ')})` }); return; }

      const decision = sync.current.ingest(interp.placement, { turn: interp.turn, castling: interp.castling });
      const cur = stateRef.current;
      if (decision.kind === 'unchanged') { setStatus({ kind: 'ok', text: t('capture_status_unchanged') }); return; }
      if (decision.kind === 'move') {
        const inSync = prevFen && currentFen(cur).split(' ')[0] === prevFen.split(' ')[0];
        if (inSync) {
          for (const m of decision.moves) d({ type: 'playMove', from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), promotion: m.uci[4] });
        } else {
          await loadFen(d, decision.fen, 'capture', 'Live capture');
        }
        setStatus({ kind: 'ok', text: t('capture_status_move', { moves: decision.moves.map((m) => m.san).join(' ') }) });
      } else if (decision.kind === 'navigated') {
        const target = Object.values(cur.tree.nodes).find((n) => n.fen.split(' ')[0] === decision.fen.split(' ')[0]);
        if (target) d({ type: 'goto', nodeId: target.id }); else await loadFen(d, decision.fen, 'capture', 'Live capture');
        setStatus({ kind: 'ok', text: t('capture_status_nav') });
      } else {
        const err = await loadFen(d, decision.fen, 'capture', 'Live capture');
        if (err) { setStatus({ kind: 'bad', text: err }); sync.current.reset(); return; }
        d({ type: 'orientation', value: interp.orientation });
        setStatus({ kind: 'ok', text: `${t('capture_status_setup')} ${decision.assumptions.join(' ')}` });
      }
    } catch (e) {
      setStatus({ kind: 'bad', text: (e as Error).message });
      setAuto(false);
    } finally { inFlight.current = false; setBusy(false); }
  }, [sourceId, attested, orient, d, t]);

  // Follow the board while "automatic" is on. One capture at a time; the next one is scheduled after the previous finishes.
  const interval = state.settings?.capture.pollIntervalMs ?? 1500;
  useEffect(() => {
    if (!auto || !sourceId || !attested) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => { if (stop) return; await capture(); if (!stop) timer = setTimeout(tick, interval); };
    timer = setTimeout(tick, 0);
    return () => { stop = true; clearTimeout(timer); };
  }, [auto, sourceId, attested, capture, interval]);

  const selected = sources.find((s) => s.id === sourceId);
  const tone = status.kind === 'ok' ? 'text-good' : status.kind === 'warn' ? 'text-warn' : status.kind === 'bad' ? 'text-bad' : 'text-mute';

  return (
    <aside className="card pop-in fixed bottom-4 right-4 z-30 flex max-h-[80vh] w-[380px] flex-col overflow-hidden shadow-2xl" role="dialog" aria-label={t('capture_title')} data-testid="capture-panel">
      <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <div className="flex items-center gap-2 font-semibold"><Icon name="eye" size={16} />{t('capture_title')}</div>
        <button className="btn btn-ghost btn-icon" onClick={() => { setAuto(false); close(); }} aria-label={t('capture_stop')} title={t('capture_stop')}><Icon name="x" /></button>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-auto p-4 text-sm">
        <p className="text-mute">{t('capture_intro')}</p>
        <p className="rounded-lg bg-warn/10 p-2 text-xs text-warn">{t('capture_rules')}</p>
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={attested} onChange={(e) => { setAttested(e.target.checked); if (!e.target.checked) setAuto(false); }} data-testid="capture-attest" /><span>{t('capture_attest')}</span></label>

        <div>
          <div className="mb-1 flex items-center justify-between text-xs uppercase tracking-wide text-faint"><span>{t('capture_windows')}</span><button className="hover:text-fg" onClick={refreshList}>{t('capture_refresh_list')}</button></div>
          <ul className="max-h-40 space-y-1 overflow-auto" data-testid="capture-sources">
            {sources.length === 0 && <li className="text-xs text-faint">{t('capture_none')}</li>}
            {[...sources].sort((a, b) => Number(a.hint !== null) - Number(b.hint !== null)).map((s) => (
              <li key={s.id}>
                <button disabled={s.hint !== null} title={s.hint ?? s.name}
                  className={`flex w-full items-center gap-2 rounded-lg p-1.5 text-left ${s.hint !== null ? 'cursor-not-allowed opacity-45' : sourceId === s.id ? 'bg-accent/15 ring-1 ring-accent/40' : 'hover:bg-raise'}`}
                  onClick={() => { setSourceId(s.id); sync.current.reset(); lastRect.current = null; setStatus({ kind: 'idle', text: '' }); }}>
                  <img src={s.thumbnail} alt="" className="h-9 w-14 shrink-0 rounded object-cover ring-1 ring-line" />
                  <span className="min-w-0"><span className="line-clamp-2 block text-xs">{s.name}</span>{s.hint && <span className="line-clamp-2 block text-[10px] text-faint">{s.hint}</span>}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>

        <label className="block"><span className="mb-1 block text-mute">{t('orientation')}</span>
          <Select value={orient} onChange={setOrient} options={[['auto', t('auto')], ['white', t('white_bottom')], ['black', t('black_bottom')]]} /></label>

        <div className="flex flex-wrap items-center gap-2">
          <button className="btn btn-primary" disabled={!attested || !selected || busy} onClick={capture} data-testid="capture-now"><Icon name="camera" size={14} />{t('capture_now')}</button>
          <button className="btn" onClick={() => void newAnalysis(d)} data-testid="capture-reset"><Icon name="refresh" size={14} />{t('capture_reset')}</button>
          <label className="flex items-center gap-2"><input type="checkbox" checked={auto} disabled={!attested || !selected} onChange={(e) => setAuto(e.target.checked)} />{t('capture_auto')}</label>
        </div>

        {status.text && (
          <div className={`rounded-lg bg-panel2 p-2 text-xs ${tone}`} role="status" data-testid="capture-status">
            {status.text}
            {status.kind === 'warn' && lastBytes.current && (
              <button className="btn mt-2 !py-1 text-xs" onClick={() => { setAuto(false); setPendingImage(lastBytes.current!); d({ type: 'dialog', dialog: 'shot' }); }}><Icon name="eye" size={13} />{t('capture_review')}</button>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}

