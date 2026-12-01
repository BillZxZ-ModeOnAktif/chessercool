/** Types shared by the Electron main process, the preload bridge and the React renderer. */

export type Score = { kind: 'cp'; value: number } | { kind: 'mate'; value: number };

/** One engine line (a MultiPV entry). `score` is from the point of view of the side to move. */
export interface EngineLine {
  multipv: number;
  depth: number;
  seldepth?: number;
  score: Score;
  bound?: 'lower' | 'upper';
  nodes?: number;
  nps?: number;
  timeMs?: number;
  hashfull?: number;
  /** Principal variation in UCI long algebraic notation (e2e4, e7e8q ...). */
  pv: string[];
}

export interface AnalysisRequest {
  /** Full six-field FEN of the position to analyze. */
  fen: string;
  /** Fixed depth. If omitted together with movetimeMs the search is infinite until stopped. */
  depth?: number;
  /** Fixed thinking time in ms. */
  movetimeMs?: number;
  multiPv: number;
  /** Optional UCI moves (from `fen`) to restrict the root search to (searchmoves). */
  searchMoves?: string[];
  /** Tag so callers can tell their search apart from e.g. a threat search. */
  purpose?: 'main' | 'threat' | 'train' | 'review';
  /** Caller-chosen label echoed back in the result, so independent features can recognise their own searches. */
  tag?: string;
  /** Limit the engine's playing strength (training opponents). Omitted = full strength; the engine is reset to unlimited. */
  strength?: StrengthSpec;
}

/** Ask for a weaker engine. `elo` uses UCI_LimitStrength + UCI_Elo; `skill` uses the older "Skill Level" option (0-20). */
export interface StrengthSpec { elo?: number; skill?: number }

/** How the strength request was actually applied by this engine build (never assumed). */
export interface StrengthApplied {
  mode: 'elo' | 'skill' | 'full' | 'unsupported';
  /** The value sent to the engine (after clamping to the advertised range), if any. */
  value?: number;
  note?: string;
}

/** Which strength-related UCI options the running engine build advertises. */
export interface EngineCapabilities {
  limitStrength: boolean;
  elo: { min: number; max: number } | null;
  skillLevel: { min: number; max: number } | null;
  multiPv: boolean;
  showWdl: boolean;
}

export interface AnalysisUpdate {
  searchId: number;
  request: AnalysisRequest;
  /** Lines of the deepest completed iteration, ordered by multipv. */
  lines: EngineLine[];
  depth: number;
  nodes: number;
  nps: number;
  timeMs: number;
  hashfull?: number;
}

export interface AnalysisResult extends AnalysisUpdate {
  /** What the strength limiter actually did for this search. */
  strengthApplied?: StrengthApplied;
  bestMove: string | null;
  ponder?: string | null;
  /** True when the search was cancelled before it reached its own limits. */
  cancelled: boolean;
}

export type EngineState = 'missing' | 'starting' | 'ready' | 'searching' | 'error' | 'stopped';

export interface EngineStatus {
  state: EngineState;
  /** "Stockfish 19" as reported by the engine's `id name`. */
  name?: string;
  author?: string;
  kind?: 'bundled-full' | 'bundled-lite' | 'custom';
  path?: string;
  threads?: number;
  hashMb?: number;
  maxThreads?: number;
  message?: string;
  /** SHA-256 check of the bundled engine file against the manifest created at packaging time. */
  integrity?: 'verified' | 'mismatch' | 'unchecked';
  /** UCI options the engine build advertises (from its `uci` reply). */
  capabilities?: EngineCapabilities;
}

export interface EngineSettings {
  depth: number;
  multiPv: number;
  threads: number;
  hashMb: number;
  /** 0 = unlimited (depth-limited). */
  movetimeMs: number;
  /** 'depth' stops at `depth`, 'time' at `movetimeMs`, 'infinite' runs until stopped. */
  mode: 'depth' | 'time' | 'infinite';
  autoAnalyze: boolean;
  preferLite: boolean;
}

export interface OverlaySettings {
  showArrows: boolean;
  showHighlights: boolean;
  showCheck: boolean;
  showCaptured: boolean;
  showThreats: boolean;
  arrowCount: number;
  arrowThickness: number; // 1..10 (percent of square)
  highlightOpacity: number; // 0..1
  bestColor: string;
  altColor: string;
  threatColor: string;
}

export interface AppSettings {
  version: 1;
  engine: EngineSettings;
  overlay: OverlaySettings;
  ui: {
    theme: 'dark' | 'midnight' | 'light';
    language: 'en' | 'id';
    boardOrientation: 'white' | 'black';
    boardTheme: 'green' | 'brown' | 'blue' | 'gray';
  };
  updates: {
    checkOnStartup: boolean;
    autoDownload: boolean;
    allowPrerelease: boolean;
  };
  capture: {
    pollIntervalMs: number;
  };
}

export interface HistoryEntry {
  id: number;
  createdAt: string;
  kind: 'fen' | 'pgn' | 'screenshot' | 'capture';
  title: string;
  fen: string;
  pgn?: string | null;
}

export type UpdateEvent =
  | { type: 'disabled'; reason: string }
  | { type: 'checking' }
  | {
      type: 'available'; version: string; currentVersion: string; releaseNotes?: string;
      /** Portable updater: ISO release date, file size in bytes, expected SHA-256, and (if set) why it cannot be applied. */
      releaseDate?: string; size?: number; sha256?: string; blocked?: string;
    }
  | { type: 'not-available'; currentVersion: string }
  | { type: 'progress'; percent: number; bytesPerSecond: number; transferred: number; total: number }
  | { type: 'verifying' }
  | { type: 'downloaded'; version: string; sha256?: string; size?: number }
  | { type: 'applying'; version: string }
  | { type: 'error'; message: string; code?: string };

export interface CaptureSource {
  id: string;
  name: string;
  kind: 'window' | 'screen';
  thumbnail: string; // data URL (small)
  /** True when the title looks like a web-browser window. Always false for displays. */
  isBrowser: boolean;
  browser: string | null;
  /** Page title without the browser name (for display). */
  page: string;
  /** null = this source may be captured; otherwise the reason it is refused (shown in the list). */
  hint: string | null;
  /** Non-blocking remark (for example: the page does not look like Chess.com). */
  warning: string | null;
}

export interface CaptureFrame {
  name: string;
  bytes: Uint8Array;
  width: number;
  height: number;
  capturedAt: number;
}

export interface AppInfo {
  name: string;
  version: string;
  repositoryUrl: string;
  platform: string;
  userDataDir: string;
  packaged: boolean;
  updaterConfigured: boolean;
  /** True when running from the single-file portable .exe (self-update through the portable updater). */
  portable: boolean;
  /** Original portable .exe path when it could be determined reliably. */
  portablePath: string | null;
}
