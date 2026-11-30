// Renders the app logo to build/icon.png (512×512) and build/icon.svg. electron-builder converts the PNG to a Windows .ico.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 64 64">
  <defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4ade80"/><stop offset="1" stop-color="#15803d"/></linearGradient>
  <clipPath id="c"><rect x="2" y="2" width="60" height="60" rx="15"/></clipPath></defs>
  <rect x="2" y="2" width="60" height="60" rx="15" fill="url(#lg)"/>
  <g clip-path="url(#c)" opacity=".22" fill="#06130b"><rect x="2" y="2" width="15" height="15"/><rect x="32" y="2" width="15" height="15"/><rect x="17" y="17" width="15" height="15"/><rect x="47" y="17" width="15" height="15"/><rect x="2" y="32" width="15" height="15"/><rect x="32" y="32" width="15" height="15"/><rect x="17" y="47" width="15" height="15"/><rect x="47" y="47" width="15" height="15"/></g>
  <path d="M32 14c-2.6 0-4.6 2-4.6 4.6 0 1 .3 1.9.9 2.7-2 1.2-3.4 3.5-3.4 6 0 2.2 1 4.1 2.6 5.4-3.4 1.2-8.3 6.3-8.3 15.3h26.8c0-9-4.9-14.1-8.3-15.3 1.6-1.3 2.6-3.2 2.6-5.4 0-2.5-1.4-4.8-3.4-6 .6-.8.9-1.7.9-2.7C36.6 16 34.6 14 32 14z" fill="#f4fff8" stroke="#06130b" stroke-width="2" stroke-linejoin="round"/>
  <circle cx="32" cy="28" r="3.2" fill="#15803d" stroke="#06130b" stroke-width="1.6"/>
</svg>`;
mkdirSync(join(root, 'build'), { recursive: true });
writeFileSync(join(root, 'build', 'icon.svg'), svg);
const png = new Resvg(svg, { fitTo: { mode: 'width', value: 512 } }).render().asPng();
writeFileSync(join(root, 'build', 'icon.png'), png);
console.log(`build/icon.png written (${png.length} bytes)`);
