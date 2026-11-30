import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { EngineStatus } from '../../shared/types';
import type { EngineLaunch } from './EngineManager';

export interface LocateInput {
  /** Directory holding the bundled engine files (resources/engine). */
  engineDir: string;
  /** Executable used to run the bundled JavaScript/WASM engine (Electron's own binary in ELECTRON_RUN_AS_NODE mode). */
  nodeExecutable: string;
  preferLite: boolean;
  /** Absolute path chosen by the user through the native file dialog (never taken from the renderer as free text). */
  customPath?: string | null;
}

export const FULL_ENTRY = 'stockfish-19.js';
export const LITE_ENTRY = 'stockfish-19-lite-single.js';

async function isFile(p: string): Promise<boolean> {
  try { return (await stat(p)).isFile(); } catch { return false; }
}

function bundledSpec(nodeExecutable: string, entry: string): EngineLaunch['spec'] {
  return { command: nodeExecutable, args: [entry], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } };
}

/** Ordered list of engines to try. The first that completes the UCI handshake wins. */
export async function resolveLaunchCandidates(input: LocateInput): Promise<{ candidates: EngineLaunch[]; tried: string[] }> {
  const candidates: EngineLaunch[] = [];
  const tried: string[] = [];

  if (input.customPath) {
    tried.push(input.customPath);
    if (await isFile(input.customPath)) {
      const isJs = /\.(c|m)?js$/i.test(input.customPath);
      candidates.push({
        kind: 'custom', label: 'Custom engine', path: input.customPath,
        spec: isJs ? bundledSpec(input.nodeExecutable, input.customPath) : { command: input.customPath, args: [] },
      });
    }
  }

  const full = join(input.engineDir, FULL_ENTRY);
  const lite = join(input.engineDir, LITE_ENTRY);
  const order: Array<['bundled-full' | 'bundled-lite', string]> = input.preferLite
    ? [['bundled-lite', lite], ['bundled-full', full]]
    : [['bundled-full', full], ['bundled-lite', lite]];
  for (const [kind, p] of order) {
    tried.push(p);
    const wasm = p.replace(/\.js$/, '.wasm');
    if ((await isFile(p)) && (await isFile(wasm))) {
      candidates.push({ kind, label: kind === 'bundled-full' ? 'Stockfish 19 (full NNUE)' : 'Stockfish 19 (lite NNUE)', path: p, spec: bundledSpec(input.nodeExecutable, p) });
    }
  }
  return { candidates, tried };
}

function sha256(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    createReadStream(file).on('data', (d) => h.update(d)).on('error', reject).on('end', () => resolve(h.digest('hex')));
  });
}

export interface EngineManifest {
  engine: string;
  version: string;
  license: string;
  files: Record<string, { sha256: string; bytes: number }>;
}

/** Compare the bundled engine files with the manifest written at packaging time. Detects corruption and tampering. */
export async function verifyBundledEngine(engineDir: string, entries: string[]): Promise<{ status: NonNullable<EngineStatus['integrity']>; detail?: string }> {
  let manifest: EngineManifest;
  try {
    manifest = JSON.parse(await readFile(join(engineDir, 'manifest.json'), 'utf8')) as EngineManifest;
  } catch {
    return { status: 'unchecked', detail: 'No manifest found.' };
  }
  for (const entry of entries) {
    for (const name of [entry, entry.replace(/\.js$/, '.wasm')]) {
      const rec = manifest.files[name];
      if (!rec) return { status: 'mismatch', detail: `${name} is not listed in the manifest.` };
      try {
        const st = await stat(join(engineDir, name));
        if (st.size !== rec.bytes) return { status: 'mismatch', detail: `${name} has an unexpected size.` };
        if ((await sha256(join(engineDir, name))) !== rec.sha256) return { status: 'mismatch', detail: `${name} failed its checksum.` };
      } catch {
        return { status: 'mismatch', detail: `${name} is missing.` };
      }
    }
  }
  return { status: 'verified' };
}
