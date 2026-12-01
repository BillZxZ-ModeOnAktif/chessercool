import { createHash } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { MAX_EXE_BYTES, UpdateError, isAllowedDownloadUrl } from '../../shared/releases';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const MAX_REDIRECTS = 5;
const UA = 'ChessVisionAI-updater';

/** GET with HTTPS-only, allow-listed hosts, including every redirect hop. Redirects are followed manually. */
export async function safeGet(url: string, fetchImpl: FetchLike, allow: (u: string) => boolean, signal?: AbortSignal, headers: Record<string, string> = {}): Promise<Response> {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!allow(current)) throw new UpdateError('invalid-metadata', 'Refusing to contact an address that is not an official GitHub download host.');
    let res: Response;
    try { res = await fetchImpl(current, { redirect: 'manual', signal, headers: { 'User-Agent': UA, ...headers } }); }
    catch (e) { throw networkError(e); }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) throw new UpdateError('invalid-metadata', 'GitHub sent a redirect without a destination.');
      try { await res.body?.cancel(); } catch { /* ignore */ }
      current = new URL(loc, current).toString();
      continue;
    }
    return res;
  }
  throw new UpdateError('invalid-metadata', 'Too many redirects while contacting GitHub.');
}

export function networkError(e: unknown): UpdateError {
  if (e instanceof UpdateError) return e;
  const name = (e as Error)?.name;
  if (name === 'AbortError' || name === 'TimeoutError') return new UpdateError('network', 'GitHub did not answer in time. Check your internet connection and try again.');
  return new UpdateError('network', 'Could not reach GitHub. Check your internet connection and try again.');
}

export function rateLimitMessage(res: Response): string {
  const reset = Number(res.headers.get('x-ratelimit-reset'));
  const when = Number.isFinite(reset) && reset > 0 ? ` Try again after ${new Date(reset * 1000).toLocaleTimeString()}.` : ' Try again in a few minutes.';
  return `GitHub's request limit was reached.${when}`;
}

/** Read a small text/JSON response (API answers, SHA256SUMS.txt), refusing anything larger than maxBytes. */
export async function readLimited(res: Response, maxBytes: number): Promise<string> {
  const len = Number(res.headers.get('content-length'));
  if (Number.isFinite(len) && len > maxBytes) throw new UpdateError('invalid-metadata', 'GitHub sent an unexpectedly large answer.');
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) { await reader.cancel(); throw new UpdateError('invalid-metadata', 'GitHub sent an unexpectedly large answer.'); }
      chunks.push(value);
    }
  } catch (e) { throw networkError(e); }
  return Buffer.concat(chunks).toString('utf8');
}

export async function sha256File(file: string): Promise<string> {
  const h = createHash('sha256');
  const fh = await fsp.open(file, 'r');
  try {
    const buf = Buffer.allocUnsafe(1 << 20);
    for (;;) {
      const { bytesRead } = await fh.read(buf, 0, buf.length, null);
      if (!bytesRead) break;
      h.update(buf.subarray(0, bytesRead));
    }
  } finally { await fh.close(); }
  return h.digest('hex');
}

/** A Windows executable starts with "MZ". This is only a sanity check; the SHA-256 is the integrity check. */
export async function looksLikeExecutable(file: string): Promise<boolean> {
  const fh = await fsp.open(file, 'r');
  try { const b = Buffer.alloc(2); await fh.read(b, 0, 2, 0); return b[0] === 0x4d && b[1] === 0x5a; } finally { await fh.close(); }
}

export interface DownloadOptions {
  url: string;
  /** Final location. The file name must be the validated release asset name. */
  dest: string;
  expectedSize: number;
  expectedSha256: string;
  fetch: FetchLike;
  onProgress?: (p: { transferred: number; total: number; bytesPerSecond: number }) => void;
  onVerifying?: () => void;
  signal?: AbortSignal;
  now?: () => number;
  /** Test hook; the default requires the "MZ" header of a Windows executable. */
  validateFile?: (file: string) => Promise<boolean>;
}

/**
 * Download to `<dest>.part`, check the size and SHA-256, validate the file, then rename into place.
 * A partial or failed download is always deleted; nothing unverified ever sits under the final name.
 */
export async function downloadVerified(o: DownloadOptions): Promise<{ sha256: string; size: number }> {
  const now = o.now ?? Date.now;
  await fsp.mkdir(path.dirname(o.dest), { recursive: true });
  const part = `${o.dest}.part`;
  await fsp.rm(part, { force: true });
  const fail = async (e: unknown): Promise<never> => { await fsp.rm(part, { force: true }).catch(() => undefined); throw e instanceof UpdateError ? e : networkError(e); };

  if (o.expectedSize <= 0 || o.expectedSize > MAX_EXE_BYTES || !/^[0-9a-f]{64}$/.test(o.expectedSha256)) throw new UpdateError('invalid-metadata', 'The release metadata is incomplete.');
  const res = await safeGet(o.url, o.fetch, isAllowedDownloadUrl, o.signal);
  if (res.status === 403 || res.status === 429) throw new UpdateError('rate-limit', 'GitHub refused the download (request limit). Try again in a few minutes.');
  if (res.status !== 200 || !res.body) throw new UpdateError('network', `GitHub answered the download with status ${res.status}.`);
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > 0 && declared !== o.expectedSize) throw new UpdateError('size-mismatch', 'The file GitHub is serving does not have the size announced by the release. Nothing was installed.');

  const hash = createHash('sha256');
  const fh = await fsp.open(part, 'w');
  let transferred = 0, lastEmit = 0;
  const started = now();
  try {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      transferred += value.byteLength;
      if (transferred > o.expectedSize) { await reader.cancel(); throw new UpdateError('size-mismatch', 'The download is larger than announced and was discarded. Nothing was installed.'); }
      hash.update(value);
      await fh.write(value);
      const t = now();
      if (t - lastEmit >= 250) {
        lastEmit = t;
        o.onProgress?.({ transferred, total: o.expectedSize, bytesPerSecond: Math.round(transferred / Math.max(0.001, (t - started) / 1000)) });
      }
    }
  } catch (e) {
    await fh.close().catch(() => undefined);
    if (e instanceof UpdateError) return fail(e);
    return fail(new UpdateError('interrupted', 'The download was interrupted. The partial file was deleted; try again.'));
  }
  await fh.close();
  o.onProgress?.({ transferred, total: o.expectedSize, bytesPerSecond: Math.round(transferred / Math.max(0.001, (now() - started) / 1000)) });

  o.onVerifying?.();
  if (transferred !== o.expectedSize) return fail(new UpdateError('interrupted', 'The download ended early. The partial file was deleted; try again.'));
  const digest = hash.digest('hex');
  if (digest !== o.expectedSha256) return fail(new UpdateError('checksum-mismatch', 'The downloaded file does not match its SHA-256 checksum and was deleted. Nothing was installed.'));
  const valid = await (o.validateFile ?? looksLikeExecutable)(part).catch(() => false);
  if (!valid) return fail(new UpdateError('invalid-file', 'The downloaded file is not a valid Windows program and was deleted. Nothing was installed.'));
  await fsp.rename(part, o.dest);
  return { sha256: digest, size: transferred };
}
