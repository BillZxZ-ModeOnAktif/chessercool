import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { applyPatch, parseSettings } from '../shared/settings';
import type { AppSettings } from '../shared/types';
import type { SerializedTemplateSet } from '../shared/vision/classify';

/** Atomic JSON write: write a temp file, then rename over the target. A crash never leaves a half-written file. */
export function writeJsonAtomic(file: string, data: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  renameSync(tmp, file);
}

export function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

/** Per-user settings in <userData>/settings.json. Always validated; unknown/corrupt fields fall back to defaults. */
export class SettingsStore {
  private current: AppSettings;
  private readonly file: string;

  constructor(userDataDir: string, private readonly cpuCount: number) {
    this.file = join(userDataDir, 'settings.json');
    this.current = parseSettings(readJson(this.file), cpuCount);
    if (!existsSync(this.file)) this.save();
  }

  get(): AppSettings { return this.current; }

  update(patch: unknown): AppSettings {
    this.current = applyPatch(this.current, patch, this.cpuCount);
    this.save();
    return this.current;
  }

  reset(): AppSettings {
    this.current = parseSettings({}, this.cpuCount);
    this.save();
    return this.current;
  }

  private save(): void { writeJsonAtomic(this.file, this.current); }
}

/** Learned piece templates ("Learn from this board") live next to settings so they survive updates. */
export class TemplateStore {
  private readonly file: string;
  constructor(userDataDir: string) { this.file = join(userDataDir, 'learned-templates.json'); }

  load(): SerializedTemplateSet | null {
    const raw = readJson(this.file) as SerializedTemplateSet | undefined;
    if (!raw || raw.version !== 1 || !Array.isArray(raw.templates)) return null;
    return raw;
  }
  save(set: SerializedTemplateSet): void { writeJsonAtomic(this.file, set); }
  clear(): void { writeJsonAtomic(this.file, { version: 1, grid: 24, templates: [] }); }
}
