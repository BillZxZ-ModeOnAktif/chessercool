// Dependency sanity checks run in CI and before a release (cheap, offline). `npm ci` separately fails if package.json and the
// lockfile disagree, and CI runs `npm audit` for known vulnerabilities in the shipped (production) dependencies.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const problems = [];

if (!existsSync(join(root, 'package-lock.json'))) problems.push('package-lock.json is missing (commit it; CI uses `npm ci`).');
const all = { ...pkg.dependencies, ...pkg.devDependencies };
for (const [name, range] of Object.entries(all)) {
  if (/^(\*|latest|next|)$/.test(range)) problems.push(`${name}: unpinned range "${range}"`);
  if (/^(file:|git|github:|https?:|link:)/.test(range)) problems.push(`${name}: non-registry source "${range}"`);
}
for (const must of ['electron', 'electron-builder', 'electron-updater', 'stockfish']) if (!all[must]) problems.push(`required package "${must}" is not declared`);
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(pkg.version)) problems.push(`version "${pkg.version}" is not semver`);
if (pkg.license !== 'GPL-3.0-or-later') problems.push(`license is "${pkg.license}", expected GPL-3.0-or-later (Stockfish and chessground are GPL-3.0)`);

if (problems.length) { console.error('validate-deps failed:\n - ' + problems.join('\n - ')); process.exit(1); }
console.log(`validate-deps: OK (${Object.keys(all).length} packages, version ${pkg.version})`);
