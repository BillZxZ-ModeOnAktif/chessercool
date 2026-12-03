import { EMPTY_EXEMPLARS, type PhotoExemplars } from '../../shared/vision/photo/recognize';

const KEY = 'cva.photoExemplars';

/** Calibration of the user's own physical set. Plain JSON in localStorage → works in the desktop app and on the website. */
export function loadPhotoExemplars(): PhotoExemplars {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return EMPTY_EXEMPLARS;
    const v = JSON.parse(raw) as PhotoExemplars;
    return v && v.version === 1 && Array.isArray(v.coarse) && Array.isArray(v.shape) ? v : EMPTY_EXEMPLARS;
  } catch { return EMPTY_EXEMPLARS; }
}

export function savePhotoExemplars(ex: PhotoExemplars): void {
  try { localStorage.setItem(KEY, JSON.stringify(ex)); } catch { /* storage full or blocked: calibration just won't persist */ }
}

export function clearPhotoExemplars(): void {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}
