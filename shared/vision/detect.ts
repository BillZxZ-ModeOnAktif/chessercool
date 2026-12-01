import { boxSum, colorDist, integral, lum, resizeArea, type RGB, type RGBAImage, type Rect } from './image';

export interface BoardDetection {
  rect: Rect;
  /** Colour of the light squares (a8/h1 side) and dark squares. */
  light: RGB;
  dark: RGB;
  /** 0..1 — how well an 8x8 two-colour grid fits the rectangle. */
  confidence: number;
}

/** Mean colour of the four corners of every square → how well a 2-colour grid fits `rect`. */
export function gridScore(img: RGBAImage, rect: Rect): { score: number; light: RGB; dark: RGB } {
  const cell = rect.size / 8;
  if (cell < 6 || rect.x < 0 || rect.y < 0 || rect.x + rect.size > img.width + 0.5 || rect.y + rect.size > img.height + 0.5) {
    return { score: 0, light: [0, 0, 0], dark: [0, 0, 0] };
  }
  const inset = Math.max(1, cell * 0.1);
  const ps = Math.max(2, cell * 0.16);
  const sq: RGB[] = [];
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const x0 = rect.x + f * cell, y0 = rect.y + r * cell;
      const patches: RGB[] = [];
      for (const [px, py] of [[x0 + inset, y0 + inset], [x0 + cell - inset - ps, y0 + inset], [x0 + inset, y0 + cell - inset - ps], [x0 + cell - inset - ps, y0 + cell - inset - ps]]) {
        let rr = 0, gg = 0, bb = 0, n = 0;
        for (let y = Math.floor(py); y < Math.floor(py + ps); y++) {
          for (let x = Math.floor(px); x < Math.floor(px + ps); x++) {
            if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue;
            const i = (y * img.width + x) * 4;
            rr += img.data[i]; gg += img.data[i + 1]; bb += img.data[i + 2]; n++;
          }
        }
        if (n) patches.push([rr / n, gg / n, bb / n]);
      }
      if (patches.length < 3) return { score: 0, light: [0, 0, 0], dark: [0, 0, 0] };
      const med = (k: 0 | 1 | 2) => {
        const v = patches.map((p) => p[k]).sort((a, b) => a - b);
        return (v[Math.floor((v.length - 1) / 2)] + v[Math.ceil((v.length - 1) / 2)]) / 2;
      };
      sq.push([med(0), med(1), med(2)]);
    }
  }
  const mean = (cls: number): RGB => {
    let r = 0, g = 0, b = 0, n = 0;
    sq.forEach((c, i) => {
      if (((i >> 3) + (i & 7)) % 2 === cls) { r += c[0]; g += c[1]; b += c[2]; n++; }
    });
    return [r / n, g / n, b / n];
  };
  const light = mean(0), dark = mean(1);
  const inter = colorDist(light, dark);
  if (inter < 10) return { score: 0, light, dark };
  let intra = 0;
  sq.forEach((c, i) => { intra += colorDist(c, ((i >> 3) + (i & 7)) % 2 === 0 ? light : dark); });
  intra /= 64;
  const patchScore = Math.max(0, 1 - (2 * intra) / inter);
  // Grid-line sharpness: colours just either side of every internal cell boundary must differ (localises the grid to ~1px).
  const off = Math.max(1.2, cell * 0.014);
  const at = (x: number, y: number): RGB => {
    const xi = Math.min(img.width - 1, Math.max(0, Math.round(x))), yi = Math.min(img.height - 1, Math.max(0, Math.round(y)));
    const i = (yi * img.width + xi) * 4;
    return [img.data[i], img.data[i + 1], img.data[i + 2]];
  };
  let edgeSum = 0, edgeN = 0;
  for (let k = 1; k < 8; k++) {
    for (let m = 0; m < 8; m++) {
      for (const t of [0.12, 0.88]) {
        const gx = rect.x + k * cell, gy = rect.y + k * cell;
        edgeSum += Math.min(1, colorDist(at(gx - off, rect.y + (m + t) * cell), at(gx + off, rect.y + (m + t) * cell)) / (inter * 0.8));
        edgeSum += Math.min(1, colorDist(at(rect.x + (m + t) * cell, gy - off), at(rect.x + (m + t) * cell, gy + off)) / (inter * 0.8));
        edgeN += 2;
      }
    }
  }
  const edgeScore = edgeSum / edgeN;
  let score = patchScore * 0.5 + edgeScore * 0.5;
  // a8 must be the light square in every standard theme.
  if (lum(...light) < lum(...dark)) score *= 0.25;
  return { score, light, dark };
}

