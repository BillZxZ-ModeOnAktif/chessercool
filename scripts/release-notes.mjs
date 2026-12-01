// Prints the release notes for a version from CHANGELOG.md ("## [x.y.z]" section). Exits 1 if there is none, so a release
// cannot go out without notes.   node scripts/release-notes.mjs 1.1.0 > notes.md
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const version = (process.argv[2] || '').replace(/^v/, '');
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) { console.error('usage: release-notes.mjs <semver>'); process.exit(1); }
const lines = readFileSync(join(root, 'CHANGELOG.md'), 'utf8').split(/\r?\n/);
const esc = version.replace(/[.+-]/g, '\\$&');
const start = lines.findIndex((l) => new RegExp(`^##\\s*\\[?v?${esc}\\]?(\\s|$)`).test(l));
if (start < 0) { console.error(`CHANGELOG.md has no section for ${version}`); process.exit(1); }
let end = lines.findIndex((l, i) => i > start && /^##\s/.test(l));
if (end < 0) end = lines.length;
const body = lines.slice(start + 1, end).join('\n').trim();
if (!body) { console.error(`CHANGELOG.md section for ${version} is empty`); process.exit(1); }
console.log(body);
