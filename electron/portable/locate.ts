import { randomBytes } from 'node:crypto';
import { statSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Where is the ORIGINAL portable .exe?
 *
 * electron-builder's `portable` target is a small launcher that unpacks the real app into a temporary folder and runs
 * it from there, so `process.execPath` points at that temporary copy (it is deleted when the app exits).
 * Overwriting it would change nothing. The launcher tells the app where it came from through
 *   PORTABLE_EXECUTABLE_FILE  – full path of the original .exe the user started
 *   PORTABLE_EXECUTABLE_DIR   – the folder that .exe is in
 * Those are the only source we trust. Anything unusual means "cannot update", never "guess".
 */
export type PortableLocation =
  | { ok: true; exePath: string; dir: string }
  | { ok: false; reason: string };

export interface LocateDeps {
  execPath: string;
  tmpDir: string;
  platform: NodeJS.Platform;
  isFile: (p: string) => boolean;
  /** Returns null when files can be created in `dir`, otherwise a short reason. */
  canWriteDir: (dir: string) => string | null;
}

export const NOT_WRITABLE_HINT = 'Move the portable .exe to a folder you can write to (for example your Documents or Desktop folder) and start it from there.';

export function defaultLocateDeps(): LocateDeps {
  return { execPath: process.execPath, tmpDir: (process.env.TEMP ?? process.env.TMPDIR ?? '/tmp'), platform: process.platform, isFile, canWriteDir };
}

function isFile(p: string): boolean { try { return statSync(p).isFile(); } catch { return false; } }

export function canWriteDir(dir: string): string | null {
  const probe = path.join(dir, `.cva-write-test-${randomBytes(4).toString('hex')}`);
  try { writeFileSync(probe, 'x'); unlinkSync(probe); return null; }
  catch (e) { return (e as NodeJS.ErrnoException).code ?? 'unknown error'; }
}

export function locatePortable(env: NodeJS.ProcessEnv, deps: LocateDeps = defaultLocateDeps()): PortableLocation {
  const P = deps.platform === 'win32' ? path.win32 : path.posix;
  const file = env.PORTABLE_EXECUTABLE_FILE;
  if (!file) return { ok: false, reason: 'This copy was not started from a portable .exe, so there is no original file to update.' };
  if (file.includes('\0') || file.length > 1024 || !P.isAbsolute(file)) return { ok: false, reason: 'The location of the portable .exe could not be determined reliably.' };
  const exePath = P.normalize(file);
  const norm = (p: string) => (deps.platform === 'win32' ? P.normalize(p).toLowerCase() : P.normalize(p));
  if (!/\.exe$/i.test(exePath)) return { ok: false, reason: 'The portable file does not have an .exe extension; refusing to replace it.' };
  if (norm(exePath) === norm(deps.execPath)) return { ok: false, reason: 'The running program is the temporary unpacked copy, not the original portable .exe.' };
  const tmp = norm(deps.tmpDir).replace(/[\\/]+$/, '');
  if (tmp && norm(exePath).startsWith(tmp + P.sep)) return { ok: false, reason: 'The portable .exe is inside the temporary folder (for example it was started from inside an archive). Copy it to a normal folder first.' };
  const dir = P.dirname(exePath);
  const declaredDir = env.PORTABLE_EXECUTABLE_DIR;
  if (declaredDir && norm(declaredDir) !== norm(dir)) return { ok: false, reason: 'The launcher reported two different locations for the portable .exe; refusing to guess.' };
  if (!deps.isFile(exePath)) return { ok: false, reason: 'The original portable .exe no longer exists at the location it was started from.' };
  const w = deps.canWriteDir(dir);
  if (w) return { ok: false, reason: `The folder ${dir} is write-protected (${w}), so the app cannot replace its own file there. ${NOT_WRITABLE_HINT}` };
  return { ok: true, exePath, dir };
}