interface Bucket { n: number; r: number; g: number; b: number }

function topColors(img: RGBAImage): RGB[] {
  const map = new Map<number, Bucket>();
  const d = img.data;
  const total = img.width * img.height;
  for (let i = 0; i < d.length; i += 4) {
    const k = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4);
    const b = map.get(k);
    if (b) { b.n++; b.r += d[i]; b.g += d[i + 1]; b.b += d[i + 2]; } else map.set(k, { n: 1, r: d[i], g: d[i + 1], b: d[i + 2] });
  }
  const list = [...map.values()].filter((b) => b.n / total > 0.004).sort((a, b) => b.n - a.n).slice(0, 28);
  const merged: Array<{ n: number; c: RGB }> = [];
  for (const b of list) {
    const c: RGB = [b.r / b.n, b.g / b.n, b.b / b.n];
    const near = merged.find((m) => colorDist(m.c, c) < 16);
    if (near) {
      const t = near.n + b.n;
      near.c = [(near.c[0] * near.n + c[0] * b.n) / t, (near.c[1] * near.n + c[1] * b.n) / t, (near.c[2] * near.n + c[2] * b.n) / t];
      near.n = t;
    } else merged.push({ n: b.n, c });
  }
  return merged.sort((a, b) => b.n - a.n).slice(0, 14).map((m) => m.c);
}

/**
 * Does the window look like an 8x8 chequerboard of the colour pair (A,B)? Cells are classified by their dominant colour and
 * the two colours must alternate. This rejects big windows that merely contain a page background plus some board squares
 * (a dark page background and a dark square form a "balanced pair" on their own). Cells covered by pieces are unknown and skipped.
 */
function looksLikeChequerboard(iiA: Uint32Array, iiB: Uint32Array, w: number, x: number, y: number, s: number): boolean {
  const cs = s / 8;
  const side = Math.max(2, Math.floor(cs));
  const area = side * side;
  // Visit the cells from the middle outwards in a fixed order, fix the colour/parity assignment from the first classified
  // cell, and give up as soon as the disagreeing cells exceed about 10% of the classified ones (most wrong windows fail within a few cells).
  let known = 0, bad = 0, assign = -1;
  for (let n = 0; n < 64; n++) {
    const k = (n * 37) % 64; // 37 is coprime with 64: a scattered but complete visiting order
    const r = k >> 3, c = k & 7;
    const cx = x + Math.round(c * cs), cy = y + Math.round(r * cs);
    const a = boxSum(iiA, w, cx, cy, side) / area, b = boxSum(iiB, w, cx, cy, side) / area;
    const cls = a >= 0.45 && a > b ? 0 : b >= 0.45 && b > a ? 1 : -1;
    if (cls < 0) continue;
    const parity = (r + c) & 1;
    if (assign < 0) assign = cls ^ parity;
    known++;
    if ((cls ^ parity) !== assign && ++bad > 1 + known * 0.1) return false;
  }
  return known >= 24 && bad / known <= 0.1;
}

/**
 * Find an axis-aligned 8x8 chessboard in a screenshot. Works for any flat or lightly-textured two-colour theme:
 * it looks for the largest roughly-square window dominated by two balanced colours, then snaps it to the grid.
 * Returns null when nothing board-like is found (the UI then offers manual calibration).
 */
