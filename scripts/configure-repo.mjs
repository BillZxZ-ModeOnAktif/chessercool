// Points the project at its GitHub repository.
//   node scripts/configure-repo.mjs <owner>            (repo name stays chess-vision-ai)
//   node scripts/configure-repo.mjs <owner>/<repo>
//   GITHUB_REPOSITORY=owner/repo node scripts/configure-repo.mjs
// Updates repo.config.json (read by the updater at runtime) and replaces the OWNER placeholder in the metadata and docs.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = process.argv[2] || process.env.GITHUB_REPOSITORY || '';
const [owner, repo = 'chess-vision-ai'] = arg.split('/');

// GitHub rules: owner = alphanumerics and single hyphens (max 39); repo = alphanumerics, '.', '_', '-'.
if (!owner || !/^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/.test(owner) || owner.toUpperCase() === 'OWNER' || !/^[A-Za-z0-9._-]{1,100}$/.test(repo) || repo === '.' || repo === '..') {
  console.error('Usage: node scripts/configure-repo.mjs <github-user-or-org>[/<repo>]\nThe owner must be a valid GitHub account name (not the placeholder "OWNER").');
  process.exit(1);
}

const cfgPath = join(root, 'repo.config.json');
const before = JSON.parse(readFileSync(cfgPath, 'utf8'));
writeFileSync(cfgPath, JSON.stringify({ owner, repo }, null, 2) + '\n');

const targets = ['package.json', 'README.md', 'CONTRIBUTING.md', 'CHANGELOG.md', 'THIRD_PARTY_LICENSES.md'];
const docsDir = join(root, 'docs');
if (existsSync(docsDir)) for (const f of readdirSync(docsDir)) if (f.endsWith('.md')) targets.push(join('docs', f));
let changed = 0;
for (const t of targets) {
  const p = join(root, t);
  if (!existsSync(p)) continue;
  const text = readFileSync(p, 'utf8');
  const next = text.split(`github.com/${before.owner}/${before.repo}`).join(`github.com/${owner}/${repo}`)
    .split(`github.com/OWNER/chess-vision-ai`).join(`github.com/${owner}/${repo}`)
    .split('OWNER/chess-vision-ai').join(`${owner}/${repo}`);
  if (next !== text) { writeFileSync(p, next); changed++; }
}
console.log(`Repository set to ${owner}/${repo} (${changed} file(s) updated).`);
