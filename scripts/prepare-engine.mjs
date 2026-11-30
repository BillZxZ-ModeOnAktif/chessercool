#!/usr/bin/env node
/**
 * Copies the Stockfish 19 engine files from the `stockfish` npm package into resources/engine and writes
 * manifest.json (SHA-256 per file). electron-builder then ships resources/engine as extraResources and the app
 * verifies the files against the manifest before starting the engine.
 *
 * Engine licence: GPL-3.0 (Stockfish). Copying.txt is copied alongside.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkgDir = join(root, 'node_modules', 'stockfish');
const outDir = join(root, 'resources', 'engine');

if (!existsSync(join(pkgDir, 'package.json'))) {
  console.error('The `stockfish` npm package is not installed. Run `npm ci` first.');
  process.exit(1);
}
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
const FILES = [
  'stockfish-19.js', 'stockfish-19.wasm',
  'stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm',
];

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const manifest = { engine: 'Stockfish', version: String(pkg.buildVersion ?? pkg.version), packageVersion: pkg.version, license: 'GPL-3.0', files: {} };
for (const f of FILES) {
  const src = join(pkgDir, 'bin', f);
  if (!existsSync(src)) { console.error(`Missing engine file: ${src}`); process.exit(1); }
  copyFileSync(src, join(outDir, f));
  const buf = readFileSync(src);
  manifest.files[f] = { sha256: createHash('sha256').update(buf).digest('hex'), bytes: statSync(src).size };
  console.log(`  ${f}  ${(buf.length / 1048576).toFixed(1)} MiB`);
}
copyFileSync(join(pkgDir, 'Copying.txt'), join(outDir, 'COPYING-STOCKFISH.txt'));
writeFileSync(join(outDir, 'NOTICE.txt'), `Stockfish ${manifest.version} (GPL-3.0)
Bundled through the "stockfish" npm package ${pkg.version} by Nathan Rugg (https://github.com/nmrugg/stockfish.js),
a WebAssembly build of the Stockfish chess engine (https://stockfishchess.org, https://github.com/official-stockfish/Stockfish).

Stockfish is free software under the GNU General Public License v3.0 (see COPYING-STOCKFISH.txt).
Corresponding source code: https://github.com/official-stockfish/Stockfish and https://github.com/nmrugg/stockfish.js
`);
writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(`Engine prepared in ${outDir}`);
