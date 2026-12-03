import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { buildFen, plausibleCastling, squareName, PIECE_LETTERS, type Placement } from '../../../shared/chess/fen';
import { fusePhotos, learnPhoto, recognizePhoto, rotateLabels, type PhotoExemplars, type PhotoRecognition } from '../../../shared/vision/photo/recognize';
import type { BoardQuads, Pt } from '../../../shared/vision/photo/warp';
import type { RGBAImage } from '../../../shared/vision/image';
import { api } from '../../lib/api';
import { loadFen, toast } from '../../lib/actions';
import { decodeImage, imageToDataUrl } from '../../lib/imageDecode';
import { clearPhotoExemplars, loadPhotoExemplars, savePhotoExemplars } from '../../lib/photoStore';
import { useAppState, useDispatch } from '../../lib/store';
import { Icon } from '../Icon';
import { Modal, PieceIcon } from '../ui';

type Handles = Pt[]; // quad: TL,TR,BR,BL — split: TL,TM,TR,BL,BM,BR
interface Photo { id: number; name: string; img: RGBAImage; url: string; split: boolean; pts: Handles; rot: number; rec: PhotoRecognition | null }

const DEFAULT_QUAD: Handles = [{ x: 0.2, y: 0.15 }, { x: 0.8, y: 0.15 }, { x: 0.8, y: 0.85 }, { x: 0.2, y: 0.85 }];
const DEFAULT_SPLIT: Handles = [{ x: 0.2, y: 0.15 }, { x: 0.5, y: 0.15 }, { x: 0.8, y: 0.15 }, { x: 0.2, y: 0.85 }, { x: 0.5, y: 0.85 }, { x: 0.8, y: 0.85 }];

function toBoard(split: boolean, p: Handles): BoardQuads {
  return split
    ? { kind: 'split', left: [p[0], p[1], p[4], p[3]], right: [p[1], p[2], p[5], p[4]] }
    : { kind: 'quad', quad: [p[0], p[1], p[2], p[3]] };
}

const TEXT = {
  en: {
    title: 'Recognise a real board from photos', add: 'Add photo', hint: 'Drag the corner handles onto the corners of the 8×8 playing area (not the frame). Use "folding board" when the board bends in the middle. Add several photos (top, front, back, side) — they are combined.',
    fold: 'Folding board (6 points)', turn: 'Rotate view', white: 'White side is at the bottom after rotating', quality: 'View quality', low: 'Low angle: far squares are tiny and hidden by pieces. This photo counts for less.',
    calibNone: 'Not calibrated yet: piece types are unknown. Photograph the starting position once and press "Calibrate from starting position".',
    calibStart: 'Calibrate from starting position', calibSave: 'Save my corrections as examples', calibReset: 'Reset calibration', calibDone: 'Calibration saved',
    review: 'Check the position (tap a square, then a piece)', analyse: 'Analyse position', cancel: 'Cancel', unknown: 'squares still unknown', turnLbl: 'Side to move',
    fenIssue: 'Fix the highlighted problems first', remove: 'Remove', honest: 'Photo recognition is an aid, not a guarantee. Always check the board against the real one before analysing.',
  },
  id: {
    title: 'Kenali papan asli dari foto', add: 'Tambah foto', hint: 'Tarik titik sudut ke sudut area catur 8×8 (bukan bingkainya). Pilih "papan lipat" bila papan menekuk di tengah. Tambahkan beberapa foto (atas, depan, belakang, samping) — hasilnya digabung.',
    fold: 'Papan lipat (6 titik)', turn: 'Putar tampilan', white: 'Sisi putih ada di bawah setelah diputar', quality: 'Kualitas sudut foto', low: 'Sudut terlalu rendah: kotak jauh kecil dan tertutup bidak. Foto ini bobotnya dikurangi.',
    calibNone: 'Belum dikalibrasi: jenis bidak belum diketahui. Foto posisi awal sekali, lalu tekan "Kalibrasi dari posisi awal".',
    calibStart: 'Kalibrasi dari posisi awal', calibSave: 'Simpan koreksi saya sebagai contoh', calibReset: 'Reset kalibrasi', calibDone: 'Kalibrasi disimpan',
    review: 'Periksa posisi (ketuk kotak, lalu bidak)', analyse: 'Analisis posisi', cancel: 'Batal', unknown: 'kotak masih belum diketahui', turnLbl: 'Giliran jalan',
    fenIssue: 'Perbaiki masalah yang ditandai dulu', remove: 'Hapus', honest: 'Pengenalan foto hanyalah bantuan, bukan jaminan. Selalu cocokkan papan di layar dengan papan aslinya sebelum menganalisis.',
  },
};

