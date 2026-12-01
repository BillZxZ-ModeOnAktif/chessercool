// Publish job, step 1: assemble release-metadata.json (version, date, changelog, file, size, SHA-256) from the build output and the
// release notes, and refuse to continue unless every asset the updater needs is present and consistent.
//   node scripts/publish-metadata.mjs <tag>      (expects release/ with the .exe + SHA256SUMS.txt and release-notes.md)
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const tag = process.argv[2] || '';
const fail = (m) => { console.error(`publish-metadata: ${m}`); process.exit(1); };
if (!/^v\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(tag)) fail(`"${tag}" is not a version tag`);
const version = tag.slice(1);
const exeName = `ChessVisionAI-${version}-portable.exe`;
const exe = join('release', exeName), sums = join('release', 'SHA256SUMS.txt');
for (const f of [exe, sums, 'release-notes.md']) if (!existsSync(f)) fail(`${f} is missing — not publishing an incomplete release`);

const sha256 = createHash('sha256').update(readFileSync(exe)).digest('hex');
const line = readFileSync(sums, 'utf8').split(/\r?\n/).find((l) => l.trim().endsWith(exeName));
if (!line || line.trim().split(/\s+/)[0].toLowerCase() !== sha256) fail('SHA256SUMS.txt does not match the built .exe');
const size = statSync(exe).size;
if (size < 20 * 1048576) fail(`${exeName} is only ${size} bytes`);

writeFileSync(join('release', 'release-metadata.json'), JSON.stringify({
  schema: 1, version, tag, date: new Date().toISOString(), changelog: readFileSync('release-notes.md', 'utf8').trim(),
  asset: { name: exeName, size, sha256 }, checksums: 'SHA256SUMS.txt',
}, null, 2) + '\n');
console.log(`OK ${exeName} ${size} bytes sha256=${sha256}`);
