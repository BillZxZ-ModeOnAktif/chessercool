// After `electron-builder` has produced the portable executable: verify the release folder and write SHA256SUMS.txt.
//   - the file name matches ChessVisionAI-<package.json version>-portable.exe
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'release');
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const fail = (m) => { console.error(`release-metadata: ${m}`); process.exit(1); };

if (!existsSync(out)) fail('release/ does not exist — run `npm run dist` first.');
const exe = `ChessVisionAI-${version}-portable.exe`;
if (!existsSync(join(out, exe))) fail(`${exe} was not produced (found: ${readdirSync(out).join(', ')})`);
if (statSync(join(out, exe)).size < 50 * 1048576) fail(`${exe} is suspiciously small.`);

const sha256 = (f) => createHash('sha256').update(readFileSync(join(out, f))).digest('hex');
const line = `${sha256(exe)}  ${exe}`;
writeFileSync(join(out, 'SHA256SUMS.txt'), line + '\n');
console.log(`OK ${exe}  (${(statSync(join(out, exe)).size / 1048576).toFixed(1)} MiB)\n${line}`);
