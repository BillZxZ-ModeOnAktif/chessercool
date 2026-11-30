import { colorDist, crop, lum, median, resizeArea, type RGB, type RGBAImage, type Rect } from './image';

/** Side of the square raster used for flood-fill analysis, and of the shape descriptor grid. */
export const WORK = 48;
export const GRID = 24;

export interface SquareFeatures {
  /** Image order: 0 = top-left square on screen. */
  index: number;
  /** Fraction of the square covered by the main silhouette. */
  area: number;
  /** Is there something piece-sized on this square (rather than empty, a dot, a label)? */
  isPiece: boolean;
  /** Soft silhouette on a GRID×GRID raster, shifted so the centroid is horizontally centred. */
  shape: Float32Array;
  /** Silhouette cropped to its bounding box and stretched to GRID×GRID (scale-invariant), plus width/height ratio. */
  norm: Float32Array;
  aspect: number;
  /** Median luminance (0..1) of the piece's inner fill. */
  fillLum: number;
  /** Background colour estimated from the square's border ring. */
  bg: RGB;
  /** True when the background differs from the board's plain light/dark colour (last-move / selection highlight). */
  tinted: boolean;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

export function squareRect(rect: Rect, row: number, col: number): { x: number; y: number; s: number } {
  const s = rect.size / 8;
  return { x: rect.x + col * s, y: rect.y + row * s, s };
}

/** Background-connected flood fill on a WORK×WORK raster. Returns a silhouette mask (1 = not background). */
function silhouette(pixels: RGBAImage, bg: RGB, tol: number): Uint8Array {
  const n = WORK;
  const isBg = new Uint8Array(n * n);
  for (let i = 0; i < n * n; i++) {
    const q = i * 4;
    const dr = pixels.data[q] - bg[0], dg = pixels.data[q + 1] - bg[1], db = pixels.data[q + 2] - bg[2];
    isBg[i] = Math.sqrt(dr * dr + dg * dg + db * db) < tol ? 1 : 0;
  }
  const reached = new Uint8Array(n * n);
  const stack: number[] = [];
  const seed = (x: number, y: number) => {
    const i = y * n + x;
    if (isBg[i] && !reached[i]) { reached[i] = 1; stack.push(i); }
  };
  for (let k = 0; k < n; k++) { seed(k, 0); seed(k, n - 1); seed(0, k); seed(n - 1, k); }
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % n, y = (i / n) | 0;
    if (x > 0) seed(x - 1, y);
    if (x < n - 1) seed(x + 1, y);
    if (y > 0) seed(x, y - 1);
    if (y < n - 1) seed(x, y + 1);
  }
  const sil = new Uint8Array(n * n);
  for (let i = 0; i < n * n; i++) sil[i] = reached[i] ? 0 : 1;
  return sil;
}

/** Keep the biggest connected blob (plus blobs ≥ 30% of it). Removes coordinate labels and stray marks. */
function keepMainBlobs(mask: Uint8Array): Uint8Array {
  const n = WORK;
  const label = new Int32Array(n * n).fill(-1);
  const sizes: number[] = [];
  for (let i = 0; i < n * n; i++) {
    if (!mask[i] || label[i] >= 0) continue;
    const id = sizes.length;
    let count = 0;
    const st = [i];
    label[i] = id;
    while (st.length) {
      const p = st.pop()!;
      count++;
      const x = p % n, y = (p / n) | 0;
      const nb = [x > 0 ? p - 1 : -1, x < n - 1 ? p + 1 : -1, y > 0 ? p - n : -1, y < n - 1 ? p + n : -1];
      for (const q of nb) if (q >= 0 && mask[q] && label[q] < 0) { label[q] = id; st.push(q); }
    }
    sizes.push(count);
  }
  const max = Math.max(0, ...sizes);
  const out = new Uint8Array(n * n);
  for (let i = 0; i < n * n; i++) if (label[i] >= 0 && sizes[label[i]] >= Math.max(8, max * 0.3)) out[i] = 1;
  return out;
}

