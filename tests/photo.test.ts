import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import { fusePhotos, learnPhoto, recognizePhoto, rotateLabels, viewQuality } from '../shared/vision/photo/recognize';
import { applyH, solveHomography, type BoardQuads, type Pt } from '../shared/vision/photo/warp';
import { startLabels } from '../shared/vision/photo/classify';

/**
 * Two photographs of the same real (folding) board and position, from different distances/angles.
 * Ground truth below is *occupancy and colour only* (empty / white / black), read from the photos by eye:
 * 14 black and 15 white pieces. Piece TYPES are deliberately not asserted – they have not been confirmed by the owner.
 * Corner points were placed by hand (normalised coordinates).
 */
const dir = join(__dirname, 'fixtures', 'photo');
const load = (n: string) => {
  const d = jpeg.decode(readFileSync(join(dir, `${n}.jpg`)), { useTArray: true });
  return { width: d.width, height: d.height, data: d.data as Uint8Array };
};
const sc = (q: Array<[number, number]>): Pt[] => q.map(([x, y]) => ({ x: x / 1440, y: y / 1080 }));
const quads: Record<'top' | 'wide', BoardQuads> = {
  top: { kind: 'split', left: sc([[228, 108], [652, 85], [655, 1000], [232, 985]]) as [Pt, Pt, Pt, Pt], right: sc([[652, 85], [1126, 78], [1128, 1008], [655, 1000]]) as [Pt, Pt, Pt, Pt] },
  wide: { kind: 'split', left: sc([[388, 242], [718, 238], [695, 895], [335, 890]]) as [Pt, Pt, Pt, Pt], right: sc([[718, 238], [1052, 232], [1105, 908], [695, 895]]) as [Pt, Pt, Pt, Pt] },
};
const sq = (file: number, rank: number) => (7 - file) * 8 + (8 - rank); // a=0..h=7, white side on the right of the photo
const truth: string[] = Array(64).fill('e');
for (const [f, r] of [[6, 8], [7, 7], [6, 7], [5, 7], [5, 6], [4, 8], [3, 8], [2, 8], [2, 7], [2, 6], [1, 7], [0, 8], [0, 7], [1, 4]]) truth[sq(f, r)] = 'p';
for (const [f, r] of [[7, 3], [7, 2], [7, 1], [6, 3], [5, 4], [5, 2], [4, 5], [4, 4], [4, 1], [3, 1], [2, 3], [2, 2], [1, 2], [0, 2], [0, 1]]) truth[sq(f, r)] = 'P';
const colour = (l: string) => (l === 'e' ? 'e' : l === 'P' || l === '?w' ? 'P' : 'p');

describe('photo geometry', () => {
  it('homography maps the four source points exactly', () => {
    const src: Pt[] = [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 8 }, { x: 0, y: 8 }];
    const dst: Pt[] = [{ x: 100, y: 50 }, { x: 700, y: 80 }, { x: 650, y: 560 }, { x: 60, y: 500 }];
    const h = solveHomography(src, dst);
    src.forEach((p, i) => { const q = applyH(h, p); expect(q.x).toBeCloseTo(dst[i].x, 4); expect(q.y).toBeCloseTo(dst[i].y, 4); });
  });
  it('rotateLabels: four quarter turns are the identity, one turn moves a8 to h8', () => {
    const a = Array.from({ length: 64 }, (_, i) => String(i));
    expect(rotateLabels(a, 4)).toEqual(a);
    expect(rotateLabels(a, 1)[7]).toBe('0');
  });
  it('start position labels have 32 pieces, white at the bottom', () => {
    const l = startLabels(true);
    expect(l.filter((x) => x !== 'e')).toHaveLength(32);
    expect(l[60]).toBe('K'); expect(l[4]).toBe('k');
  });
  it('view quality: a top-down quad scores high, a low-angle trapezoid low', () => {
    const flat: BoardQuads = { kind: 'quad', quad: [{ x: .2, y: .2 }, { x: .8, y: .2 }, { x: .8, y: .8 }, { x: .2, y: .8 }] };
    const grazing: BoardQuads = { kind: 'quad', quad: [{ x: .4, y: .55 }, { x: .6, y: .55 }, { x: .95, y: .75 }, { x: .05, y: .75 }] };
    expect(viewQuality(flat, 1000, 750)).toBeGreaterThan(0.9);
    expect(viewQuality(grazing, 1000, 750)).toBeLessThan(0.4);
  });
});

describe('photo recognition on real photographs', () => {
  const imgs = { top: load('top'), wide: load('wide') };
  it('without calibration nothing is claimed: every square is unknown', () => {
    const r = recognizePhoto(imgs.top, quads.top, null);
    expect(r.squares.every((s) => s.label === '?' && s.confidence === 0)).toBe(true);
  });
  // Honest cross-view measurement: calibrate on one photo, test on the OTHER photo of the same board.
  // Same pieces and board in both, so this is NOT a measure of accuracy on unseen piece sets.
  for (const [a, b] of [['top', 'wide'], ['wide', 'top']] as const) {
    it(`empty/white/black, calibrated on "${a}" and tested on "${b}": at least 70% of squares`, () => {
      const ra = recognizePhoto(imgs[a], quads[a], null);
      const ex = learnPhoto(null, ra.features, truth);
      const rb = recognizePhoto(imgs[b], quads[b], ex);
      const ok = rb.squares.filter((s, i) => colour(s.label) === colour(truth[i])).length;
      console.log(`photo ${a}→${b}: ${ok}/64 squares correct (empty/white/black)`);
      expect(ok / 64).toBeGreaterThanOrEqual(0.7);
    });
  }
  it('fusing two views never returns an unknown square once calibrated', () => {
    const ex = learnPhoto(null, recognizePhoto(imgs.top, quads.top, null).features, truth);
    const views = (['top', 'wide'] as const).map((n) => { const r = recognizePhoto(imgs[n], quads[n], ex); return { squares: r.squares, quality: r.viewQuality }; });
    expect(fusePhotos(views).every((f) => f.label !== '?')).toBe(true);
  });
});
