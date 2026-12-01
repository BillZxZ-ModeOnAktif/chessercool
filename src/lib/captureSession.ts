import { browserName, checkFrameSize, fixHint, frameLooksBlank, parseCaptureError, type CaptureErrorCode } from '../../shared/capture';
import type { CaptureFrame, CaptureSource } from '../../shared/types';
import { interpretRecognition, type Interpretation } from '../../shared/vision/interpret';
import type { Rect, RGBAImage } from '../../shared/vision/image';
import type { RecognitionResult } from '../../shared/vision/recognize';
import { api } from './api';
import { decodeImage, imageToDataUrl } from './imageDecode';
import { vision } from './visionClient';

/** The picture is downscaled to this before recognition: full-resolution frames only cost time. */
export const CAPTURE_MAX_SIDE = 1600;

export type CheckState = 'pass' | 'fail' | 'warn' | 'skip';
export interface CheckItem { id: 'source' | 'window' | 'access' | 'page' | 'size' | 'board'; label: string; state: CheckState; detail: string; fix?: string }

export interface Grabbed {
  frame: CaptureFrame;
  image: RGBAImage;
  rec: RecognitionResult | null;
  interp: Interpretation | null;
  previewUrl: string;
}

export class GrabFailure extends Error {
  constructor(readonly code: CaptureErrorCode, message: string) { super(message); }
}

/** Grab one frame of a window and decode it. Throws GrabFailure with a code the UI can act on. */
export async function grabFrame(sourceId: string, attested: boolean): Promise<{ frame: CaptureFrame; image: RGBAImage }> {
  let frame: CaptureFrame;
  try {
    frame = await api.capture.grab({ sourceId, attested });
  } catch (e) {
    const p = parseCaptureError(e);
    throw new GrabFailure(p.code, p.message);
  }
  let image: RGBAImage;
  try {
    image = await decodeImage(frame.bytes, CAPTURE_MAX_SIDE);
  } catch {
    throw new GrabFailure('failed', 'The captured picture could not be decoded.');
  }
  if (frameLooksBlank(image.data, image.width, image.height)) throw new GrabFailure('blank', 'The captured picture is blank.');
  return { frame, image };
}

export async function readBoard(image: RGBAImage, rect: Rect | null, orientation: 'auto' | 'white' | 'black'): Promise<{ rec: RecognitionResult; interp: Interpretation | null }> {
  let rec = await vision.recognize(image, rect ?? undefined);
  if ((rec.error || rec.squares.length !== 64) && rect) rec = await vision.recognize(image); // the window moved or was resized: search again
  const ok = !rec.error && rec.squares.length === 64 && !!rec.rect;
  return { rec, interp: ok ? interpretRecognition(rec, { orientation, turn: 'auto' }) : null };
}

/**
 * "Test capture": run every check that must pass before capturing starts, stopping at the first failure,
 * and say exactly what failed and how to fix it.
 */
export async function testCapture(src: CaptureSource | null, attested: boolean, orientation: 'auto' | 'white' | 'black'): Promise<{ checks: CheckItem[]; ok: boolean; grabbed?: Grabbed }> {
  const checks: CheckItem[] = [
    { id: 'source', label: 'Source exists', state: 'skip', detail: '' },
    { id: 'window', label: 'Source is a window (not a display)', state: 'skip', detail: '' },
    { id: 'access', label: 'Window is accessible', state: 'skip', detail: '' },
    { id: 'page', label: 'Page is an analysis or review page', state: 'skip', detail: '' },
    { id: 'size', label: 'Image size is valid', state: 'skip', detail: '' },
    { id: 'board', label: 'Board is detectable', state: 'skip', detail: '' },
  ];
  const set = (id: CheckItem['id'], state: CheckState, detail: string, fix?: string) => { const c = checks.find((x) => x.id === id)!; c.state = state; c.detail = detail; c.fix = fix; };
  const fail = () => ({ checks, ok: false as const });

  if (!src) { set('source', 'fail', 'No window is selected.', 'Pick the browser window that shows the analysis board.'); return fail(); }
  set('source', 'pass', src.name);
  if (src.kind !== 'window') { set('window', 'fail', 'This is a whole display.', fixHint('screen')); return fail(); }
  set('window', 'pass', src.browser ?? browserName(src.name) ?? 'Window');
  if (!attested) { set('access', 'fail', 'Confirmation missing.', 'Tick the confirmation that this is an analysis board or a finished game.'); return fail(); }

  let g: { frame: CaptureFrame; image: RGBAImage };
  try {
    g = await grabFrame(src.id, attested);
  } catch (e) {
    const f = e instanceof GrabFailure ? e : new GrabFailure('failed', (e as Error).message);
    if (f.code === 'guard') { set('access', 'pass', 'Reachable'); set('page', 'fail', f.message, fixHint('guard')); }
    else set('access', 'fail', f.message, fixHint(f.code));
    return fail();
  }
  set('access', 'pass', 'Frame received');
  set('page', 'pass', src.page || src.name);
  if (src.warning) set('page', 'warn', src.warning);
  const sz = checkFrameSize(g.frame.width, g.frame.height);
  if (!sz.ok) { set('size', 'fail', sz.detail, 'Make the browser window larger.'); return fail(); }
  set('size', 'pass', sz.detail);

  const { rec, interp } = await readBoard(g.image, null, orientation);
  const previewUrl = imageToDataUrl(g.image, 720);
  const grabbed: Grabbed = { frame: g.frame, image: g.image, rec, interp, previewUrl };
  if (!interp) {
    set('board', 'fail', rec.error ?? 'No board was found.', 'Show the full board without menus or pop-ups on top of it, then test again. You can also use Import screenshot to calibrate manually.');
    return { checks, ok: false, grabbed };
  }
  set('board', 'pass', `Board found${rec.rect ? ` (${Math.round(rec.rect.size)}px)` : ''}`);
  return { checks, ok: true, grabbed };
}
