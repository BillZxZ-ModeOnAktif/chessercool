import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fixHint } from '../../../shared/capture';
import { PositionSynchronizer } from '../../../shared/chess/sync';
import type { CaptureSource } from '../../../shared/types';
import type { Interpretation } from '../../../shared/vision/interpret';
import type { Rect } from '../../../shared/vision/image';
import type { RecognitionResult } from '../../../shared/vision/recognize';
import { api } from '../../lib/api';
import { loadFen, newAnalysis } from '../../lib/actions';
import { GrabFailure, grabFrame, readBoard, testCapture, type CheckItem, type Grabbed } from '../../lib/captureSession';
import { imageToDataUrl } from '../../lib/imageDecode';
import { useT } from '../../lib/i18n';
import { setPendingImage } from '../../lib/pending';
import { currentFen, useAppState, useDispatch } from '../../lib/store';
import { Icon } from '../Icon';
import { Select } from '../ui';

type Tone = 'idle' | 'ok' | 'warn' | 'bad';
type Conn = 'none' | 'selected' | 'ready' | 'capturing' | 'lost' | 'error';

/** Anything that makes a reading unsafe to feed to the engine without a human look. (An assumed side to move is shown, not blocking.) */
function blockingReasons(i: Interpretation, rec: RecognitionResult, userOrientation: boolean): string[] {
  const out: string[] = [];
  if (i.issues.length) out.push(i.issues[0].message);
  if (rec.unfamiliarStyle) out.push('unfamiliar piece artwork');
  if (i.uncertain.length) out.push(`${i.uncertain.length} uncertain square(s)`);
  if (!userOrientation && i.orientationConfidence < 0.3) out.push('ambiguous orientation');
  return out;
}

const dot: Record<Tone, string> = { idle: 'bg-faint', ok: 'bg-good', warn: 'bg-warn', bad: 'bg-bad' };
const text: Record<Tone, string> = { idle: 'text-mute', ok: 'text-good', warn: 'text-warn', bad: 'text-bad' };

