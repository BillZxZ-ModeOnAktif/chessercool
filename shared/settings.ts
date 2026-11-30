import { z } from 'zod';
import type { AppSettings } from './types';

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const int = (min: number, max: number, def: number) => z.number().int().min(min).max(max).catch(def);
const num = (min: number, max: number, def: number) => z.number().min(min).max(max).catch(def);
const bool = (def: boolean) => z.boolean().catch(def);

/** Default thread count: leave one core for the UI, cap at 8 (diminishing returns for the bundled WASM build). */
export function defaultThreads(cpuCount: number): number {
  return Math.max(1, Math.min(8, Math.floor(cpuCount) - 1));
}

export function defaultSettings(cpuCount = 4): AppSettings {
  return {
    version: 1,
    engine: { depth: 22, multiPv: 3, threads: defaultThreads(cpuCount), hashMb: 128, movetimeMs: 3000, mode: 'depth', autoAnalyze: true, preferLite: false },
    overlay: {
      showArrows: true, showHighlights: true, showCheck: true, showCaptured: true, showThreats: true,
      arrowCount: 3, arrowThickness: 4, highlightOpacity: 0.45,
      bestColor: '#2fbf71', altColor: '#4aa3ff', threatColor: '#ff5a5f',
    },
    ui: { theme: 'dark', language: 'en', boardOrientation: 'white', boardTheme: 'green' },
    updates: { checkOnStartup: true, autoDownload: false, allowPrerelease: false },
    capture: { pollIntervalMs: 1500 },
  };
}

/**
 * Field-by-field schema: a corrupted or outdated value falls back to its default instead of discarding the whole file,
 * so a bad settings file never locks the user out and never loses unrelated preferences.
 */
export function settingsSchema(cpuCount = 4) {
  const d = defaultSettings(cpuCount);
  return z.object({
    version: z.literal(1).catch(1),
    engine: z.object({
      depth: int(1, 60, d.engine.depth),
      multiPv: int(1, 8, d.engine.multiPv),
      threads: int(1, 64, d.engine.threads),
      hashMb: int(1, 4096, d.engine.hashMb),
      movetimeMs: int(100, 600_000, d.engine.movetimeMs),
      mode: z.enum(['depth', 'time', 'infinite']).catch(d.engine.mode),
      autoAnalyze: bool(d.engine.autoAnalyze),
      preferLite: bool(d.engine.preferLite),
    }).catch(d.engine),
    overlay: z.object({
      showArrows: bool(d.overlay.showArrows),
      showHighlights: bool(d.overlay.showHighlights),
      showCheck: bool(d.overlay.showCheck),
      showCaptured: bool(d.overlay.showCaptured),
      showThreats: bool(d.overlay.showThreats),
      arrowCount: int(0, 8, d.overlay.arrowCount),
      arrowThickness: num(1, 10, d.overlay.arrowThickness),
      highlightOpacity: num(0, 1, d.overlay.highlightOpacity),
      bestColor: hex.catch(d.overlay.bestColor),
      altColor: hex.catch(d.overlay.altColor),
      threatColor: hex.catch(d.overlay.threatColor),
    }).catch(d.overlay),
    ui: z.object({
      theme: z.enum(['dark', 'midnight', 'light']).catch(d.ui.theme),
      language: z.enum(['en', 'id']).catch(d.ui.language),
      boardOrientation: z.enum(['white', 'black']).catch(d.ui.boardOrientation),
      boardTheme: z.enum(['green', 'brown', 'blue', 'gray']).catch(d.ui.boardTheme),
    }).catch(d.ui),
    updates: z.object({
      checkOnStartup: bool(d.updates.checkOnStartup),
      autoDownload: bool(d.updates.autoDownload),
      allowPrerelease: bool(d.updates.allowPrerelease),
    }).catch(d.updates),
    capture: z.object({ pollIntervalMs: int(500, 10_000, d.capture.pollIntervalMs) }).catch(d.capture),
  });
}

/** Validate untrusted input (a settings file or an IPC payload) and fill every gap with defaults. */
export function parseSettings(raw: unknown, cpuCount = 4): AppSettings {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return settingsSchema(cpuCount).parse(source) as AppSettings;
}

type Deep<T> = { [K in keyof T]?: T[K] extends object ? Deep<T[K]> : T[K] };
export type SettingsPatch = Deep<AppSettings>;

/** Apply a partial update and re-validate the result. */
export function applyPatch(current: AppSettings, patch: unknown, cpuCount = 4): AppSettings {
  const p = (patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {}) as Record<string, unknown>;
  const merged: Record<string, unknown> = { ...current };
  for (const key of Object.keys(current) as Array<keyof AppSettings>) {
    const cur = current[key];
    const upd = p[key];
    if (cur && typeof cur === 'object' && upd && typeof upd === 'object') merged[key] = { ...cur, ...upd };
    else if (upd !== undefined && key !== 'version') merged[key] = upd;
  }
  return parseSettings(merged, cpuCount);
}
