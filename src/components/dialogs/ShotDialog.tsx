import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { PIECE_LETTERS, squareName } from '../../../shared/chess/fen';
import { CONFIDENCE_THRESHOLD, interpretRecognition } from '../../../shared/vision/interpret';
import type { Rect, RGBAImage } from '../../../shared/vision/image';
import type { RecognitionResult } from '../../../shared/vision/recognize';
import { api } from '../../lib/api';
import { loadFen, toast } from '../../lib/actions';
import { decodeImage, imageToDataUrl } from '../../lib/imageDecode';
import { takePendingImage } from '../../lib/pending';
import { useT } from '../../lib/i18n';
import { vision } from '../../lib/visionClient';
import { useDispatch } from '../../lib/store';
import { Icon } from '../Icon';
import { Modal, PieceIcon, Select } from '../ui';

export function ShotDialog() {
  const t = useT();
  const d = useDispatch();
  const [img, setImg] = useState<RGBAImage | null>(null);
  const [url, setUrl] = useState('');
  const [rec, setRec] = useState<RecognitionResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [truth, setTruth] = useState<Array<string | null>>([]);
  const [touched, setTouched] = useState<Set<number>>(new Set());
  const [sel, setSel] = useState<number | null>(null);
  const [orient, setOrient] = useState<'auto' | 'white' | 'black'>('auto');
  const [turn, setTurn] = useState<'auto' | 'w' | 'b'>('auto');
  const [castle, setCastle] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [learned, setLearned] = useState(false);
  const close = () => d({ type: 'dialog', dialog: null });

  const run = useCallback(async (image: RGBAImage, rect?: Rect) => {
    setBusy(true); setError(null); setConfirmed(false); setLearned(false); setCastle(null); setSel(null); setTouched(new Set());
    try {
      const r = await vision.recognize(image, rect);
      setRec(r);
      setTruth(r.squares.map((q) => q.piece));
      if (r.error) setError(r.error);
    } catch (e) {
      setRec(null); setError((e as Error).message);
    } finally { setBusy(false); }
  }, []);

  const ingest = useCallback(async (source: Uint8Array | Blob) => {
    setBusy(true); setError(null);
    try {
      const image = await decodeImage(source);
      setImg(image); setUrl(imageToDataUrl(image));
      await run(image);
    } catch (e) {
      setBusy(false); setError(`The image could not be read: ${(e as Error).message}`);
    }
  }, [run]);

  const choose = async () => {
    try { const f = await api.files.openImage(); if (f) await ingest(f.bytes); } catch (e) { setError((e as Error).message); }
  };

  useEffect(() => {
    const pending = takePendingImage();
    if (pending) void ingest(pending);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const f = Array.from(e.clipboardData?.items ?? []).find((i) => i.type.startsWith('image/'))?.getAsFile();
      if (f) { e.preventDefault(); void ingest(f); }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [ingest]);

  // Reviewed board: the user's corrections count as confirmed (confidence 1); the rest keeps the recogniser's confidence.
  const edited = useMemo<RecognitionResult | null>(() => {
    if (!rec || rec.squares.length !== 64 || truth.length !== 64) return null;
    return { ...rec, squares: rec.squares.map((q, i) => (touched.has(i) ? { ...q, piece: truth[i], confidence: 1 } : q)) };
  }, [rec, truth, touched]);
  const interp = useMemo(() => (edited ? interpretRecognition(edited, { orientation: orient, turn, castling: castle ?? undefined }) : null), [edited, orient, turn, castle]);
  const lowSet = useMemo(() => new Set(rec ? rec.squares.filter((q) => q.confidence < CONFIDENCE_THRESHOLD && !touched.has(q.index)).map((q) => q.index) : []), [rec, touched]);

  const setPiece = (p: string | null) => {
    if (sel === null) return;
    setTruth((tr) => tr.map((v, i) => (i === sel ? p : v)));
    setTouched((s) => new Set(s).add(sel));
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (sel === null || el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA') return;
      if (e.key === 'Delete' || e.key === 'Backspace') setPiece(null);
      else if (e.key.length === 1 && PIECE_LETTERS.includes(e.key)) setPiece(e.key);
      else if (e.key === 'ArrowRight') setSel(Math.min(63, sel + 1));
      else if (e.key === 'ArrowLeft') setSel(Math.max(0, sel - 1));
      else if (e.key === 'ArrowDown') setSel(Math.min(63, sel + 8));
      else if (e.key === 'ArrowUp') setSel(Math.max(0, sel - 8));
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const learn = async () => {
    try {
      const set = await vision.learn(truth.map((p, i) => (rec?.squares[i]?.features.isPiece ? p : null)));
      await api.templates.save(set);
      setLearned(true);
      toast(d, 'good', t('shot_learned'));
    } catch (e) { toast(d, 'bad', (e as Error).message); }
  };

  const mustConfirm = !!interp && interp.needsReview;
  const canAnalyse = !!interp && interp.issues.length === 0 && (!mustConfirm || confirmed);
  const analyse = async () => {
    if (!interp) return;
    const err = await loadFen(d, interp.fen, 'screenshot', 'Screenshot');
    if (err) { toast(d, 'bad', err); return; }
    d({ type: 'orientation', value: interp.orientation });
    close();
  };

  const effectiveCastle = castle ?? interp?.castling ?? '-';

  return (
    <Modal title={t('shot_title')} onClose={close} wide footer={<>
      <button className="btn" onClick={close}>{t('cancel')}</button>
      <button className="btn btn-primary" disabled={!canAnalyse} onClick={analyse} data-testid="shot-analyse">{t('analyse_position')}</button>
    </>}>
      {!img && (
        <div
          className="grid h-72 place-items-center rounded-xl border-2 border-dashed border-line text-center transition-colors hover:border-accent/60"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f && f.type.startsWith('image/')) void ingest(f); }}
          data-testid="shot-drop"
        >
          <div>
            <Icon name="upload" size={30} className="mx-auto mb-3 text-mute" />
            <p className="mx-auto mb-4 max-w-sm text-sm text-mute">{t('shot_drop')}</p>
            <button className="btn btn-primary" onClick={choose} data-testid="shot-choose"><Icon name="folder" size={15} />{t('shot_choose')}</button>
            {error && <p className="mt-3 text-sm text-bad">{error}</p>}
          </div>
        </div>
      )}

      {img && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)]">
          <div>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-semibold">{t('shot_calibrate')}</h3>
              <div className="flex gap-2">
                <button className="btn" disabled={busy} onClick={() => run(img)}><Icon name="refresh" size={14} />{t('shot_redetect')}</button>
                <button className="btn" onClick={() => { setImg(null); setRec(null); setError(null); }}><Icon name="upload" size={14} />{t('shot_choose')}</button>
              </div>
            </div>
            <p className="mb-2 text-xs text-mute">{t('shot_calibrate_hint')}</p>
            <Calibrator url={url} img={img} rect={rec?.rect ?? null} busy={busy} onChange={(r) => run(img, r)} />
            {error && <p className="mt-2 text-sm text-bad" data-testid="shot-error">{error}</p>}
          </div>

          <div>
            {busy && !rec?.squares.length && <p className="text-sm text-mute animate-pulse-soft">{t('shot_working')}</p>}
            {interp && edited && (
              <div data-testid="shot-review">
                <h3 className="mb-1 text-sm font-semibold">{t('shot_review')}</h3>
                <p className="mb-2 text-xs text-mute">{t('shot_review_hint')}</p>
                <div className="grid aspect-square w-full grid-cols-8 overflow-hidden rounded-lg ring-1 ring-line" role="grid" aria-label={t('shot_review')}>
                  {edited.squares.map((q) => {
                    const piece = truth[q.index];
                    const light = (Math.floor(q.index / 8) + (q.index % 8)) % 2 === 0;
                    const isSel = sel === q.index;
                    return (
                      <button key={q.index} onClick={() => setSel(q.index)} data-testid={`sq-${q.index}`} data-piece={piece ?? ''} role="gridcell" aria-selected={isSel}
                        title={`${piece ?? '–'} · ${(q.confidence * 100).toFixed(0)}%`}
                        className={`relative aspect-square p-[2px] ${light ? 'bg-[#eeeed2]' : 'bg-[#769656]'} ${lowSet.has(q.index) ? 'outline outline-2 -outline-offset-2 outline-warn' : ''} ${isSel ? 'ring-2 ring-inset ring-accent' : ''}`}>
                        {piece && <PieceIcon piece={piece} />}
                      </button>
                    );
                  })}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1" aria-label="Piece palette">
                  {'KQRBNPkqrbnp'.split('').map((p) => (
                    <button key={p} className="btn !p-0.5 h-9 w-9" disabled={sel === null} onClick={() => setPiece(p)} aria-label={p} data-testid={`pal-${p}`}><PieceIcon piece={p} /></button>
                  ))}
                  <button className="btn h-9 !px-2 text-xs" disabled={sel === null} onClick={() => setPiece(null)} data-testid="pal-empty">∅</button>
                  {sel !== null && <span className="ml-2 mono text-xs text-mute">{squareName(sel)}</span>}
                </div>

                <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
                  <label><span className="mb-1 block text-mute">{t('orientation')}</span>
                    <Select value={orient} onChange={setOrient} options={[['auto', `${t('auto')} (${interp.orientation === 'white' ? t('white_bottom') : t('black_bottom')})`], ['white', t('white_bottom')], ['black', t('black_bottom')]]} /></label>
                  <label><span className="mb-1 block text-mute">{t('side_to_move')}</span>
                    <Select value={turn} onChange={setTurn} options={[['auto', `${t('auto')} (${interp.turn === 'w' ? t('white') : t('black')})`], ['w', t('white')], ['b', t('black')]]} /></label>
                </div>
                <div className="mt-2 flex items-center gap-3 text-sm">
                  <span className="text-mute">{t('castling')}</span>
                  {['K', 'Q', 'k', 'q'].map((c) => (
                    <label key={c} className="flex items-center gap-1"><input type="checkbox" checked={effectiveCastle.includes(c)} onChange={(e) => {
                      const set = new Set(effectiveCastle === '-' ? [] : effectiveCastle.split(''));
                      if (e.target.checked) set.add(c); else set.delete(c);
                      setCastle(['K', 'Q', 'k', 'q'].filter((x) => set.has(x)).join('') || '-');
                    }} />{c}</label>
                  ))}
                </div>

                <div className="mt-3 rounded-lg bg-panel2 p-3 text-xs" data-testid="shot-reasons">
                  <div className="mono break-all text-fg selectable" data-testid="shot-fen">{interp.fen}</div>
                  {interp.reasons.filter((r) => !interp.issues.some((x) => x.message === r)).map((r, i) => <p key={i} className="mt-1 text-warn">• {r}</p>)}
                  {interp.issues.map((r, i) => <p key={`i${i}`} className="mt-1 text-bad">• {r.message}</p>)}
                  {interp.turnSource === 'assumed' && <p className="mt-1 text-mute">{t('turn_assumed')}</p>}
                  <p className="mt-1 text-faint">{t('confidence')}: {(Math.min(...edited.squares.map((q) => q.confidence)) * 100).toFixed(0)}% min</p>
                </div>

                {mustConfirm && (
                  <label className="mt-3 flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} data-testid="shot-confirm" />
                    <span>I have checked the position above and it matches the screenshot.</span></label>
                )}
                <div className="mt-3 flex items-center gap-2">
                  <button className="btn" disabled={learned || (mustConfirm && !confirmed) || !rec?.squares.some((q) => q.features.isPiece)} onClick={learn} data-testid="shot-learn"><Icon name="sparkle" size={14} />{t('shot_learn')}</button>
                  {learned && <span className="text-xs text-good"><Icon name="check" size={13} className="mr-1 inline" />{t('shot_learned')}</span>}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Screenshot with a draggable/resizable square frame marking the 8×8 board area. */
function Calibrator({ url, img, rect, busy, onChange }: { url: string; img: RGBAImage; rect: Rect | null; busy: boolean; onChange: (r: Rect) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState<Rect | null>(null);
  const drag = useRef<{ mode: 'move' | 'size'; sx: number; sy: number; start: Rect } | null>(null);
  const r = live ?? rect;

  const toImg = (clientX: number, clientY: number) => {
    const b = box.current!.getBoundingClientRect();
    return { x: ((clientX - b.left) / b.width) * img.width, y: ((clientY - b.top) / b.height) * img.height };
  };
  const down = (mode: 'move' | 'size') => (e: RPointerEvent) => {
    if (!r) return;
    e.preventDefault(); e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    const p = toImg(e.clientX, e.clientY);
    drag.current = { mode, sx: p.x, sy: p.y, start: r };
  };
  const move = (e: RPointerEvent) => {
    const g = drag.current;
    if (!g) return;
    const p = toImg(e.clientX, e.clientY);
    const dx = p.x - g.sx, dy = p.y - g.sy;
    if (g.mode === 'move') {
      setLive({ size: g.start.size, x: Math.max(0, Math.min(img.width - g.start.size, g.start.x + dx)), y: Math.max(0, Math.min(img.height - g.start.size, g.start.y + dy)) });
    } else {
      const size = Math.max(64, Math.min(g.start.size + Math.max(dx, dy), img.width - g.start.x, img.height - g.start.y));
      setLive({ ...g.start, size });
    }
  };
  const up = () => {
    const g = drag.current; drag.current = null;
    if (g && live) { const out = live; setLive(null); onChange(out); }
  };

  return (
    <div ref={box} className="relative w-full select-none overflow-hidden rounded-lg ring-1 ring-line" style={{ aspectRatio: `${img.width} / ${img.height}` }} data-testid="calibrator" onPointerMove={move} onPointerUp={up}>
      <img src={url} alt="Screenshot" className="absolute inset-0 h-full w-full" draggable={false} />
      {r && (
        <div className="absolute cursor-move border-2 border-accent shadow-[0_0_0_9999px_rgba(0,0,0,.45)]" data-testid="calib-frame"
          style={{ left: `${(r.x / img.width) * 100}%`, top: `${(r.y / img.height) * 100}%`, width: `${(r.size / img.width) * 100}%`, height: `${(r.size / img.height) * 100}%` }}
          onPointerDown={down('move')}>
          <div className="pointer-events-none absolute inset-0" style={{ backgroundImage: 'linear-gradient(rgba(62,166,107,.35) 1px,transparent 1px),linear-gradient(90deg,rgba(62,166,107,.35) 1px,transparent 1px)', backgroundSize: '12.5% 12.5%' }} />
          <div className="absolute -bottom-2 -right-2 h-4 w-4 cursor-nwse-resize rounded-sm border-2 border-accent bg-bg" onPointerDown={down('size')} data-testid="calib-handle" />
        </div>
      )}
      {busy && <div className="absolute inset-0 grid place-items-center bg-black/40 text-sm animate-pulse-soft">…</div>}
    </div>
  );
}
