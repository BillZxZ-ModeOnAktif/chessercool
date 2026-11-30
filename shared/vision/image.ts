/** Minimal RGBA image helpers. Pure TypeScript so the same code runs in the renderer, in Node and in tests. */

export interface RGBAImage {
  width: number;
  height: number;
  /** width*height*4 bytes, row-major RGBA. */
  data: Uint8ClampedArray | Uint8Array;
}

export interface Rect { x: number; y: number; size: number }
export type RGB = [number, number, number];

export function lum(r: number, g: number, b: number): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

export function colorDist(a: RGB, b: RGB): number {
  const dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

export function pixel(img: RGBAImage, x: number, y: number): RGB {
  const i = (y * img.width + x) * 4;
  return [img.data[i], img.data[i + 1], img.data[i + 2]];
}

/** Box-filter (area average) downscale to the given size. Alpha is composited onto white. */
export function resizeArea(img: RGBAImage, w: number, h: number): RGBAImage {
  const out = new Uint8ClampedArray(w * h * 4);
  const sx = img.width / w, sy = img.height / h;
  for (let y = 0; y < h; y++) {
    const y0 = y * sy, y1 = (y + 1) * sy;
    for (let x = 0; x < w; x++) {
      const x0 = x * sx, x1 = (x + 1) * sx;
      let r = 0, g = 0, b = 0, wsum = 0;
      for (let yy = Math.floor(y0); yy < Math.min(img.height, Math.ceil(y1)); yy++) {
        const wy = Math.min(yy + 1, y1) - Math.max(yy, y0);
        for (let xx = Math.floor(x0); xx < Math.min(img.width, Math.ceil(x1)); xx++) {
          const wx = Math.min(xx + 1, x1) - Math.max(xx, x0);
          const wgt = wx * wy;
          const i = (yy * img.width + xx) * 4;
          const a = img.data[i + 3] / 255;
          r += (img.data[i] * a + 255 * (1 - a)) * wgt;
          g += (img.data[i + 1] * a + 255 * (1 - a)) * wgt;
          b += (img.data[i + 2] * a + 255 * (1 - a)) * wgt;
          wsum += wgt;
        }
      }
      const o = (y * w + x) * 4;
      out[o] = r / (wsum || 1); out[o + 1] = g / (wsum || 1); out[o + 2] = b / (wsum || 1); out[o + 3] = 255;
    }
  }
  return { width: w, height: h, data: out };
}

/** Crop a rectangle (clamped to the image). */
export function crop(img: RGBAImage, x: number, y: number, w: number, h: number): RGBAImage {
  const x0 = Math.max(0, Math.round(x)), y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(img.width, Math.round(x + w)), y1 = Math.min(img.height, Math.round(y + h));
  const cw = Math.max(1, x1 - x0), ch = Math.max(1, y1 - y0);
  const out = new Uint8ClampedArray(cw * ch * 4);
  for (let yy = 0; yy < ch; yy++) {
    const si = ((y0 + yy) * img.width + x0) * 4;
    out.set(img.data.subarray(si, si + cw * 4), yy * cw * 4);
  }
  return { width: cw, height: ch, data: out };
}

export function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function meanColor(img: RGBAImage, x0: number, y0: number, x1: number, y1: number): RGB {
  let r = 0, g = 0, b = 0, n = 0;
  const xa = Math.max(0, Math.floor(x0)), ya = Math.max(0, Math.floor(y0));
  const xb = Math.min(img.width, Math.ceil(x1)), yb = Math.min(img.height, Math.ceil(y1));
  for (let y = ya; y < yb; y++) {
    for (let x = xa; x < xb; x++) {
      const i = (y * img.width + x) * 4;
      r += img.data[i]; g += img.data[i + 1]; b += img.data[i + 2]; n++;
    }
  }
  return n ? [r / n, g / n, b / n] : [0, 0, 0];
}

/** Summed-area table of a 0/1 mask. Size (w+1)*(h+1). */
export function integral(mask: Uint8Array, w: number, h: number): Uint32Array {
  const W = w + 1;
  const out = new Uint32Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += mask[y * w + x];
      out[(y + 1) * W + (x + 1)] = out[y * W + (x + 1)] + row;
    }
  }
  return out;
}

export function boxSum(ii: Uint32Array, w: number, x: number, y: number, s: number): number {
  const W = w + 1;
  return ii[(y + s) * W + (x + s)] - ii[y * W + (x + s)] - ii[(y + s) * W + x] + ii[y * W + x];
}
