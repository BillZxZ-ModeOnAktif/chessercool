import { z } from 'zod';
import { compareSemver, isPrerelease, parseSemver } from './semver';

/**
 * GitHub Release metadata for the portable self-updater. Everything that comes from the network is validated here:
 * the asset names, the exact download URLs (no arbitrary hosts or paths), the version and the checksum.
 */

export const SUMS_NAME = 'SHA256SUMS.txt';
export const EXE_RE = /^ChessVisionAI-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)-portable\.exe$/;
export const MAX_EXE_BYTES = 1_500_000_000;
export const MAX_NOTES_CHARS = 20_000;

export type UpdateErrorCode =
  | 'network' | 'rate-limit' | 'no-release' | 'invalid-metadata' | 'no-asset' | 'no-checksum'
  | 'checksum-mismatch' | 'size-mismatch' | 'invalid-file' | 'interrupted' | 'blocked' | 'failed';

export class UpdateError extends Error {
  constructor(public readonly code: UpdateErrorCode, message: string) { super(message); this.name = 'UpdateError'; }
}

/** What the updater needs to know about one release (the "release metadata structure"). */
export interface ReleaseMeta {
  version: string;       // without a leading "v"
  tag: string;
  releaseDate: string;   // ISO 8601 (GitHub's published_at)
  changelog: string;
  prerelease: boolean;
  exeName: string;
  exeUrl: string;
  exeSize: number;
  sumsUrl: string;
}

const assetSchema = z.object({
  name: z.string().max(200),
  size: z.number().int().nonnegative(),
  browser_download_url: z.string().max(500),
  state: z.string().optional(),
});
export const releaseSchema = z.object({
  tag_name: z.string().max(100),
  draft: z.boolean().optional(),
  prerelease: z.boolean().optional(),
  published_at: z.string().max(40).nullish(),
  body: z.string().nullish(),
  assets: z.array(assetSchema).max(100),
});

export interface RepoRef { owner: string; repo: string }
const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const TAG_RE = /^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

export function repoIsValid(r: RepoRef): boolean { return OWNER_RE.test(r.owner) && REPO_RE.test(r.repo) && r.owner !== 'OWNER'; }

export function releasesApiUrl(r: RepoRef, includePrereleases: boolean): string {
  return includePrereleases
    ? `https://api.github.com/repos/${r.owner}/${r.repo}/releases?per_page=15`
    : `https://api.github.com/repos/${r.owner}/${r.repo}/releases/latest`;
}

/** The only download URL accepted for an asset of a release: no other host, path or query is ever followed. */
export function expectedAssetUrl(r: RepoRef, tag: string, name: string): string {
  return `https://github.com/${r.owner}/${r.repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`;
}

/** Hosts a GitHub release download may be redirected to. HTTPS only. */
const DOWNLOAD_HOSTS = new Set([
  'github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com', 'github-releases.githubusercontent.com',
]);
export function isAllowedDownloadUrl(u: string): boolean {
  try {
    const url = new URL(u);
    return url.protocol === 'https:' && url.username === '' && url.password === '' && (url.port === '' || url.port === '443') && DOWNLOAD_HOSTS.has(url.hostname);
  } catch { return false; }
}

/** The portable file name for a version; also what the downloaded file is stored as. */
export function portableName(version: string): string { return `ChessVisionAI-${version}-portable.exe`; }

export type ParseResult =
  | { ok: true; release: ReleaseMeta }
  | { ok: false; code: UpdateErrorCode; message: string; skip?: 'draft' | 'prerelease' };