export function detectBoard(full: RGBAImage): BoardDetection | null {
  const maxDim = 640;
  const scale = Math.max(1, Math.max(full.width, full.height) / maxDim);
  const img = scale > 1 ? resizeArea(full, Math.round(full.width / scale), Math.round(full.height / scale)) : full;
  const w = img.width, h = img.height;
  if (Math.min(w, h) < 40) return null;

  const colors = topColors(img);
  let best: { x: number; y: number; s: number; score: number; pair: [RGB, RGB] } | null = null;

  for (let i = 0; i < colors.length; i++) {
    for (let j = i + 1; j < colors.length; j++) {
      const A = colors[i], B = colors[j];
      const dist = colorDist(A, B);
      const ld = Math.abs(lum(...A) - lum(...B));
      if (dist < 22 || ld < 0.02 || ld > 0.7) continue;
      const tol = Math.min(26, dist / 2.3);
      const tol2 = tol * tol;
      const mA = new Uint8Array(w * h), mB = new Uint8Array(w * h), mO = new Uint8Array(w * h);
      const d = img.data;
      for (let p = 0, q = 0; p < w * h; p++, q += 4) {
        const r = d[q], g = d[q + 1], b = d[q + 2];
        const ar = r - A[0], ag = g - A[1], ab = b - A[2];
        if (ar * ar + ag * ag + ab * ab < tol2) { mA[p] = 1; mO[p] = 1; continue; }
        const br = r - B[0], bg = g - B[1], bb = b - B[2];
        if (br * br + bg * bg + bb * bb < tol2) { mB[p] = 1; mO[p] = 1; }
      }
      const iiA = integral(mA, w, h), iiB = integral(mB, w, h), iiO = integral(mO, w, h);
      const minS = Math.max(40, Math.floor(Math.min(w, h) * 0.2));
      for (const thr of [0.7, 0.55]) {
        let found: { x: number; y: number; s: number; d: number } | null = null;
        for (let s = Math.min(w, h); s >= minS; s -= 3) {
          const area = s * s;
          let bestD = 0, bx = 0, by = 0;
          for (let y = 0; y + s <= h; y += 2) {
            for (let x = 0; x + s <= w; x += 2) {
              const dens = boxSum(iiO, w, x, y, s) / area;
              if (dens < thr || dens <= bestD) continue;
              const dA = boxSum(iiA, w, x, y, s) / area, dB = boxSum(iiB, w, x, y, s) / area;
              if (Math.min(dA, dB) < 0.22 || Math.max(dA, dB) / Math.max(1e-6, Math.min(dA, dB)) > 3) continue;
              if (!looksLikeChequerboard(iiA, iiB, w, x, y, s)) continue;
              bestD = dens; bx = x; by = y;
            }
          }
          // Keep the best-scoring size, not the first (largest) one: a window with margin around the board also passes the density test.
          if (bestD > 0 && (!found || s * bestD > found.s * found.d)) found = { x: bx, y: by, s, d: bestD };
        }
        if (found) {
          const sc = found.s * found.d;
          if (!best || sc > best.score) best = { x: found.x, y: found.y, s: found.s, score: sc, pair: [A, B] };
          break;
        }
      }
    }
  }
  if (!best) return null;

  // Snap the coarse window to the 8x8 grid: search shifts/sizes around it at reduced resolution, then refine at full size.
  const snapped = searchGrid(img, { x: best.x, y: best.y, size: best.s }, 0.2, 5);
  const fine = searchGrid(img, snapped, 0.05, 5);
  const rect: Rect = snapToGridLines(full, { x: fine.x * scale, y: fine.y * scale, size: fine.size * scale });
  return refineBoard(full, rect, 0.006);
}

/** 1-D gaussian blur. */
function blur(a: Float64Array, sigma: number): Float64Array {
  const r = Math.ceil(sigma * 3);
  const k: number[] = [];
  let sum = 0;
  for (let i = -r; i <= r; i++) { const v = Math.exp(-(i * i) / (2 * sigma * sigma)); k.push(v); sum += v; }
  const out = new Float64Array(a.length);
  for (let i = 0; i < a.length; i++) {
    let acc = 0;
    for (let j = -r; j <= r; j++) { const q = i + j; if (q >= 0 && q < a.length) acc += a[q] * k[j + r]; }
    out[i] = acc / sum;
  }
  return out;
}

/** Best (start, length) such that 9 equally spaced lines (an 8-cell axis) sit on peaks of `profile` (index 0 ↔ coordinate `origin`). */
function alignAxis(profile: Float64Array, origin: number, start: number, length: number, span: number): { start: number; length: number } {
  const S = blur(profile, 1.6);
  const at = (c: number) => {
    const f = c - origin;
    const i = Math.floor(f);
    if (i < 0 || i + 1 >= S.length) return 0;
    const t = f - i;
    return S[i] * (1 - t) + S[i + 1] * t;
  };
  let best = { start, length, score: -1 };
  const lo = -span * length, hi = span * length;
  for (let ds = lo; ds <= hi; ds += 0.5) {
    for (let dl = lo; dl <= hi; dl += 0.5) {
      const L = length + dl, st = start + ds;
      let sc = 0;
      for (let k = 0; k <= 8; k++) sc += at(st + (k * L) / 8);
      if (sc > best.score) best = { start: st, length: L, score: sc };
    }
  }
  return best;
}

