import { crop, lum, median, resizeArea, type RGBAImage } from '../image';
import type { WarpedBoard } from './warp';

/** Everything the photo recogniser measures on one square of the rectified board. */
export interface PhotoSquare {
  index: number;
  /** Feature vector for nearest-neighbour matching (HOG + luminance grid + core statistics). */
  vec: Float32Array;
  /** Mean gradient magnitude in the central part of the square: bare board is smooth, a piece is not. */
  clutter: number;
  /** Small exposure-independent vector: [clutter, darkShare, brightShare, squareIsDark] for occupancy + colour. */
  coarse: Float32Array;
  /** Share of core pixels that are dark / bright relative to this photo's board colours (so exposure does not matter). */
  darkShare: number;
  brightShare: number;
  /** Core luminance statistics relative to the bare board colour of this square colour (signed). */
  coreMean: number;
  coreP10: number;
  coreP90: number;
}

export interface BoardModel {
  /** Bare-board luminance of squares with (row+col) even / odd, from the square borders. Which of them is the light colour depends on the board. */
  evenLum: number;
  oddLum: number;
}

const WIN = 32;
const CELL = 8;
const BINS = 8;

function grayWindow(w: WarpedBoard, row: number, col: number, from: number, to: number): Float32Array {
  const { S, pad, image } = w;
  const x = (pad + col + from) * S, y = (pad + row + from) * S, size = (to - from) * S;
  const px = resizeArea(crop(image, x, y, size, size), WIN, WIN);
  const g = new Float32Array(WIN * WIN);
  for (let i = 0; i < WIN * WIN; i++) g[i] = lum(px.data[i * 4], px.data[i * 4 + 1], px.data[i * 4 + 2]);
  return g;
}

/** Bare-board brightness per colour, measured on thin strips inside each square (pieces rarely cover the whole border). */
export function boardModel(w: WarpedBoard): BoardModel {
  const { S, pad, image } = w;
  const even: number[] = [], odd: number[] = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const vals: number[] = [];
      const x0 = (pad + c) * S, y0 = (pad + r) * S, m = Math.max(2, Math.round(S * 0.12));
      for (let yy = 0; yy < S; yy++) {
        for (let xx = 0; xx < S; xx++) {
          if (xx >= m && xx < S - m && yy >= m && yy < S - m) continue;
          const i = ((y0 + yy) * image.width + x0 + xx) * 4;
          vals.push(lum(image.data[i], image.data[i + 1], image.data[i + 2]));
        }
      }
      (((r + c) % 2 === 0) ? even : odd).push(median(vals));
    }
  }
  // Strips next to a piece are contaminated; the median over 32 squares is robust to that.
  return { evenLum: median(even), oddLum: median(odd) };
}

function hog(g: Float32Array): Float32Array {
  const out = new Float32Array((WIN / CELL) * (WIN / CELL) * BINS);
  for (let y = 1; y < WIN - 1; y++) {
    for (let x = 1; x < WIN - 1; x++) {
      const gx = g[y * WIN + x + 1] - g[y * WIN + x - 1], gy = g[(y + 1) * WIN + x] - g[(y - 1) * WIN + x];
      const mag = Math.hypot(gx, gy);
      if (mag < 1e-4) continue;
      let ang = Math.atan2(gy, gx); if (ang < 0) ang += Math.PI; // unsigned orientation
      const bin = Math.min(BINS - 1, Math.floor((ang / Math.PI) * BINS));
      out[((Math.floor(y / CELL)) * (WIN / CELL) + Math.floor(x / CELL)) * BINS + bin] += mag;
    }
  }
  let n = 0; for (const v of out) n += v * v;
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < out.length; i++) out[i] = Math.sqrt(out[i] / n); // Hellinger-style
  return out;
}

export function squareFeatures(w: WarpedBoard, row: number, col: number, model: BoardModel): PhotoSquare {
  const index = row * 8 + col;
  const parityBg = (row + col) % 2 === 0 ? model.evenLum : model.oddLum;
  const win = grayWindow(w, row, col, -0.2, 1.2);       // piece plus the part that leans over its neighbours
  const core = grayWindow(w, row, col, 0.15, 0.85);       // what is certainly on this square
  // luminance grid relative to the bare board colour
  const grid = new Float32Array(16);
  for (let gy = 0; gy < 4; gy++) for (let gx = 0; gx < 4; gx++) {
    let s = 0;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) s += win[(gy * 8 + y) * WIN + gx * 8 + x];
    grid[gy * 4 + gx] = s / 64 - parityBg;
  }
  // core stats
  const cv = Array.from(core).sort((a, b) => a - b);
  const coreMean = cv.reduce((a, b) => a + b, 0) / cv.length - parityBg;
  const coreP10 = cv[Math.floor(cv.length * 0.1)] - parityBg;
  const coreP90 = cv[Math.floor(cv.length * 0.9)] - parityBg;
  let clutter = 0;
  for (let y = 1; y < WIN - 1; y++) for (let x = 1; x < WIN - 1; x++) {
    clutter += Math.hypot(core[y * WIN + x + 1] - core[y * WIN + x - 1], core[(y + 1) * WIN + x] - core[(y - 1) * WIN + x]);
  }
  clutter /= (WIN - 2) * (WIN - 2);
  const lo = Math.min(model.evenLum, model.oddLum), hi = Math.max(model.evenLum, model.oddLum), range = Math.max(0.1, hi - lo);
  const dkThr = lo + 0.3 * range, brThr = hi - 0.25 * range;
  let dk = 0, br = 0;
  for (const v of cv) { if (v < dkThr) dk++; if (v > brThr) br++; }
  const darkShare = dk / cv.length, brightShare = br / cv.length;
  const h = hog(win);
  const vec = new Float32Array(h.length + grid.length + 4);
  vec.set(h, 0);
  for (let i = 0; i < 16; i++) vec[h.length + i] = grid[i] * 1.5;
  vec[h.length + 16] = coreMean * 2; vec[h.length + 17] = coreP10 * 2; vec[h.length + 18] = coreP90 * 2;
  vec[h.length + 19] = (row + col) % 2 === 0 ? 0.3 : -0.3; // light/dark square
  const coarse = Float32Array.from([Math.min(clutter, 0.2) * 5, darkShare, brightShare, (row + col) % 2 === (model.evenLum < model.oddLum ? 0 : 1) ? 1 : 0]);
  return { index, vec, coarse, clutter, darkShare, brightShare, coreMean, coreP10, coreP90 };
}

export function extractAll(w: WarpedBoard): { model: BoardModel; squares: PhotoSquare[] } {
  const model = boardModel(w);
  const squares: PhotoSquare[] = [];
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) squares.push(squareFeatures(w, r, c, model));
  return { model, squares };
}

export type { RGBAImage };
