import type { RGBAImage } from '../../shared/vision/image';

/** Decode PNG/JPEG/WebP/BMP bytes into RGBA pixels using the browser's decoders. */
export async function decodeImage(source: Uint8Array | Blob): Promise<RGBAImage> {
  const blob = source instanceof Blob ? source : new Blob([source as BlobPart]);
  const bmp = await createImageBitmap(blob);
  try {
    const maxSide = 4096;
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale)), h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas is not available.');
    ctx.drawImage(bmp, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h);
    return { width: w, height: h, data: d.data };
  } finally {
    bmp.close();
  }
}

export function imageToDataUrl(img: RGBAImage, maxSide = 1400): string {
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
  const src = document.createElement('canvas');
  src.width = img.width; src.height = img.height;
  src.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  if (scale === 1) return src.toDataURL('image/png');
  const dst = document.createElement('canvas');
  dst.width = Math.round(img.width * scale); dst.height = Math.round(img.height * scale);
  dst.getContext('2d')!.drawImage(src, 0, 0, dst.width, dst.height);
  return dst.toDataURL('image/png');
}
