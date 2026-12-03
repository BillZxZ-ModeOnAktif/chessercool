import type { RGBAImage } from '../image';

export interface Pt { x: number; y: number }

/**
 * Board geometry of a photographed board, in image pixels.
 * - `quad`: the four outer corners of the 8×8 playing area (TL, TR, BR, BL) as seen on screen.
 * - `split`: folding boards bend at the middle; give the two halves their own quads (left = columns 0–3, right = columns 4–7).
 *   Both halves share the middle edge: left.TR = right.TL and left.BR = right.BL.
 */
export type BoardQuads =
  | { kind: 'quad'; quad: [Pt, Pt, Pt, Pt] }
  | { kind: 'split'; left: [Pt, Pt, Pt, Pt]; right: [Pt, Pt, Pt, Pt] };

/** Solve the 3×3 homography (h33 = 1) mapping the four `src` points onto the four `dst` points. */
export function solveHomography(src: Pt[], dst: Pt[]): number[] {
  const A: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i], { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  // Gaussian elimination with partial pivoting on the 8×9 augmented system.
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-12) throw new Error('Degenerate corner selection');
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k];
    }
  }
  const h = A.map((row, i) => row[8] / row[i]);
  return [...h, 1];
}

export function applyH(h: number[], p: Pt): Pt {
  const w = h[6] * p.x + h[7] * p.y + h[8];
  return { x: (h[0] * p.x + h[1] * p.y + h[2]) / w, y: (h[3] * p.x + h[4] * p.y + h[5]) / w };
}

function bilinear(img: RGBAImage, x: number, y: number, out: Uint8ClampedArray, o: number): void {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  if (x0 < 0 || y0 < 0 || x0 >= img.width - 1 || y0 >= img.height - 1) {
    const cx = Math.min(img.width - 1, Math.max(0, Math.round(x))), cy = Math.min(img.height - 1, Math.max(0, Math.round(y)));
    const i = (cy * img.width + cx) * 4;
    out[o] = img.data[i]; out[o + 1] = img.data[i + 1]; out[o + 2] = img.data[i + 2]; out[o + 3] = 255;
    return;
  }
  const fx = x - x0, fy = y - y0;
  const i00 = (y0 * img.width + x0) * 4, i10 = i00 + 4, i01 = i00 + img.width * 4, i11 = i01 + 4;
  for (let c = 0; c < 3; c++) {
    out[o + c] = img.data[i00 + c] * (1 - fx) * (1 - fy) + img.data[i10 + c] * fx * (1 - fy) + img.data[i01 + c] * (1 - fx) * fy + img.data[i11 + c] * fx * fy;
  }
  out[o + 3] = 255;
}

export interface WarpedBoard {
  /** (8 + 2·pad)·S square image; square (row, col) starts at ((pad+col)·S, (pad+row)·S). Row 0 / col 0 = top-left on screen. */
  image: RGBAImage;
  S: number;
  pad: number;
}

/**
 * Rectify the board to a top-down view. The surroundings of the board (`pad` squares on every side) are included because
 * real pieces are tall and lean outside the square they stand on.
 */
export function warpBoard(img: RGBAImage, board: BoardQuads, S = 48, pad = 1): WarpedBoard {
  const N = 8 + 2 * pad, size = N * S;
  const out = new Uint8ClampedArray(size * size * 4);
  // Each region: a homography from board-unit coordinates (0..8 or 0..4 by 0..8) to image pixels.
  const unit = (w: number): Pt[] => [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: 8 }, { x: 0, y: 8 }];
  const regions: Array<{ h: number[]; cols: [number, number]; xOff: number }> = board.kind === 'quad'
    ? [{ h: solveHomography(unit(8), board.quad), cols: [-pad, 8 + pad], xOff: 0 }]
    : [
        { h: solveHomography(unit(4), board.left), cols: [-pad, 4], xOff: 0 },
        { h: solveHomography(unit(4), board.right), cols: [4, 8 + pad], xOff: 4 },
      ];
  for (const reg of regions) {
    for (let py = 0; py < size; py++) {
      const by = py / S - pad;
      for (let px = Math.round((reg.cols[0] + pad) * S); px < Math.round((reg.cols[1] + pad) * S); px++) {
        const bx = px / S - pad - reg.xOff;
        const p = applyH(reg.h, { x: bx, y: by });
        bilinear(img, p.x, p.y, out, (py * size + px) * 4);
      }
    }
  }
  return { image: { width: size, height: size, data: out }, S, pad };
}

/** Rotate the grid by quarter turns (clockwise) or mirror it, so any viewing direction maps onto white-at-bottom order. */
export function orientIndex(index: number, quarterTurns: 0 | 1 | 2 | 3): number {
  let r = Math.floor(index / 8), c = index % 8;
  for (let t = 0; t < quarterTurns; t++) { const nr = c, nc = 7 - r; r = nr; c = nc; }
  return r * 8 + c;
}
