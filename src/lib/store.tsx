import { createContext, useContext, type Dispatch } from 'react';
import { START_FEN } from '../../shared/chess/fen';
import type { PgnHeaders } from '../../shared/chess/pgn';
import { addLine, addMove, createTree, deleteSubtree, promoteToMain, type MoveTree } from '../../shared/chess/tree';
import type { AnalysisResult, AnalysisUpdate, AppInfo, AppSettings, EngineStatus, HistoryEntry, Score, UpdateEvent } from '../../shared/types';

export type DialogKind = null | 'fen' | 'pgn' | 'shot' | 'capture';
export type ViewKind = 'analysis' | 'settings' | 'train' | 'review';

export interface UpdateInfo {
  status: 'never' | 'checking' | 'uptodate' | 'available' | 'downloading' | 'verifying' | 'downloaded' | 'applying' | 'error' | 'disabled';
  latest: string | null;
  percent: number;
  bytesPerSecond: number;
  transferred: number;
  total: number;
  error: string | null;
  reason: string | null;
  checkedAt: number | null;
  notes: string | null;
  /** Portable updater details (null/none when the installer-based updater is in use). */
  releaseDate: string | null;
  size: number | null;
  sha256: string | null;
  verify: 'none' | 'verifying' | 'verified' | 'failed';
  /** Why the update cannot be applied here (for example a write-protected folder). */
  blocked: string | null;
}
export const initialUpdateInfo: UpdateInfo = {
  status: 'never', latest: null, percent: 0, bytesPerSecond: 0, transferred: 0, total: 0, error: null, reason: null, checkedAt: null, notes: null,
  releaseDate: null, size: null, sha256: null, verify: 'none', blocked: null,
};

const VERIFY_FAILURES = new Set(['checksum-mismatch', 'size-mismatch', 'invalid-file']);

/** Fold an updater event into the long-lived update panel state. */
export function reduceUpdateInfo(u: UpdateInfo, e: UpdateEvent, now = Date.now()): UpdateInfo {
  switch (e.type) {
    case 'checking': return { ...u, status: 'checking', error: null };
    case 'available': return {
      ...u, status: 'available', latest: e.version, notes: e.releaseNotes ?? null, error: null, checkedAt: now, percent: 0, bytesPerSecond: 0, transferred: 0, total: 0,
      releaseDate: e.releaseDate ?? null, size: e.size ?? null, sha256: e.sha256 ?? null, verify: 'none', blocked: e.blocked ?? null,
    };
    case 'not-available': return { ...u, status: 'uptodate', latest: e.currentVersion, notes: null, error: null, checkedAt: now, releaseDate: null, size: null, sha256: null, verify: 'none', blocked: null };
    case 'progress': return { ...u, status: 'downloading', percent: e.percent, bytesPerSecond: e.bytesPerSecond, transferred: e.transferred, total: e.total, verify: 'none', error: null };
    case 'verifying': return { ...u, status: 'verifying', verify: 'verifying', percent: 100 };
    case 'downloaded': return { ...u, status: 'downloaded', latest: e.version, percent: 100, error: null, verify: 'verified', sha256: e.sha256 ?? u.sha256, size: e.size ?? u.size };
    case 'applying': return { ...u, status: 'applying', error: null };
    case 'disabled': return { ...u, status: 'disabled', reason: e.reason };
    case 'error': return { ...u, status: 'error', error: e.message, checkedAt: now, verify: e.code && VERIFY_FAILURES.has(e.code) ? 'failed' : u.verify === 'verifying' ? 'none' : u.verify };
  }
}

export interface Toast { id: number; kind: 'info' | 'good' | 'warn' | 'bad'; text: string }

export interface ThreatInfo { fen: string; move: string; score: Score; pv: string[] }

export interface AltEval { nodeId: number; san: string; score: Score | null; depth: number; reply: string | null; fenAfter: string; pending: boolean }

export interface AppState {
  ready: boolean;
  settings: AppSettings | null;
  info: AppInfo | null;
  engine: EngineStatus;
  tree: MoveTree;
  nodeId: number;
  headers: PgnHeaders;
  gameResult: string;
  title: string;
  orientation: 'white' | 'black';
  analysis: { fen: string | null; update: AnalysisUpdate | null; result: AnalysisResult | null; running: boolean; fromCache: boolean; error: string | null };
  threat: ThreatInfo | null;
  selectedLine: number | null;
  paused: boolean;
  refreshNonce: number;
  view: ViewKind;
  dialog: DialogKind;
  history: HistoryEntry[];
  toasts: Toast[];
  updateEvent: UpdateEvent | null;
  updateInfo: UpdateInfo;
  alt: { running: boolean; parent: number | null; items: AltEval[] };
  hasPosition: boolean;
}

export const initialState: AppState = {
  ready: false, settings: null, info: null,
  engine: { state: 'starting' },
  tree: createTree(START_FEN), nodeId: 0, headers: {}, gameResult: '*', title: '', orientation: 'white',
  analysis: { fen: null, update: null, result: null, running: false, fromCache: false, error: null },
  threat: null, selectedLine: null, paused: false, refreshNonce: 0,
  view: 'analysis', dialog: null, history: [], toasts: [], updateEvent: null, updateInfo: initialUpdateInfo,
  alt: { running: false, parent: null, items: [] },
  hasPosition: true,
};