/** Re-estimate the board rectangle from the strongest colour edges so the 9 grid lines sit exactly on cell boundaries. */
export function snapToGridLines(img: RGBAImage, rect: Rect): Rect {
  const pad = Math.round(rect.size * 0.1);
  const x0 = Math.max(1, Math.floor(rect.x - pad)), x1 = Math.min(img.width - 2, Math.ceil(rect.x + rect.size + pad));
  const y0 = Math.max(1, Math.floor(rect.y - pad)), y1 = Math.min(img.height - 2, Math.ceil(rect.y + rect.size + pad));
  const px = new Float64Array(x1 - x0 + 1), py = new Float64Array(y1 - y0 + 1);
  const d = img.data, W = img.width;
  const rowA = Math.max(y0, Math.floor(rect.y + rect.size * 0.04)), rowB = Math.min(y1, Math.ceil(rect.y + rect.size * 0.96));
  const colA = Math.max(x0, Math.floor(rect.x + rect.size * 0.04)), colB = Math.min(x1, Math.ceil(rect.x + rect.size * 0.96));
  const grad = (i: number, j: number) => Math.abs(d[i] - d[j]) + Math.abs(d[i + 1] - d[j + 1]) + Math.abs(d[i + 2] - d[j + 2]);
  for (let y = rowA; y <= rowB; y++) for (let x = x0; x <= x1; x++) px[x - x0] += grad((y * W + x + 1) * 4, (y * W + x - 1) * 4);
  for (let x = colA; x <= colB; x++) for (let y = y0; y <= y1; y++) py[y - y0] += grad(((y + 1) * W + x) * 4, ((y - 1) * W + x) * 4);
  const ax = alignAxis(px, x0, rect.x, rect.size, 0.06);
  const ay = alignAxis(py, y0, rect.y, rect.size, 0.06);
  const size = (ax.length + ay.length) / 2;
  // Gradient peaks sit on pixel centres; cell boundaries are on pixel edges, hence the +0.5.
  return { x: ax.start + 0.5 + (ax.length - size) / 2, y: ay.start + 0.5 + (ay.length - size) / 2, size };
}

/** Exhaustive (2*steps+1)^3 search of position/size around `start` (span = fraction of size). Returns the best-scoring rect. */
export function searchGrid(img: RGBAImage, start: Rect, span: number, steps: number): Rect {
  let best = start;
  let bestScore = gridScore(img, start).score;
  for (let i = -steps; i <= steps; i++) {
    for (let j = -steps; j <= steps; j++) {
      for (let k = -steps; k <= steps; k++) {
        const ds = (k / steps) * span * start.size;
        const cand: Rect = {
          x: start.x + (i / steps) * span * start.size - ds / 2,
          y: start.y + (j / steps) * span * start.size - ds / 2,
          size: start.size + ds,
        };
        const sc = gridScore(img, cand).score;
        if (sc > bestScore) { best = cand; bestScore = sc; }
      }
    }
  }
  return best;
}

/** Coordinate-descent search around `rect` that maximises the grid score at full resolution. */
export function refineBoard(img: RGBAImage, start: Rect, span = 0.06): BoardDetection | null {
  let cur = { ...start };
  let cur_score = gridScore(img, cur).score;
  let step = Math.max(1, Math.round(start.size * span * 0.5));
  for (let iter = 0; iter < 80 && step >= 0.5; iter++) {
    let improved = false;
    for (const dx of [-step, 0, step]) {
      for (const dy of [-step, 0, step]) {
        for (const ds of [-step, 0, step]) {
          if (!dx && !dy && !ds) continue;
          const cand: Rect = { x: cur.x + dx - ds / 2, y: cur.y + dy - ds / 2, size: cur.size + ds };
          const sc = gridScore(img, cand).score;
          if (sc > cur_score + 1e-4) { cur = cand; cur_score = sc; improved = true; }
        }
      }
    }
    if (!improved) step = step / 2;
  }
  const g = gridScore(img, cur);
  if (g.score < 0.5) return null;
  return {
    rect: { x: Math.round(cur.x * 2) / 2, y: Math.round(cur.y * 2) / 2, size: Math.round(cur.size * 2) / 2 },
    light: g.light.map(Math.round) as RGB,
    dark: g.dark.map(Math.round) as RGB,
    confidence: g.score,
  };
}
