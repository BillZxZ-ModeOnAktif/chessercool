import { createTree } from '../../shared/chess/tree';
import { validateFen } from '../../shared/chess/fen';
import { exportPgn, type ParsedGame } from '../../shared/chess/pgn';
import { mainline } from '../../shared/chess/tree';
import type { AppState, Action } from './store';
import { api } from './api';
import { clearAnalysisCache, pgnForState } from './controller';
import { START_FEN } from '../../shared/chess/fen';

type D = (a: Action) => void;

export function toast(d: D, kind: 'info' | 'good' | 'warn' | 'bad', text: string): void {
  d({ type: 'toast', toast: { kind, text } });
}

/** Load a validated FEN as a new analysis. Returns an error message or null. */
export async function loadFen(d: D, fen: string, kind: 'fen' | 'screenshot' | 'capture' = 'fen', title?: string, record = true): Promise<string | null> {
  const v = validateFen(fen);
  if (!v.ok || !v.fen) return v.issues[0]?.message ?? 'Invalid FEN';
  d({ type: 'loadTree', tree: createTree(v.fen), title: title ?? 'Position' });
  if (record) api.history.add({ kind, title: title ?? v.fen.split(' ')[0].slice(0, 40), fen: v.fen }).then(() => api.history.list()).then((h) => d({ type: 'history', history: h })).catch(() => undefined);
  return null;
}

export async function loadGame(d: D, g: ParsedGame, name: string, record = true): Promise<void> {
  const ml = mainline(g.tree);
  const title = g.headers.White && g.headers.Black ? `${g.headers.White} – ${g.headers.Black}` : name;
  d({ type: 'loadTree', tree: g.tree, nodeId: ml.length ? ml[ml.length - 1] : 0, headers: g.headers, result: g.result, title });
  const pgn = exportPgn(g.tree, g.headers, g.result);
  if (record) api.history.add({ kind: 'pgn', title: title.slice(0, 190), fen: g.tree.nodes[ml.length ? ml[ml.length - 1] : 0].fen, pgn: pgn.length < 1_900_000 ? pgn : null }).then(() => api.history.list()).then((h) => d({ type: 'history', history: h })).catch(() => undefined);
}

export async function copyText(d: D, text: string, okMsg: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); toast(d, 'good', okMsg); } catch { toast(d, 'bad', 'Clipboard is not available'); }
}

export async function exportPgnFile(d: D, s: AppState): Promise<void> {
  const ok = await api.files.savePgn(pgnForState(s), `${(s.title || 'game').replace(/[^\w\- ]+/g, '').slice(0, 60) || 'game'}.pgn`);
  if (ok) toast(d, 'good', 'PGN saved');
}

/** Throw away the current game/analysis (tree, cached results, running search, live-capture tracking) and start from the initial position. */
export async function newAnalysis(d: D): Promise<void> {
  try { await api.engine.stop(); } catch { /* engine may not be running */ }
  clearAnalysisCache();
  d({ type: 'loadTree', tree: createTree(START_FEN), title: '' });
  window.dispatchEvent(new Event('cva:reset'));
}
