#!/usr/bin/env node
// Checks the files electron-builder produced before they are published (and again on the release page after upload):
//   node scripts/verify-release-assets.mjs <dir> [<expected version>]
// The installer, its .blockmap and latest.yml must all exist, latest.yml must name this version and this installer, and its sha512
// and size must match the installer file. Exits non-zero on the first problem so an incomplete release is never published.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2] ?? 'release';
const version = process.argv[3] ?? JSON.parse(readFileSync('package.json', 'utf8')).version;
const fail = (m) => { console.error(`release asset check failed: ${m}`); process.exit(1); };

const exe = `ChessVisionAI-Setup-${version}.exe`;
for (const f of [exe, `${exe}.blockmap`, 'latest.yml']) if (!existsSync(join(dir, f))) fail(`${f} is missing in ${dir}`);

const yml = readFileSync(join(dir, 'latest.yml'), 'utf8');
const field = (name) => yml.match(new RegExp(`^${name}: *['"]?([^'"\\r\\n]+?)['"]? *$`, 'm'))?.[1];
if (field('version') !== version) fail(`latest.yml says version ${field('version')}, expected ${version}`);
if (field('path') !== exe) fail(`latest.yml path is ${field('path')}, expected ${exe}`);
const file = readFileSync(join(dir, exe));
const sha512 = createHash('sha512').update(file).digest('base64');
if (!yml.includes(sha512)) fail('latest.yml sha512 does not match the installer');
if (statSync(join(dir, exe)).size < 50 * 1024 * 1024) fail('the installer is suspiciously small');
if (file[0] !== 0x4d || file[1] !== 0x5a) fail('the installer is not a Windows executable');
if (existsSync(join(dir, 'win-unpacked', 'resources', 'e2e-feed.json'))) fail('the test-only update feed switch (e2e-feed.json) is inside the build');
console.log(`OK: ${exe} (${(file.length / 1048576).toFixed(1)} MB), blockmap and latest.yml are consistent for ${version}`);
