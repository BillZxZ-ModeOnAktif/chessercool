import { extname, join, normalize, resolve, sep } from 'node:path';

/**
 * The renderer is served from a private `app://` origin instead of file://. A real (standard, secure) origin gives the
 * page and its Web Worker normal module/CORS behaviour and lets the CSP use 'self' meaningfully. Every request is
 * resolved inside the bundled `dist` directory and nothing else.
 */
export const APP_SCHEME = 'app';
export const APP_HOST = 'cva';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.wasm': 'application/wasm',
};

export function mimeFor(file: string): string {
  return MIME[extname(file).toLowerCase()] ?? 'application/octet-stream';
}

/** Map a request URL to a file inside `root`, or null when it is not an app URL or tries to leave `root`. */
export function resolveAppFile(root: string, requestUrl: string): string | null {
  let u: URL;
  try { u = new URL(requestUrl); } catch { return null; }
  if (u.protocol !== `${APP_SCHEME}:` || u.hostname !== APP_HOST) return null;
  let rel: string;
  try { rel = decodeURIComponent(u.pathname); } catch { return null; }
  if (rel.includes('\0') || rel.includes('\\')) return null;
  if (rel === '/' || rel === '') rel = '/index.html';
  const base = resolve(root);
  const file = resolve(join(base, normalize(rel)));
  if (file !== base && !file.startsWith(base + sep)) return null;
  return file;
}
