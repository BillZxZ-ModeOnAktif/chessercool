import { z } from 'zod';
import type { AnalysisRequest, AnalysisResult, AnalysisUpdate, AppInfo, AppSettings, CaptureFrame, CaptureSource, EngineStatus, HistoryEntry, UpdateEvent } from './types';
import type { UpdateHistoryEntry } from './updateHistory';
import type { SettingsPatch } from './settings';
import type { SerializedTemplateSet } from './vision/classify';

/** The API the preload script exposes as `window.cva`. */
export interface CvaApi {
  app: {
    info(): Promise<AppInfo>;
    openExternal(url: string): Promise<boolean>;
    openLogFolder(): Promise<void>;
  };
  settings: {
    get(): Promise<AppSettings>;
    update(patch: SettingsPatch): Promise<AppSettings>;
    reset(): Promise<AppSettings>;
  };
  engine: {
    status(): Promise<EngineStatus>;
    start(): Promise<EngineStatus>;
    restart(): Promise<EngineStatus>;
    analyze(req: AnalysisRequest): Promise<number>;
    stop(): Promise<void>;
    chooseExecutable(): Promise<EngineStatus | null>;
    useBundled(): Promise<EngineStatus>;
    onStatus(cb: (s: EngineStatus) => void): () => void;
    onUpdate(cb: (u: AnalysisUpdate) => void): () => void;
    onResult(cb: (r: AnalysisResult) => void): () => void;
  };
  files: {
    openPgn(): Promise<{ name: string; text: string } | null>;
    savePgn(text: string, suggestedName: string): Promise<boolean>;
    openImage(): Promise<{ name: string; bytes: Uint8Array } | null>;
  };
  capture: {
    listSources(): Promise<CaptureSource[]>;
    grab(req: { sourceId: string; attested: boolean }): Promise<CaptureFrame>;
    /** Browser build only: open the browser's own tab/window picker (needs a click) and return the chosen source. */
    pick?(): Promise<CaptureSource | null>;
  };
  history: {
    list(): Promise<HistoryEntry[]>;
    add(e: Omit<HistoryEntry, 'id' | 'createdAt'>): Promise<HistoryEntry>;
    remove(id: number): Promise<void>;
    clear(): Promise<void>;
  };
  templates: {
    load(): Promise<SerializedTemplateSet | null>;
    save(set: SerializedTemplateSet): Promise<void>;
    clear(): Promise<void>;
  };
  updater: {
    check(): Promise<void>;
    download(): Promise<void>;
    install(): Promise<boolean>;
    history(): Promise<UpdateHistoryEntry[]>;
    onEvent(cb: (e: UpdateEvent) => void): () => void;
  };
}

declare global {
  interface Window { cva: CvaApi }
}

// ---------------------------------------------------------------- argument schemas (validated in the main process)

export const analysisRequestSchema = z.object({
  fen: z.string().min(10).max(120),
  depth: z.number().int().min(1).max(60).optional(),
  movetimeMs: z.number().int().min(50).max(3_600_000).optional(),
  multiPv: z.number().int().min(1).max(32),
  searchMoves: z.array(z.string().regex(/^[a-h][1-8][a-h][1-8][qrbn]?$/)).max(64).optional(),
  purpose: z.enum(['main', 'threat', 'train', 'review']).optional(),
  tag: z.string().max(60).optional(),
  strength: z.object({
    elo: z.number().int().min(100).max(4000).optional(),
    skill: z.number().int().min(0).max(20).optional(),
  }).optional(),
});

export const historyAddSchema = z.object({
  kind: z.enum(['fen', 'pgn', 'screenshot', 'capture']),
  title: z.string().min(1).max(200),
  fen: z.string().min(10).max(120),
  pgn: z.string().max(2_000_000).nullable().optional(),
});

export const templateSetSchema = z.object({
  version: z.literal(1),
  grid: z.literal(24),
  templates: z.array(z.object({
    t: z.enum(['p', 'n', 'b', 'r', 'q', 'k']),
    b64: z.string().max(2000),
    nb64: z.string().max(2000),
    aspect: z.number().min(0.1).max(10),
    src: z.enum(['builtin', 'learned']).optional(),
  })).max(400),
  whiteLum: z.number().min(0).max(1).optional(),
  blackLum: z.number().min(0).max(1).optional(),
});

export const captureGrabSchema = z.object({ sourceId: z.string().regex(/^(window|screen):\d{1,20}:\d{1,10}$/, 'Invalid capture source id'), attested: z.boolean() });
export const savePgnSchema = z.object({ text: z.string().max(20_000_000), suggestedName: z.string().max(120) });

/** Only these origins may be opened in the user's browser. */
export function isAllowedExternalUrl(url: string, repoUrl: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return false;
    const r = new URL(repoUrl);
    return (u.hostname === r.hostname && u.pathname.startsWith(r.pathname)) ||
      (u.hostname === 'www.chess.com' || u.hostname === 'stockfishchess.org' || u.hostname === 'github.com');
  } catch {
    return false;
  }
}