export function PhotoDialog() {
  const s = useAppState();
  const d = useDispatch();
  const L = TEXT[s.settings?.ui.language === 'id' ? 'id' : 'en'];
  const close = () => d({ type: 'dialog', dialog: null });
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [active, setActive] = useState(0);
  const [ex, setEx] = useState<PhotoExemplars>(() => loadPhotoExemplars());
  const [over, setOver] = useState<Map<number, string>>(new Map());
  const [sel, setSel] = useState<number | null>(null);
  const [turn, setTurn] = useState<'w' | 'b'>('w');
  const [error, setError] = useState<string | null>(null);
  const nextId = useRef(1);

  const addFile = async (bytes: Uint8Array | Blob, name: string) => {
    try {
      const img = await decodeImage(bytes, 2200);
      const p: Photo = { id: nextId.current++, name, img, url: imageToDataUrl(img), split: false, pts: DEFAULT_QUAD, rot: 0, rec: null };
      setPhotos((a) => { setActive(a.length); return [...a, p]; });
    } catch (e) { setError((e as Error).message); }
  };
  const choose = async () => { try { const f = await api.files.openImage(); if (f) await addFile(f.bytes, f.name ?? 'photo'); } catch (e) { setError((e as Error).message); } };

  const patch = (id: number, f: (p: Photo) => Photo) => setPhotos((a) => a.map((p) => (p.id === id ? f(p) : p)));

  // Recognise whenever geometry or calibration changes (cheap enough for the main thread: one 480×480 warp per photo).
  const sig = photos.map((p) => `${p.id}|${p.split}|${p.pts.map((q) => `${q.x.toFixed(3)},${q.y.toFixed(3)}`).join(';')}`).join('#') + `|${ex.coarse.length}/${ex.shape.length}`;
  useEffect(() => {
    const t = setTimeout(() => {
      setPhotos((a) => a.map((p) => {
        try { return { ...p, rec: recognizePhoto(p.img, toBoard(p.split, p.pts), ex) }; } catch { return { ...p, rec: null }; }
      }));
    }, 120);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  const fused = useMemo(() => {
    const views = photos.filter((p) => p.rec).map((p) => ({ squares: rotateLabels(p.rec!.squares, p.rot), quality: p.rec!.viewQuality }));
    return views.length ? fusePhotos(views) : null;
  }, [photos]);
  const labels: string[] = useMemo(() => (fused ?? Array.from({ length: 64 }, (_, i) => ({ label: '?', index: i }))).map((f, i) => over.get(i) ?? f.label), [fused, over]);
  const unknown = labels.filter((l) => l === '?' || l.startsWith('?')).length;
  const placement: Placement = labels.map((l) => (l === 'e' || l.startsWith('?') ? null : l));
  const kings = (c: string) => labels.filter((l) => l === c).length;
  const problems: string[] = [];
  if (unknown) problems.push(`${unknown} ${L.unknown}`);
  if (kings('K') !== 1 || kings('k') !== 1) problems.push('Need exactly one white and one black king');
  if (labels.some((l, i) => (l === 'P' || l === 'p') && (i < 8 || i >= 56))) problems.push('Pawn on first/last rank');
  const fen = buildFen(placement, { turn, castling: plausibleCastling(placement) });

  const setPiece = (p: string) => { if (sel !== null) setOver((m) => new Map(m).set(sel, p)); };
  const act = photos[active];

  const calibrateStart = () => {
    if (!act?.rec) return;
    // White is at the bottom after rotating: undo the rotation so the labels line up with this photo's own square order.
    const labelsStart = rotateLabels(Array.from({ length: 64 }, (_, i) => startLabel(i)), (4 - act.rot) % 4);
    const learned = learnPhoto(ex, act.rec.features, labelsStart);
    setEx(learned); savePhotoExemplars(learned); toast(d, 'good', L.calibDone);
  };
  const saveCorrections = () => {
    if (unknown) return;
    let cur = ex;
    for (const p of photos) if (p.rec) cur = learnPhoto(cur, p.rec.features, rotateLabels(labels, (4 - p.rot) % 4));
    setEx(cur); savePhotoExemplars(cur); setOver(new Map()); toast(d, 'good', L.calibDone);
  };
  const reset = () => { clearPhotoExemplars(); setEx(loadPhotoExemplars()); };

  const analyse = async () => {
    const err = await loadFen(d, fen, 'screenshot', 'Foto papan');
    if (err) { toast(d, 'bad', err); return; }
    d({ type: 'orientation', value: 'white' });
    close();
  };

  return (
    <Modal title={L.title} onClose={close} wide footer={<>
      <button className="btn" onClick={close}>{L.cancel}</button>
      <button className="btn btn-primary" disabled={problems.length > 0} onClick={analyse} data-testid="photo-analyse">{L.analyse}</button>
    </>}>
      <p className="mb-3 text-xs text-mute">{L.hint}</p>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)]">
        <div>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            {photos.map((p, i) => (
              <button key={p.id} className={`btn ${i === active ? '!border-accent' : ''}`} onClick={() => setActive(i)}>{i + 1}. {p.name.slice(0, 14)}</button>
            ))}
            <button className="btn btn-primary" onClick={choose} data-testid="photo-add"><Icon name="upload" size={14} />{L.add}</button>
          </div>
          {!act && <div className="grid h-64 place-items-center rounded-xl border-2 border-dashed border-line text-sm text-mute">{L.add}</div>}
          {act && (
            <>
              <Corners photo={act} onChange={(pts) => patch(act.id, (p) => ({ ...p, pts }))} />
              <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
                <label className="flex items-center gap-1"><input type="checkbox" checked={act.split} onChange={(e) => patch(act.id, (p) => ({ ...p, split: e.target.checked, pts: e.target.checked ? DEFAULT_SPLIT : DEFAULT_QUAD }))} />{L.fold}</label>
                <button className="btn" onClick={() => patch(act.id, (p) => ({ ...p, rot: (p.rot + 1) % 4 }))} data-testid="photo-rotate"><Icon name="refresh" size={14} />{L.turn} ({act.rot * 90}°)</button>
                <button className="btn" onClick={() => { setPhotos((a) => a.filter((p) => p.id !== act.id)); setActive(0); }}>{L.remove}</button>
              </div>
              {act.rec && <p className="mt-1 text-xs text-mute">{L.quality}: {(act.rec.viewQuality * 100).toFixed(0)}%{act.rec.viewQuality < 0.4 && <span className="text-warn"> — {L.low}</span>}</p>}
            </>
          )}
          {error && <p className="mt-2 text-sm text-bad">{error}</p>}
        </div>

        <div>
          <h3 className="mb-1 text-sm font-semibold">{L.review}</h3>
          <p className="mb-2 text-xs text-mute">{L.white}</p>
          <div className="grid aspect-square w-full grid-cols-8 overflow-hidden rounded-lg ring-1 ring-line" role="grid" data-testid="photo-grid">
            {labels.map((l, i) => {
              const light = (Math.floor(i / 8) + (i % 8)) % 2 === 0;
              const piece = l === 'e' || l.startsWith('?') ? null : l;
              return (
                <button key={i} onClick={() => setSel(i)} data-testid={`ph-${i}`} data-piece={piece ?? ''} aria-selected={sel === i}
                  className={`relative aspect-square p-[2px] ${light ? 'bg-[#eeeed2]' : 'bg-[#769656]'} ${l.startsWith('?') ? 'outline outline-2 -outline-offset-2 outline-warn' : ''} ${sel === i ? 'ring-2 ring-inset ring-accent' : ''}`}>
                  {piece && <PieceIcon piece={piece} />}
                  {l.startsWith('?') && <span className="absolute inset-0 grid place-items-center text-sm font-bold text-warn">{l === '?w' ? '○' : l === '?b' ? '●' : '?'}</span>}
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1">
            {PIECE_LETTERS.split('').map((p) => (
              <button key={p} className="btn !p-0.5 h-9 w-9" disabled={sel === null} onClick={() => setPiece(p)} aria-label={p}><PieceIcon piece={p} /></button>
            ))}
            <button className="btn h-9 !px-2 text-xs" disabled={sel === null} onClick={() => setPiece('e')}>∅</button>
            {sel !== null && <span className="ml-2 mono text-xs text-mute">{squareName(sel)}</span>}
          </div>
          <div className="mt-3 flex items-center gap-3 text-sm">
            <span className="text-mute">{L.turnLbl}</span>
            <label className="flex items-center gap-1"><input type="radio" checked={turn === 'w'} onChange={() => setTurn('w')} />W</label>
            <label className="flex items-center gap-1"><input type="radio" checked={turn === 'b'} onChange={() => setTurn('b')} />B</label>
          </div>
          <div className="mt-3 rounded-lg bg-panel2 p-3 text-xs">
            <div className="mono break-all selectable" data-testid="photo-fen">{fen}</div>
            {problems.map((m, i) => <p key={i} className="mt-1 text-bad">• {m}</p>)}
          </div>
          <div className="mt-3 rounded-lg border border-line p-3 text-xs">
            {ex.coarse.length === 0 && <p className="mb-2 text-warn">{L.calibNone}</p>}
            <div className="flex flex-wrap gap-2">
              <button className="btn" disabled={!act?.rec} onClick={calibrateStart} data-testid="photo-calib-start"><Icon name="sparkle" size={14} />{L.calibStart}</button>
              <button className="btn" disabled={unknown > 0 || !photos.length} onClick={saveCorrections} data-testid="photo-calib-save">{L.calibSave}</button>
              <button className="btn" onClick={reset}>{L.calibReset}</button>
            </div>
            <p className="mt-2 text-faint">{L.honest}</p>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function startLabel(i: number): string {
  const back = 'rnbqkbnr', r = Math.floor(i / 8), c = i % 8;
  if (r === 0) return back[c];
  if (r === 1) return 'p';
  if (r === 6) return 'P';
  if (r === 7) return back[c].toUpperCase();
  return 'e';
}

/** Photo with draggable corner handles. Coordinates are normalised so they survive resizing. */
function Corners({ photo, onChange }: { photo: Photo; onChange: (p: Handles) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<number | null>(null);
  const pts = photo.pts;
  const pos = (e: RPointerEvent) => {
    const b = box.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), y: Math.min(1, Math.max(0, (e.clientY - b.top) / b.height)) };
  };
  const poly = photo.split ? [0, 1, 2, 5, 4, 3] : [0, 1, 2, 3];
  const W = photo.img.width, H = photo.img.height;
  return (
    <div ref={box} className="relative w-full touch-none select-none overflow-hidden rounded-lg ring-1 ring-line" style={{ aspectRatio: `${W} / ${H}` }} data-testid="photo-corners"
      onPointerMove={(e) => { if (drag.current !== null) { const p = pos(e); onChange(pts.map((q, i) => (i === drag.current ? p : q))); } }}
      onPointerUp={() => { drag.current = null; }}>
      <img src={photo.url} alt="" className="absolute inset-0 h-full w-full" draggable={false} />
      <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 1 1" preserveAspectRatio="none">
        <polygon points={poly.map((i) => `${pts[i].x},${pts[i].y}`).join(' ')} fill="rgba(62,166,107,.12)" stroke="rgb(62,166,107)" strokeWidth={0.003} vectorEffect="non-scaling-stroke" />
        {photo.split && <line x1={pts[1].x} y1={pts[1].y} x2={pts[4].x} y2={pts[4].y} stroke="rgb(62,166,107)" strokeWidth={0.002} vectorEffect="non-scaling-stroke" />}
      </svg>
      {pts.map((p, i) => (
        <div key={i} data-testid={`corner-${i}`} className="absolute h-6 w-6 -translate-x-1/2 -translate-y-1/2 cursor-grab rounded-full border-2 border-accent bg-bg/70"
          style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
          onPointerDown={(e) => { e.preventDefault(); (e.target as Element).setPointerCapture(e.pointerId); drag.current = i; }} />
      ))}
    </div>
  );
}