export function extractSquare(
  img: RGBAImage,
  rect: Rect,
  row: number,
  col: number,
  board: { light: RGB; dark: RGB },
): SquareFeatures {
  const { x, y, s } = squareRect(rect, row, col);
  const px = resizeArea(crop(img, x, y, s, s), WORK, WORK);
  const d = px.data;
  const index = row * 8 + col;

  // Border ring (3 px of the 48 raster) → per-channel median = local background, immune to highlights.
  const ring: number[][] = [[], [], []];
  for (let i = 0; i < WORK; i++) {
    for (let j = 0; j < WORK; j++) {
      if (i >= 3 && i < WORK - 3 && j >= 3 && j < WORK - 3) continue;
      const q = (i * WORK + j) * 4;
      ring[0].push(d[q]); ring[1].push(d[q + 1]); ring[2].push(d[q + 2]);
    }
  }
  const bg: RGB = [median(ring[0]), median(ring[1]), median(ring[2])];
  const expected = (row + col) % 2 === 0 ? board.light : board.dark;
  const inter = colorDist(board.light, board.dark);
  const tinted = colorDist(bg, expected) > Math.max(10, inter * 0.12);

  const tol = Math.max(26, inter * 0.28);
  const rawSil = silhouette(px, bg, tol);
  // Pieces never touch the outermost pixels of their square; anything there is anti-aliasing from the neighbouring squares.
  const FRAME = 2;
  for (let i = 0; i < WORK; i++) {
    for (let j = 0; j < WORK; j++) {
      if (i < FRAME || j < FRAME || i >= WORK - FRAME || j >= WORK - FRAME) rawSil[i * WORK + j] = 0;
    }
  }
  const sil = keepMainBlobs(rawSil);

  let area = 0, x0 = WORK, y0 = WORK, x1 = -1, y1 = -1, cx = 0;
  for (let i = 0; i < WORK; i++) {
    for (let j = 0; j < WORK; j++) {
      if (!sil[i * WORK + j]) continue;
      area++; cx += j;
      if (j < x0) x0 = j; if (j > x1) x1 = j; if (i < y0) y0 = i; if (i > y1) y1 = i;
    }
  }
  const total = WORK * WORK;
  const bbox = area ? { x0: x0 / WORK, y0: y0 / WORK, x1: (x1 + 1) / WORK, y1: (y1 + 1) / WORK } : { x0: 0, y0: 0, x1: 0, y1: 0 };
  const bw = bbox.x1 - bbox.x0, bh = bbox.y1 - bbox.y0;
  const isPiece = area / total >= 0.11 && bh >= 0.45 && bw >= 0.3;

  // Shape descriptor: 2x2 average to GRID, centroid-centred horizontally.
  const shape = new Float32Array(GRID * GRID);
  if (area) {
    const shift = Math.round(GRID / 2 - (cx / area / WORK) * GRID);
    for (let i = 0; i < GRID; i++) {
      for (let j = 0; j < GRID; j++) {
        const v = (sil[2 * i * WORK + 2 * j] + sil[2 * i * WORK + 2 * j + 1] + sil[(2 * i + 1) * WORK + 2 * j] + sil[(2 * i + 1) * WORK + 2 * j + 1]) / 4;
        const jj = j + shift;
        if (jj >= 0 && jj < GRID) shape[i * GRID + jj] = v;
      }
    }
  }

  // Scale-invariant descriptor: bounding box stretched to GRID×GRID (area sampling).
  const norm = new Float32Array(GRID * GRID);
  let aspect = 1;
  if (area) {
    const bwp = x1 - x0 + 1, bhp = y1 - y0 + 1;
    aspect = bwp / bhp;
    for (let i = 0; i < GRID; i++) {
      const ya = y0 + (i * bhp) / GRID, yb = y0 + ((i + 1) * bhp) / GRID;
      for (let j = 0; j < GRID; j++) {
        const xa = x0 + (j * bwp) / GRID, xb = x0 + ((j + 1) * bwp) / GRID;
        let sum = 0, cnt = 0;
        for (let yy = Math.floor(ya); yy < Math.max(Math.floor(ya) + 1, Math.ceil(yb)); yy++) {
          for (let xx = Math.floor(xa); xx < Math.max(Math.floor(xa) + 1, Math.ceil(xb)); xx++) {
            if (yy < WORK && xx < WORK) { sum += sil[yy * WORK + xx]; cnt++; }
          }
        }
        norm[i * GRID + j] = cnt ? sum / cnt : 0;
      }
    }
  }

  // Inner fill luminance: silhouette pixels away from the outline.
  const inner: number[] = [];
  const erode = (r: number) => {
    inner.length = 0;
    for (let i = r; i < WORK - r; i++) {
      for (let j = r; j < WORK - r; j++) {
        let all = true;
        for (let a = -r; a <= r && all; a++) for (let b = -r; b <= r; b++) if (!sil[(i + a) * WORK + j + b]) { all = false; break; }
        if (all) { const q = (i * WORK + j) * 4; inner.push(lum(d[q], d[q + 1], d[q + 2])); }
      }
    }
  };
  let fillLum = 0.5;
  if (isPiece) {
    erode(3);
    if (inner.length < 12) erode(2);
    if (inner.length < 6) erode(1);
    if (inner.length < 4) {
      inner.length = 0;
      for (let i = 0; i < total; i++) if (sil[i]) inner.push(lum(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]));
    }
    fillLum = median(inner);
  }
  return { index, area: area / total, isPiece, shape, norm, aspect, fillLum, bg, tinted, bbox };
}
