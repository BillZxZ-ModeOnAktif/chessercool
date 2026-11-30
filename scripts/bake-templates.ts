/**
 * Bakes the built-in silhouette templates (shared/vision/templates.builtin.json) from the cburnett piece set
 * (GPL-3.0-or-later, shipped inside the `chessground` package). Run with: npm run bake:templates
 * The templates go through exactly the same extraction code as live screenshots.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { PNG } from 'pngjs';
import { serializeTemplates, type ShapeTemplate, type PieceType } from '../shared/vision/classify';
import { extractSquare } from '../shared/vision/squares';
import type { RGB } from '../shared/vision/image';
import { pieceSvg, THEMES } from '../tests/helpers/renderBoard';

const out: ShapeTemplate[] = [];
const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

const SCALES = [0.88, 0.96, 1.0, 1.06, 1.12];
const themes = ['green', 'brown', 'blue'] as const;
const CELL = 96;

for (const themeName of themes) {
  const theme = THEMES[themeName];
  for (const piece of 'PNBRQKpnbrqk') {
    for (const onLight of [true, false]) {
      for (const scale of SCALES) {
        const size = CELL * 8;
        // Put the piece on a light or dark square of an otherwise plain checkerboard.
        const row = onLight ? 3 : 3, col = onLight ? 3 : 4; // (3,3) light, (3,4) dark
        let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`;
        for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) svg += `<rect x="${c * CELL}" y="${r * CELL}" width="${CELL}" height="${CELL}" fill="${(r + c) % 2 === 0 ? theme.light : theme.dark}"/>`;
        const s = CELL * scale;
        // Scale about the bottom-centre of the square so pieces keep standing on the same baseline.
        svg += pieceSvg(piece, 'cburnett', col * CELL + (CELL - s) / 2, row * CELL + (CELL - s), s) + '</svg>';
        const png = PNG.sync.read(Buffer.from(new Resvg(svg).render().asPng()));
        const img = { width: png.width, height: png.height, data: new Uint8ClampedArray(png.data) };
        const f = extractSquare(img, { x: 0, y: 0, size }, row, col, { light: hex(theme.light), dark: hex(theme.dark) });
        if (!f.isPiece) throw new Error(`Template extraction failed for ${piece}`);
        out.push({ type: piece.toLowerCase() as PieceType, shape: f.shape, norm: f.norm, aspect: f.aspect, source: 'builtin' });
      }
    }
  }
}

// De-duplicate near-identical exemplars to keep the file small.
const kept: ShapeTemplate[] = [];
for (const t of out) {
  const dup = kept.some((k) => k.type === t.type && k.shape.every((v, i) => Math.abs(v - t.shape[i]) < 0.03));
  if (!dup) kept.push(t);
}
const json = JSON.stringify(serializeTemplates({ templates: kept }));
writeFileSync(join(__dirname, '..', 'shared', 'vision', 'templates.builtin.json'), json);
console.log(`Baked ${kept.length} templates (${(json.length / 1024).toFixed(1)} KiB)`);