export type Action =
  | { type: 'init'; settings: AppSettings; info: AppInfo; engine: EngineStatus; history: HistoryEntry[] }
  | { type: 'settings'; settings: AppSettings }
  | { type: 'engine'; status: EngineStatus }
  | { type: 'loadTree'; tree: MoveTree; nodeId?: number; headers?: PgnHeaders; result?: string; title: string }
  | { type: 'goto'; nodeId: number }
  | { type: 'playMove'; from: string; to: string; promotion?: string }
  | { type: 'addLine'; pv: string[] }
  | { type: 'deleteNode'; nodeId: number }
  | { type: 'promoteNode'; nodeId: number }
  | { type: 'orientation'; value: 'white' | 'black' }
  | { type: 'analysisStart'; fen: string; fromCache?: boolean }
  | { type: 'analysisCached'; fen: string; result: AnalysisResult }
  | { type: 'analysisUpdate'; update: AnalysisUpdate }
  | { type: 'analysisResult'; result: AnalysisResult }
  | { type: 'analysisError'; message: string }
  | { type: 'analysisStopped' }
  | { type: 'threat'; threat: ThreatInfo | null }
  | { type: 'selectLine'; multipv: number | null }
  | { type: 'paused'; value: boolean }
  | { type: 'refresh' }
  | { type: 'view'; view: ViewKind }
  | { type: 'dialog'; dialog: DialogKind }
  | { type: 'history'; history: HistoryEntry[] }
  | { type: 'toast'; toast: Omit<Toast, 'id'> }
  | { type: 'dismissToast'; id: number }
  | { type: 'updateEvent'; event: UpdateEvent | null }
  | { type: 'alt'; alt: AppState['alt'] };

let toastSeq = 1;

export function reducer(s: AppState, a: Action): AppState {
  switch (a.type) {
    case 'init':
      return { ...s, ready: true, settings: a.settings, info: a.info, engine: a.engine, history: a.history, orientation: a.settings.ui.boardOrientation };
    case 'settings':
      return { ...s, settings: a.settings };
    case 'engine':
      return { ...s, engine: a.status };
    case 'loadTree':
      return {
        ...s, tree: a.tree, nodeId: a.nodeId ?? 0, headers: a.headers ?? {}, gameResult: a.result ?? '*', title: a.title,
        analysis: { fen: null, update: null, result: null, running: false, fromCache: false, error: null },
        threat: null, selectedLine: null, paused: false, alt: { running: false, parent: null, items: [] }, hasPosition: true,
      };
    case 'goto':
      return s.tree.nodes[a.nodeId] ? { ...s, nodeId: a.nodeId, selectedLine: null } : s;
    case 'playMove': {
      try {
        const r = addMove(s.tree, s.nodeId, { from: a.from, to: a.to, promotion: a.promotion });
        return { ...s, tree: r.tree, nodeId: r.id, selectedLine: null };
      } catch {
        return s;
      }
    }
    case 'addLine': {
      const { tree, ids } = addLine(s.tree, s.nodeId, a.pv);
      return ids.length ? { ...s, tree, nodeId: ids[0], selectedLine: null } : s;
    }
    case 'deleteNode': {
      const node = s.tree.nodes[a.nodeId];
      if (!node || node.parent === null) return s;
      const tree = deleteSubtree(s.tree, a.nodeId);
      const stillThere = !!tree.nodes[s.nodeId];
      return { ...s, tree, nodeId: stillThere ? s.nodeId : node.parent };
    }
    case 'promoteNode':
      return { ...s, tree: promoteToMain(s.tree, a.nodeId) };
    case 'orientation':
      return { ...s, orientation: a.value };
    case 'analysisStart':
      return { ...s, analysis: { fen: a.fen, update: null, result: null, running: true, fromCache: false, error: null } };
    case 'analysisCached':
      return { ...s, analysis: { fen: a.fen, update: null, result: a.result, running: false, fromCache: true, error: null } };
    case 'analysisUpdate':
      return s.analysis.fen === a.update.request.fen ? { ...s, analysis: { ...s.analysis, update: a.update, running: true } } : s;
    case 'analysisResult':
      return s.analysis.fen === a.result.request.fen ? { ...s, analysis: { ...s.analysis, update: null, result: a.result, running: false } } : s;
    case 'analysisError':
      return { ...s, analysis: { ...s.analysis, running: false, error: a.message } };
    case 'analysisStopped':
      return { ...s, analysis: { ...s.analysis, running: false } };
    case 'threat':
      return { ...s, threat: a.threat };
    case 'selectLine':
      return { ...s, selectedLine: a.multipv };
    case 'paused':
      return { ...s, paused: a.value };
    case 'refresh':
      return { ...s, refreshNonce: s.refreshNonce + 1, paused: false };
    case 'view':
      return { ...s, view: a.view };
    case 'dialog':
      return { ...s, dialog: a.dialog };
    case 'history':
      return { ...s, history: a.history };
    case 'toast':
      return { ...s, toasts: [...s.toasts.slice(-3), { ...a.toast, id: toastSeq++ }] };
    case 'dismissToast':
      return { ...s, toasts: s.toasts.filter((t) => t.id !== a.id) };
    case 'updateEvent':
      return { ...s, updateEvent: a.event, updateInfo: a.event ? reduceUpdateInfo(s.updateInfo, a.event) : s.updateInfo };
    case 'alt':
      return { ...s, alt: a.alt };
    default:
      return s;
  }
}

export const StateContext = createContext<AppState>(initialState);
export const DispatchContext = createContext<Dispatch<Action>>(() => undefined);
export const useAppState = () => useContext(StateContext);
export const useDispatch = () => useContext(DispatchContext);

export function currentFen(s: AppState): string {
  return s.tree.nodes[s.nodeId].fen;
}