export function CapturePanel() {
  const t = useT();
  const d = useDispatch();
  const state = useAppState();
  const stateRef = useRef(state);
  stateRef.current = state;

  const [sources, setSources] = useState<CaptureSource[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [loadingList, setLoadingList] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [attested, setAttested] = useState(false);
  const [orient, setOrient] = useState<'auto' | 'white' | 'black'>('auto');
  const [conn, setConn] = useState<Conn>('none');
  const [connNote, setConnNote] = useState('');
  const [rec, setRec] = useState<{ tone: Tone; label: string; note: string }>({ tone: 'idle', label: t('cap_rec_none'), note: '' });
  const [checks, setChecks] = useState<CheckItem[] | null>(null);
  const [preview, setPreview] = useState<{ url: string; w: number; h: number; rect: Rect | null } | null>(null);
  const [frameInfo, setFrameInfo] = useState<{ w: number; h: number; at: number } | null>(null);
  const [testing, setTesting] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [lastReview, setLastReview] = useState(false);

  const lastBytes = useRef<Uint8Array | null>(null);
  const lastRect = useRef<Rect | null>(null);
  const lastPage = useRef('');
  const sync = useRef(new PositionSynchronizer());
  const inFlight = useRef(false);
  const selRef = useRef(sel); selRef.current = sel;
  const attestedRef = useRef(attested); attestedRef.current = attested;
  const orientRef = useRef(orient); orientRef.current = orient;
  const sourcesRef = useRef(sources); sourcesRef.current = sources;
  const close = () => d({ type: 'dialog', dialog: null });

  const selected = useMemo(() => sources.find((s) => s.id === sel) ?? null, [sources, sel]);

  const refreshList = useCallback(async (): Promise<CaptureSource[]> => {
    setLoadingList(true);
    try {
      const list = await api.capture.listSources();
      setSources(list); sourcesRef.current = list; setListError(null);
      return list;
    } catch (e) {
      setListError((e as Error).message.replace(/^Error invoking remote method '[^']*':\s*(Error:\s*)?/, ''));
      return [];
    } finally { setLoadingList(false); }
  }, []);

  // Keep the list fresh while idle (a browser tab opened or retitled after this panel opened shows up); never while capturing.
  useEffect(() => {
    void refreshList();
    if (capturing) return;
    const h = setInterval(() => { if (document.visibilityState === 'visible') void refreshList(); }, 5000);
    return () => clearInterval(h);
  }, [refreshList, capturing]);

  // If the selected window vanished from the list while idle, say so instead of silently failing later.
  useEffect(() => {
    if (!sel || capturing || loadingList) return;
    if (sources.length && !sources.some((s) => s.id === sel)) { setConn('lost'); setConnNote('The selected window is gone (closed, or the browser was restarted).'); }
  }, [sources, sel, capturing, loadingList]);

  /** Browser build: the browser's own tab/window picker (needs this click). */
  const canPick = typeof (window.cva?.capture as { pick?: unknown } | undefined)?.pick === 'function';
  const pickShare = async () => {
    try {
      const picked = await api.capture.pick!();
      const list = await refreshList();
      const found = picked && list.find((x) => x.id === picked.id);
      if (found && !found.hint) select(found);
    } catch (e) { setListError((e as Error).message.replace(/^\[\w+\]\s*/, '')); }
  };

  const resetTracking = useCallback(() => { sync.current.reset(); lastRect.current = null; lastBytes.current = null; setLastReview(false); }, []);

  useEffect(() => {
    const onReset = () => { resetTracking(); setCapturing(false); setRec({ tone: 'idle', label: t('cap_rec_none'), note: '' }); setPreview(null); };
    window.addEventListener('cva:reset', onReset);
    return () => window.removeEventListener('cva:reset', onReset);
  }, [resetTracking, t]);

  const select = (s: CaptureSource) => {
    if (s.hint || capturing) return;
    setSel(s.id); lastPage.current = s.page; resetTracking();
    setConn('selected'); setConnNote(''); setChecks(null); setPreview(null); setFrameInfo(null);
    setRec({ tone: 'idle', label: t('cap_rec_none'), note: '' });
  };

  const runTest = async (): Promise<boolean> => {
    setTesting(true); setConnNote('');
    try {
      const out = await testCapture(selected, attested, orient);
      setChecks(out.checks);
      if (out.grabbed) showGrab(out.grabbed);
      if (out.ok) { setConn('ready'); } else { setConn(out.checks.some((c) => c.id === 'access' && c.state === 'fail') ? 'error' : 'selected'); }
      return out.ok;
    } finally { setTesting(false); }
  };

  function showGrab(g: Grabbed) {
    lastBytes.current = g.frame.bytes;
    setFrameInfo({ w: g.frame.width, h: g.frame.height, at: g.frame.capturedAt });
    setPreview({ url: g.previewUrl, w: g.image.width, h: g.image.height, rect: g.rec?.rect ?? null });
    if (!g.interp) setRec({ tone: 'bad', label: t('cap_rec_fail'), note: g.rec?.error ?? '' });
    else {
      const min = Math.min(...g.rec!.squares.map((q) => q.confidence));
      const block = blockingReasons(g.interp, g.rec!, orient !== 'auto');
      setRec({ tone: block.length ? 'warn' : 'ok', label: block.length ? t('cap_rec_uncertain') : t('cap_rec_ok'), note: block.length ? block.join(', ') : `${Math.round(min * 100)}% min confidence · ${g.interp.orientation === 'white' ? t('white_bottom') : t('black_bottom')}` });
    }
  }

  /** One capture → recognise → synchronise cycle. Never throws; reports through the status lines. */
  const tick = useCallback(async () => {
    const id = selRef.current;
    if (!id || inFlight.current) return;
    inFlight.current = true;
    try {
      const { frame, image } = await grabFrame(id, attestedRef.current);
      lastBytes.current = frame.bytes;
      setFrameInfo({ w: frame.width, h: frame.height, at: frame.capturedAt });
      setConn('capturing'); setConnNote('');
      const { rec: r, interp } = await readBoard(image, lastRect.current, orientRef.current);
      setPreview({ url: imageToDataUrl(image, 640), w: image.width, h: image.height, rect: r.rect ?? null });
      if (!interp || !r.rect) { setRec({ tone: 'bad', label: t('cap_rec_fail'), note: r.error ?? '' }); lastRect.current = null; return; }
      lastRect.current = r.rect;
      const block = blockingReasons(interp, r, orientRef.current !== 'auto');
      if (block.length) { setRec({ tone: 'warn', label: t('cap_rec_uncertain'), note: block.join(', ') }); setLastReview(true); return; }
      setLastReview(false);
      const min = Math.min(...r.squares.map((q) => q.confidence));
      const prevFen = sync.current.fen;
      const decision = sync.current.ingest(interp.placement, { turn: prevFen ? (prevFen.split(' ')[1] as 'w' | 'b') : interp.turn, castling: interp.castling });
      const cur = stateRef.current;
      let note = `${Math.round(min * 100)}% min confidence`;
      if (decision.kind === 'unchanged') note += ' · ' + t('capture_status_unchanged');
      else if (decision.kind === 'move') {
        const inSync = prevFen && currentFen(cur).split(' ')[0] === prevFen.split(' ')[0];
        if (inSync) for (const m of decision.moves) d({ type: 'playMove', from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), promotion: m.uci[4] });
        else await loadFen(d, decision.fen, 'capture', 'Live capture');
        note += ' · ' + t('capture_status_move', { moves: decision.moves.map((m) => m.san).join(' ') });
      } else if (decision.kind === 'navigated') {
        const target = Object.values(cur.tree.nodes).find((n) => n.fen.split(' ')[0] === decision.fen.split(' ')[0]);
        if (target) d({ type: 'goto', nodeId: target.id }); else await loadFen(d, decision.fen, 'capture', 'Live capture');
        note += ' · ' + t('capture_status_nav');
      } else {
        const err = await loadFen(d, decision.fen, 'capture', 'Live capture');
        if (err) { sync.current.reset(); setRec({ tone: 'bad', label: t('cap_rec_fail'), note: err }); return; }
        d({ type: 'orientation', value: interp.orientation });
        note += ` · ${t('capture_status_setup')} ${decision.assumptions.join(' ')}`;
      }
      setRec({ tone: 'ok', label: t('cap_rec_ok'), note });
    } catch (e) {
      const f = e instanceof GrabFailure ? e : new GrabFailure('failed', (e as Error).message);
      if (f.code === 'minimized') { setConn('lost'); setConnNote(`${f.message} Waiting…`); return; } // keep polling: it recovers when the window is restored
      if (f.code === 'gone') {
        // Chrome was restarted or the window closed: look for the same page among the current windows.
        const list = await refreshList();
        const cands = list.filter((s) => s.kind === 'window' && !s.hint && s.isBrowser);
        const same = cands.filter((s) => s.page === lastPage.current);
        const pick = same.length === 1 ? same[0] : cands.length === 1 ? cands[0] : null;
        if (pick) { setSel(pick.id); selRef.current = pick.id; lastPage.current = pick.page; setConn('capturing'); setConnNote(`Reconnected to “${pick.page}”.`); return; }
        setConn('lost'); setConnNote(`${f.message} ${fixHint('gone')}`); setCapturing(false); return;
      }
      setConn('error'); setConnNote(`${f.message} ${fixHint(f.code)}`); setCapturing(false);
    } finally { inFlight.current = false; }
  }, [d, refreshList, t]);

  // One timer, one capture at a time; the next capture is scheduled only after the previous one has finished.
  const interval = Math.max(500, state.settings?.capture.pollIntervalMs ?? 1500);
  useEffect(() => {
    if (!capturing) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const loop = async () => { if (stop) return; await tick(); if (!stop) timer = setTimeout(loop, interval); };
    timer = setTimeout(loop, 0);
    return () => { stop = true; clearTimeout(timer); };
  }, [capturing, tick, interval]);

  const start = async () => {
    if (capturing) return;
    const ok = conn === 'ready' || (await runTest());
    if (ok) { sync.current.reset(); setCapturing(true); setConn('capturing'); }
  };
  const stop = () => { setCapturing(false); if (selected) setConn('ready'); setConnNote(''); };

  const connTone: Tone = conn === 'capturing' || conn === 'ready' ? 'ok' : conn === 'selected' ? 'warn' : conn === 'none' ? 'idle' : 'bad';
  const connLabel = { none: t('cap_conn_none'), selected: t('cap_conn_selected'), ready: t('cap_conn_ready'), capturing: t('cap_conn_capturing'), lost: t('cap_conn_lost'), error: t('cap_conn_error') }[conn];
  const browsers = sources.filter((s) => s.kind === 'window' && s.isBrowser);
  const others = sources.filter((s) => s.kind === 'window' && !s.isBrowser);
  const screens = sources.filter((s) => s.kind === 'screen');

  const row = (s: CaptureSource) => (
    <li key={s.id}>
      <button disabled={s.hint !== null || capturing} title={s.hint ?? s.name} data-testid={`src-${s.kind}`} data-hint={s.hint ? '1' : '0'}
        className={`flex w-full items-center gap-2 rounded-lg p-1.5 text-left ${s.hint !== null ? 'cursor-not-allowed opacity-45' : sel === s.id ? 'bg-accent/15 ring-1 ring-accent/40' : capturing ? 'opacity-60' : 'hover:bg-raise'}`}
        onClick={() => select(s)}>
        {s.thumbnail ? <img src={s.thumbnail} alt="" className="h-9 w-14 shrink-0 rounded object-cover ring-1 ring-line" /> : <span className="grid h-9 w-14 shrink-0 place-items-center rounded bg-panel2 text-faint ring-1 ring-line"><Icon name="eye" size={14} /></span>}
        <span className="min-w-0">
          <span className="line-clamp-2 block text-xs">{s.page || s.name}</span>
          {s.browser && <span className="block text-[10px] text-faint">{s.browser}</span>}
          {s.hint && <span className="line-clamp-2 block text-[10px] text-faint">{s.hint}</span>}
        </span>
      </button>
    </li>
  );

  return (
    <aside className="card pop-in fixed bottom-4 right-4 z-30 flex max-h-[88vh] w-[440px] flex-col overflow-hidden shadow-2xl" role="dialog" aria-label={t('capture_title')} data-testid="capture-panel">
      <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <div className="flex items-center gap-2 font-semibold"><Icon name="eye" size={16} />{t('capture_title')}</div>
        <button className="btn btn-ghost btn-icon" onClick={() => { setCapturing(false); close(); }} aria-label={t('close')}><Icon name="x" /></button>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-auto p-4 text-sm">
        <div className="grid grid-cols-2 gap-2 text-xs" data-testid="capture-status">
          <div className="rounded-lg bg-panel2 p-2"><div className="text-[10px] uppercase tracking-wide text-faint">{t('cap_connection')}</div>
            <div className={`mt-0.5 flex items-center gap-1.5 font-medium ${text[connTone]}`}><span className={`inline-block h-2 w-2 rounded-full ${dot[connTone]} ${conn === 'capturing' ? 'animate-pulse-soft' : ''}`} /><span data-testid="conn-label">{connLabel}</span></div>
            {connNote && <div className="mt-1 text-[11px] leading-snug text-mute">{connNote}</div>}</div>
          <div className="rounded-lg bg-panel2 p-2"><div className="text-[10px] uppercase tracking-wide text-faint">{t('cap_recognition')}</div>
            <div className={`mt-0.5 flex items-center gap-1.5 font-medium ${text[rec.tone]}`}><span className={`inline-block h-2 w-2 rounded-full ${dot[rec.tone]}`} /><span data-testid="rec-label">{rec.label}</span></div>
            {rec.note && <div className="mt-1 text-[11px] leading-snug text-mute">{rec.note}</div>}</div>
        </div>

        <p className="rounded-lg bg-warn/10 p-2 text-xs text-warn">{t('capture_rules')}</p>
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={attested} onChange={(e) => { setAttested(e.target.checked); if (!e.target.checked) setCapturing(false); }} data-testid="capture-attest" /><span>{t('capture_attest')}</span></label>

        <div>
          <div className="mb-1 flex items-center justify-between text-xs uppercase tracking-wide text-faint">
            <span>{t('capture_windows')}{browsers.length > 0 && <span className="ml-1 normal-case text-mute">· {browsers.length} {browsers.length === 1 ? 'browser window' : 'browser windows'}</span>}</span>
            <button className="flex items-center gap-1 hover:text-fg disabled:opacity-50" onClick={() => void refreshList()} disabled={loadingList || capturing} data-testid="capture-refresh"><Icon name="refresh" size={11} className={loadingList ? 'spin' : ''} />{t('cap_refresh')}</button>
          </div>
          {canPick && <button className="btn mb-2 w-full" onClick={() => void pickShare()} disabled={capturing} data-testid="capture-share"><Icon name="eye" size={14} />{t('cap_share')}</button>}
          {listError && <p className="mb-1 text-xs text-bad">{listError}</p>}
          <div className="max-h-48 space-y-2 overflow-auto" data-testid="capture-sources">
            {sources.length === 0 && !listError && <p className="text-xs text-faint">{t('capture_none')}</p>}
            {browsers.length > 0 && <div><div className="mb-0.5 text-[10px] uppercase tracking-wide text-faint">{t('cap_browser_windows')}</div><ul className="space-y-1">{browsers.map(row)}</ul></div>}
            {browsers.length === 0 && sources.length > 0 && <p className="text-xs text-warn">No browser window was found. Open Chrome with an analysis board, then refresh.</p>}
            {others.length > 0 && <div><div className="mb-0.5 text-[10px] uppercase tracking-wide text-faint">{t('cap_other_windows')}</div><ul className="space-y-1">{others.map(row)}</ul></div>}
            {screens.length > 0 && <div><div className="mb-0.5 text-[10px] uppercase tracking-wide text-faint">{t('cap_displays')}</div><ul className="space-y-1">{screens.map(row)}</ul></div>}
          </div>
        </div>

        {selected && (
          <div className="rounded-lg bg-panel2 p-2.5 text-xs" data-testid="capture-selected">
            <div className="mb-1 text-[10px] uppercase tracking-wide text-faint">{t('cap_selected')}</div>
            <div className="font-medium">{selected.page || selected.name}</div>
            <dl className="mt-1 grid grid-cols-[5rem_1fr] gap-y-0.5 text-mute">
              <dt>Browser</dt><dd>{selected.browser ?? '—'}</dd>
              <dt>Source ID</dt><dd className="mono truncate">{selected.id}</dd>
              <dt>Frame</dt><dd>{frameInfo ? `${frameInfo.w}×${frameInfo.h}px · ${new Date(frameInfo.at).toLocaleTimeString()}` : '—'}</dd>
            </dl>
            {selected.warning && <p className="mt-1 text-warn">{selected.warning}</p>}
          </div>
        )}

        {checks && (
          <ul className="space-y-1 text-xs" data-testid="capture-checks">
            {checks.map((c) => (
              <li key={c.id} className="flex items-start gap-2">
                <span className={`mt-0.5 ${c.state === 'pass' ? 'text-good' : c.state === 'fail' ? 'text-bad' : c.state === 'warn' ? 'text-warn' : 'text-faint'}`}>{c.state === 'pass' ? '✓' : c.state === 'fail' ? '✗' : c.state === 'warn' ? '!' : '·'}</span>
                <span><span className={c.state === 'fail' ? 'text-fg' : 'text-mute'}>{c.label}</span>{c.detail && <span className="text-faint"> — {c.detail}</span>}{c.state === 'fail' && c.fix && <span className="mt-0.5 block text-warn">{c.fix}</span>}</span>
              </li>
            ))}
          </ul>
        )}

        {preview && (
          <div>
            <div className="mb-1 text-[10px] uppercase tracking-wide text-faint">{t('cap_preview')}</div>
            <div className="relative overflow-hidden rounded-lg ring-1 ring-line" style={{ aspectRatio: `${preview.w} / ${preview.h}` }} data-testid="capture-preview">
              <img src={preview.url} alt="Captured window" className="absolute inset-0 h-full w-full" />
              {preview.rect && <div className="absolute border-2 border-accent" style={{ left: `${(preview.rect.x / preview.w) * 100}%`, top: `${(preview.rect.y / preview.h) * 100}%`, width: `${(preview.rect.size / preview.w) * 100}%`, height: `${(preview.rect.size / preview.h) * 100}%` }} />}
            </div>
          </div>
        )}

        <label className="block"><span className="mb-1 block text-mute">{t('orientation')}</span>
          <Select value={orient} onChange={setOrient} options={[['auto', t('auto')], ['white', t('white_bottom')], ['black', t('black_bottom')]]} /></label>

        <div className="flex flex-wrap items-center gap-2">
          <button className="btn" disabled={!selected || !attested || testing || capturing} onClick={() => void runTest()} data-testid="capture-test"><Icon name="camera" size={14} className={testing ? 'spin' : ''} />{t('cap_test')}</button>
          {!capturing
            ? <button className="btn btn-primary" disabled={!selected || !attested || testing} onClick={() => void start()} data-testid="capture-start"><Icon name="play" size={13} />{t('cap_start')}</button>
            : <button className="btn btn-primary" onClick={stop} data-testid="capture-stop"><Icon name="stop" size={13} />{t('cap_stop2')}</button>}
          <button className="btn btn-ghost" onClick={() => void newAnalysis(d)} data-testid="capture-reset"><Icon name="refresh" size={14} />{t('capture_reset')}</button>
        </div>
        <p className="text-[11px] text-faint">One capture every {(interval / 1000).toFixed(1)} s while running (Settings). {t('fair_play')}</p>

        {lastReview && lastBytes.current && (
          <button className="btn" onClick={() => { setCapturing(false); setPendingImage(lastBytes.current!); d({ type: 'dialog', dialog: 'shot' }); }}><Icon name="eye" size={13} />{t('capture_review')}</button>
        )}
      </div>
    </aside>
  );
}
