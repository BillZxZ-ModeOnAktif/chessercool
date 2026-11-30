// After `electron-builder` has produced the installer: verify the release folder is consistent and write SHA256SUMS.txt.
//   - the installer name matches CHESS-VISION-AI-Setup-<package.json version>.exe
//   - latest.yml (read by electron-updater) names this installer, this version, and the installer's real SHA-512
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'release');
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const fail = (m) => { console.error(`release-metadata: ${m}`); process.exit(1); };

if (!existsSync(out)) fail('release/ does not exist — run `npm run dist` first.');
const installer = `CHESS-VISION-AI-Setup-${version}.exe`;
if (!existsSync(join(out, installer))) fail(`${installer} was not produced (found: ${readdirSync(out).join(', ')})`);

const hash = (file, algo, enc) => createHash(algo).update(readFileSync(join(out, file))).digest(enc);
const latest = join(out, 'latest.yml');
if (!existsSync(latest)) fail('latest.yml is missing — electron-updater cannot find updates without it.');
const yml = readFileSync(latest, 'utf8');
const field = (k) => (yml.match(new RegExp(`^${k}:\\s*(.+)$`, 'm')) || [])[1]?.trim().replace(/^['"]|['"]$/g, '');
if (field('version') !== version) fail(`latest.yml version ${field('version')} ≠ package.json ${version}`);
const fileUrls = [...yml.matchAll(/^\s*-?\s*url:\s*(.+)$/gm)].map((m) => m[1].trim());
if (!fileUrls.includes(installer)) fail(`latest.yml does not reference ${installer} (it lists: ${fileUrls.join(', ')})`);
const sha512 = hash(installer, 'sha512', 'base64');
if (!yml.includes(sha512)) fail('latest.yml sha512 does not match the installer file.');

const assets = readdirSync(out).filter((f) => statSync(join(out, f)).isFile() && /\.(exe|blockmap|yml)$/.test(f)).sort();
const lines = assets.map((f) => `${hash(f, 'sha256', 'hex')}  ${f}`);
writeFileSync(join(out, 'SHA256SUMS.txt'), lines.join('\n') + '\n');
console.log(`OK ${installer}  (${(statSync(join(out, installer)).size / 1048576).toFixed(1)} MiB)\n${lines.join('\n')}`);
