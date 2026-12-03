// Builds shared/data/openings.json from a checkout of https://github.com/lichess-org/chess-openings (CC0 / public domain).
// usage: node scripts/build-openings.mjs <path-to-chess-openings-checkout>
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Chess } from 'chess.js';

const dir = process.argv[2];
if (!dir) { console.error('usage: node scripts/build-openings.mjs <chess-openings dir>'); process.exit(1); }

/** Same key as shared/openings.ts: placement + side to move + castling (en passant dropped), FNV-1a 32 bit. */
function key(fen) {
  const f = fen.split(' ');
  const s = `${f[0]} ${f[1]} ${f[2]}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h;
}

const book = new Set();
const names = {};
let lines = 0;
for (const f of ['a', 'b', 'c', 'd', 'e']) {
  const rows = readFileSync(join(dir, `${f}.tsv`), 'utf8').trim().split('\n').slice(1);
  for (const row of rows) {
    const [eco, name, pgn] = row.split('\t');
    const chess = new Chess();
    chess.loadPgn(pgn);
    const sans = chess.history();
    const g = new Chess();
    for (const san of sans) { g.move(san); book.add(key(g.fen())); }
    names[key(g.fen())] = `${eco} ${name}`; // later (longer) lines overwrite nothing important: same position = same name family
    lines++;
  }
}
const out = { source: 'https://github.com/lichess-org/chess-openings (CC0)', lines, book: [...book].sort((a, b) => a - b), names };
writeFileSync('shared/data/openings.json', JSON.stringify(out));
console.log(`openings: ${lines} lines, ${book.size} book positions, ${Object.keys(names).length} named`);
