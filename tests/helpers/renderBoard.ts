import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { PNG } from 'pngjs';
import { placementFromFen, rotate180, type Placement } from '../../shared/chess/fen';
import type { RGBAImage } from '../../shared/vision/image';

/** Test-only helpers: render synthetic Chess-board screenshots with the cburnett pieces shipped inside `chessground`. */

const root = join(__dirname, '..', '..');

let cburnett: Record<string, string> | null = null;

/** { P: '<svg…>', n: '<svg…>' } extracted from chessground.cburnett.css (GPL-3.0-or-later). */
export function cburnettPieces(): Record<string, string> {
  if (cburnett) return cburnett;
  const css = readFileSync(join(root, 'node_modules/chessground/assets/chessground.cburnett.css'), 'utf8');
  const map: Record<string, string> = {};
  const roleLetter: Record<string, string> = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k' };
  for (const m of css.matchAll(/piece\.(\w+)\.(white|black)\s*\{\s*background-image:\s*url\('data:image\/svg\+xml;base64,([^']+)'\)/g)) {
    const letter = roleLetter[m[1]];
    map[m[2] === 'white' ? letter.toUpperCase() : letter] = Buffer.from(m[3], 'base64').toString('utf8');
  }
  if (Object.keys(map).length !== 12) throw new Error(`Expected 12 cburnett pieces, got ${Object.keys(map).length}`);
  cburnett = map;
  return map;
}

export type PieceStyle = 'cburnett' | 'flat' | 'glyph';

/** Piece art for a given style. `glyph` draws font glyphs: a *held-out* style the classifier is never trained on. */
export function pieceSvg(piece: string, style: PieceStyle, x: number, y: number, s: number): string {
  if (style === 'glyph') {
    const code: Record<string, string> = { K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘', P: '♙', k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
    const white = piece === piece.toUpperCase();
    // Use the solid glyphs for both colours and colour them, like many piece sets do.
    const solid: Record<string, string> = { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞', P: '♟' };
    void code;
    const ch = solid[piece.toUpperCase()];
    return `<text x="${x + s / 2}" y="${y + s * 0.8}" font-family="DejaVu Sans" font-size="${s * 0.86}" text-anchor="middle" fill="${white ? '#f6f6f6' : '#1c1c1c'}" stroke="${white ? '#222' : '#000'}" stroke-width="${s * 0.025}">${ch}&#xFE0E;</text>`;
  }
  let svg = cburnettPieces()[piece];
  if (style === 'flat') {
    const white = piece === piece.toUpperCase();
    svg = svg
      .replace(/fill="#fff"/g, `fill="${white ? '#fbfbfb' : '#e8e8e8'}"`)
      .replace(/fill="#000"/g, 'fill="#262626"')
      .replace(/stroke="#000"/g, `stroke="${white ? '#5a5a5a' : '#111'}"`);
  }
  const inner = svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  return `<svg x="${x}" y="${y}" width="${s}" height="${s}" viewBox="0 0 45 45">${inner}</svg>`;
}

export interface BoardTheme { light: string; dark: string; highlight?: string }
export const THEMES: Record<string, BoardTheme> = {
  green: { light: '#eeeed2', dark: '#769656', highlight: '#f7f769' },
  brown: { light: '#f0d9b5', dark: '#b58863', highlight: '#cdd26a' },
  blue: { light: '#dee3e6', dark: '#8ca2ad', highlight: '#e7d36a' },
  purple: { light: '#f0f0f0', dark: '#8877b7', highlight: '#e6d88a' },
};

export interface RenderOptions {
  fen: string;
  /** 'white' draws White at the bottom. */
  orientation?: 'white' | 'black';
  theme?: keyof typeof THEMES;
  style?: PieceStyle;
  /** Total image size and board placement/size in pixels. */
  width?: number;
  height?: number;
  boardX?: number;
  boardY?: number;
  boardSize?: number;
  /** Squares (FEN names like e2) to tint as a last-move highlight. */
  highlight?: string[];
  /** Draw the page chrome (sidebar, panels) around the board. */
  chrome?: boolean;
  /** Small translucent dots on empty squares (legal-move hints). */
  hintDots?: string[];
  /** Tiny coordinate labels in the corner of edge squares. */
  coordinates?: boolean;
}

export function renderBoardSvg(o: RenderOptions): string {
  const width = o.width ?? 900, height = o.height ?? 700;
  const size = o.boardSize ?? 560;
  const bx = o.boardX ?? 170, by = o.boardY ?? 70;
  const theme = THEMES[o.theme ?? 'green'];
  const style = o.style ?? 'cburnett';
  const cell = size / 8;
  let pl: Placement = placementFromFen(o.fen);
  if (o.orientation === 'black') pl = rotate180(pl);
  const names = (i: number) => {
    const idx = o.orientation === 'black' ? 63 - i : i;
    return 'abcdefgh'[idx % 8] + String(8 - Math.floor(idx / 8));
  };
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`;
  svg += `<rect width="${width}" height="${height}" fill="#262421"/>`;
  if (o.chrome !== false) {
    svg += `<rect x="0" y="0" width="150" height="${height}" fill="#1f1d1b"/>`;
    svg += `<rect x="${bx + size + 24}" y="${by}" width="${Math.max(10, width - (bx + size + 24) - 12)}" height="${size}" rx="8" fill="#302e2c"/>`;
    for (let k = 0; k < 6; k++) svg += `<rect x="16" y="${40 + k * 52}" width="118" height="30" rx="6" fill="#3a3733"/>`;
    // an eval bar (black/white stripe) next to the board – a decoy with two strong colours
    svg += `<rect x="${bx - 28}" y="${by}" width="18" height="${size}" fill="#403d39"/><rect x="${bx - 28}" y="${by + size / 2}" width="18" height="${size / 2}" fill="#ffffff"/>`;
  }
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const i = r * 8 + c;
      const light = (r + c) % 2 === 0;
      const hl = o.highlight?.includes(names(i));
      let fill = light ? theme.light : theme.dark;
      if (hl) fill = theme.highlight ?? '#f7f769';
      svg += `<rect x="${bx + c * cell}" y="${by + r * cell}" width="${cell}" height="${cell}" fill="${fill}"/>`;
    }
  }
  if (o.coordinates !== false) {
    for (let k = 0; k < 8; k++) {
      const fileLetter = o.orientation === 'black' ? 'hgfedcba'[k] : 'abcdefgh'[k];
      const rankNum = o.orientation === 'black' ? k + 1 : 8 - k;
      const lightCol = (7 + k) % 2 === 0;
      svg += `<text x="${bx + k * cell + cell - 11}" y="${by + size - 5}" font-family="DejaVu Sans" font-size="${cell * 0.17}" font-weight="bold" fill="${lightCol ? theme.dark : theme.light}">${fileLetter}</text>`;
      const lightRow = (k + 0) % 2 === 0;
      svg += `<text x="${bx + 3}" y="${by + k * cell + cell * 0.2}" font-family="DejaVu Sans" font-size="${cell * 0.17}" font-weight="bold" fill="${lightRow ? theme.dark : theme.light}">${rankNum}</text>`;
    }
  }
  for (const n of o.hintDots ?? []) {
    for (let i = 0; i < 64; i++) {
      if (names(i) === n) svg += `<circle cx="${bx + (i % 8) * cell + cell / 2}" cy="${by + Math.floor(i / 8) * cell + cell / 2}" r="${cell * 0.16}" fill="rgba(0,0,0,0.18)"/>`;
    }
  }
  pl.forEach((p, i) => {
    if (!p) return;
    svg += pieceSvg(p, style, bx + (i % 8) * cell, by + Math.floor(i / 8) * cell, cell);
  });
  svg += '</svg>';
  return svg;
}

export function renderBoard(o: RenderOptions): RGBAImage {
  const svg = renderBoardSvg(o);
  const resvg = new Resvg(svg, {
    font: { loadSystemFonts: false, fontFiles: ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'], defaultFontFamily: 'DejaVu Sans' },
  });
  const png = resvg.render();
  const decoded = PNG.sync.read(Buffer.from(png.asPng()));
  return { width: decoded.width, height: decoded.height, data: new Uint8ClampedArray(decoded.data) };
}

export function renderPng(o: RenderOptions): Buffer {
  const resvg = new Resvg(renderBoardSvg(o), {
    font: { loadSystemFonts: false, fontFiles: ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'], defaultFontFamily: 'DejaVu Sans' },
  });
  return Buffer.from(resvg.render().asPng());
}
