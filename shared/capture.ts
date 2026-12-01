/**
 * Pure helpers for Live Capture, shared by the main process (which enumerates and grabs sources) and the renderer
 * (which lists, validates and reports them). Nothing here touches Electron, so it is unit-tested directly.
 */

export type CaptureErrorCode = 'invalid' | 'screen' | 'gone' | 'minimized' | 'blank' | 'guard' | 'permission' | 'failed';

export class CaptureError extends Error {
  constructor(readonly code: CaptureErrorCode, message: string) {
    super(`[${code}] ${message}`);
    this.name = 'CaptureError';
  }
}

/** Electron wraps main-process errors as "Error invoking remote method 'x': Error: [code] message"; unwrap that. */
export function parseCaptureError(err: unknown): { code: CaptureErrorCode; message: string } {
  let m = err instanceof Error ? err.message : String(err);
  m = m.replace(/^Error invoking remote method '[^']*':\s*/, '').replace(/^(?:\w*Error):\s*/, '');
  const hit = /^\[(invalid|screen|gone|minimized|blank|guard|permission|failed)\]\s*(.*)$/s.exec(m);
  return hit ? { code: hit[1] as CaptureErrorCode, message: hit[2] } : { code: 'failed', message: m };
}

/** Electron source ids: `window:<hwnd>:<n>` for windows, `screen:<display>:<n>` for whole displays. */
export function parseSourceId(id: string): { kind: 'window' | 'screen'; native: string } | null {
  const m = /^(window|screen):(\d{1,20}):(\d{1,10})$/.exec(id);
  return m ? { kind: m[1] as 'window' | 'screen', native: `${m[2]}:${m[3]}` } : null;
}

// Chrome appends the profile name when several profiles exist ("Page - Google Chrome - Person 1"), so allow one trailing segment.
const BROWSER_TAIL = /(?:google chrome|chromium|microsoft\W{0,3}edge|mozilla firefox|firefox|brave|opera|vivaldi|\bchrome)(?:\s[-–—]\s[^-–—]{1,40})?\s*$/i;

/** True when a window title looks like a web browser window ("<page title> - Google Chrome"). */
export function isBrowserTitle(title: string): boolean {
  return BROWSER_TAIL.test(title.trim());
}

/** Which browser, for display ("Google Chrome"), or null. */
export function browserName(title: string): string | null {
  const m = BROWSER_TAIL.exec(title.trim());
  if (!m) return null;
  const s = m[0].replace(/\s[-–—]\s[^-–—]{1,40}\s*$/, '').trim();
  return /^chrome$/i.test(s) ? 'Google Chrome' : s.replace(/\W+$/, '');
}

/** The page title without the trailing browser name and profile ("Game Review - Chess.com - Profile 1 - Google Chrome" → "Game Review - Chess.com"). */
export function pageTitle(title: string): string {
  return title.replace(BROWSER_TAIL, '').replace(/\s[-–—]\s*$/, '').trim();
}

/** Non-blocking check that the page is Chess.com (the recogniser itself also works on other sites). */
export function mentionsChessCom(title: string): boolean {
  return /chess\.?com/i.test(title);
}

export interface FrameCheck { ok: boolean; detail: string }

/** A usable frame is at least 200 px on both sides (a board needs ~25 px squares) and not a flat/black image. */
export function checkFrameSize(width: number, height: number): FrameCheck {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) return { ok: false, detail: 'The frame has no pixels.' };
  if (width < 200 || height < 200) return { ok: false, detail: `The window is only ${width}×${height}px; enlarge the browser window (at least 200×200, ideally 800×600 or more).` };
  return { ok: true, detail: `${width}×${height}px` };
}

/** Standard deviation of luma over a sparse sample. Near-zero means a blank/black frame (minimised, protected or GPU-blocked window). */
export function frameLooksBlank(data: Uint8ClampedArray | Uint8Array, width: number, height: number): boolean {
  const n = width * height;
  if (n === 0 || data.length < n * 4) return true;
  const step = Math.max(1, Math.floor(n / 4000));
  let sum = 0, sum2 = 0, count = 0;
  for (let p = 0; p < n; p += step) {
    const i = p * 4;
    const y = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    sum += y; sum2 += y * y; count++;
  }
  const mean = sum / count;
  return Math.sqrt(Math.max(0, sum2 / count - mean * mean)) < 2;
}

/** User-facing "what failed and how to fix it" for each error code. */
export function fixHint(code: CaptureErrorCode): string {
  switch (code) {
    case 'gone': return 'The window was closed or Chrome was restarted. Press "Refresh sources" and pick the window again.';
    case 'minimized': return 'The window is minimised. Restore it (it may stay behind other windows, but must not be minimised) and try again.';
    case 'blank': return 'The captured picture is blank. Restore the window, and if it stays black turn off "Use graphics acceleration" in the browser settings or try another browser window.';
    case 'screen': return 'Whole displays are not supported. Pick the browser window itself.';
    case 'guard': return 'Open an analysis board or Game Review page in that browser tab and make it the active tab.';
    case 'permission': return 'Windows or the system denied screen access. Check Windows privacy settings for screen capture and restart the app.';
    case 'invalid': return 'The selected source is not valid. Press "Refresh sources" and select it again.';
    default: return 'Try "Refresh sources" and capture again. If it keeps failing, open the log folder from Settings and report the error.';
  }
}