/** Validate one GitHub release object. Never throws. */
export function parseRelease(raw: unknown, repo: RepoRef, opts: { allowPrerelease: boolean }): ParseResult {
  const bad = (code: UpdateErrorCode, message: string, skip?: 'draft' | 'prerelease'): ParseResult => ({ ok: false, code, message, skip });
  const r = releaseSchema.safeParse(raw);
  if (!r.success) return bad('invalid-metadata', 'GitHub returned release information in an unexpected format.');
  const rel = r.data;
  if (rel.draft) return bad('invalid-metadata', 'The newest release is still a draft.', 'draft');
  if (!TAG_RE.test(rel.tag_name)) return bad('invalid-metadata', `The release tag "${rel.tag_name.slice(0, 40)}" is not a valid version.`);
  const version = rel.tag_name.replace(/^v/, '');
  if (!parseSemver(version)) return bad('invalid-metadata', `The release version "${version.slice(0, 40)}" is not valid.`);
  const pre = !!rel.prerelease || isPrerelease(version);
  if (pre && !opts.allowPrerelease) return bad('invalid-metadata', 'The newest release is a pre-release.', 'prerelease');

  const exeName = portableName(version);
  const exe = rel.assets.find((a) => a.name === exeName);
  if (!exe) return bad('no-asset', `Release ${version} has no ${exeName} file attached.`);
  if (exe.state && exe.state !== 'uploaded') return bad('no-asset', `Release ${version}: ${exeName} is not fully uploaded yet.`);
  if (!EXE_RE.test(exe.name) || exe.size <= 0 || exe.size > MAX_EXE_BYTES) return bad('invalid-metadata', `Release ${version}: ${exeName} has an invalid size.`);
  const sums = rel.assets.find((a) => a.name === SUMS_NAME);
  if (!sums) return bad('no-checksum', `Release ${version} has no ${SUMS_NAME}, so the download could not be verified.`);
  if (sums.size <= 0 || sums.size > 64 * 1024) return bad('invalid-metadata', `Release ${version}: ${SUMS_NAME} has an invalid size.`);

  const exeUrl = expectedAssetUrl(repo, rel.tag_name, exe.name);
  const sumsUrl = expectedAssetUrl(repo, rel.tag_name, sums.name);
  if (exe.browser_download_url !== exeUrl || sums.browser_download_url !== sumsUrl) {
    return bad('invalid-metadata', `Release ${version}: the download address does not belong to ${repo.owner}/${repo.repo}.`);
  }
  const date = rel.published_at && !Number.isNaN(Date.parse(rel.published_at)) ? new Date(rel.published_at).toISOString() : '';
  return {
    ok: true,
    release: {
      version, tag: rel.tag_name, releaseDate: date, changelog: (rel.body ?? '').slice(0, MAX_NOTES_CHARS),
      prerelease: pre, exeName, exeUrl, exeSize: exe.size, sumsUrl,
    },
  };
}

/**
 * Pick the release to offer from GitHub's response: a single object (`/releases/latest`) or a list (`/releases`).
 * Drafts are never offered; pre-releases only when opted in; among several, the highest semantic version wins.
 */
export function selectRelease(raw: unknown, repo: RepoRef, opts: { allowPrerelease: boolean }): ParseResult {
  const items = Array.isArray(raw) ? raw : [raw];
  let best: ReleaseMeta | null = null;
  let firstError: ParseResult | null = null;
  for (const item of items) {
    const p = parseRelease(item, repo, opts);
    if (!p.ok) { if (!p.skip && !firstError) firstError = p; continue; }
    if (!best || compareSemver(p.release.version, best.version) === 1) best = p.release;
  }
  if (best) return { ok: true, release: best };
  return firstError ?? { ok: false, code: 'no-release', message: 'No release has been published yet.' };
}

/** Parse the text of SHA256SUMS.txt ("<64 hex>  <name>" per line, as written by sha256sum and by our release script). */
export function parseSha256Sums(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{64}) [ *]?([^\\/\0]{1,200})$/.exec(line.trim());
    if (m) out.set(m[2], m[1].toLowerCase());
  }
  return out;
}

export function checksumFor(sumsText: string, exeName: string): string {
  const h = parseSha256Sums(sumsText).get(exeName);
  if (!h) throw new UpdateError('no-checksum', `${SUMS_NAME} has no checksum for ${exeName}.`);
  return h;
}
