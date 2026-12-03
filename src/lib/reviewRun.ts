import { mainline } from '../../shared/chess/tree';
import { evalFromLines, practiceFrom, reviewGame, type Fact, type PositionEval, type ReviewMoveInput } from '../../shared/review';
import { formatScore } from '../../shared/uci/parse';
import type { MoveTree } from '../../shared/chess/tree';
import { api } from './api';
import { isTerminal } from './controller';
import { newTag, searchOnce } from './engineRun';
import type { TFn } from './i18n';
import { reviewStore } from './trainStore';

/** The mainline of a tree as review input, plus a key that changes when the game changes. */
export function gameForReview(tree: MoveTree): { moves: ReviewMoveInput[]; fens: string[]; key: string } {
  const ids = mainline(tree);
  const moves: ReviewMoveInput[] = ids.map((id) => {
    const n = tree.nodes[id];
    const before = tree.nodes[n.parent ?? 0];
    const parts = before.fen.split(' ');
    return { nodeId: id, san: n.san, uci: n.uci, color: parts[1] === 'b' ? 'b' : 'w', moveNumber: Number(parts[5]) || 1, fenBefore: before.fen, fenAfter: n.fen };
  });
  const fens = [tree.nodes[0].fen, ...moves.map((m) => m.fenAfter)];
  return { moves, fens, key: `${tree.nodes[0].fen}|${moves.map((m) => m.uci).join(' ')}` };
}

let runToken = 0;

/** Engine evaluations by position (FEN), so the live analysis during a game and the final review never search the same position twice. */
const evalCache = new Map<string, { ev: PositionEval | null; depth: number }>();
const cached = (fen: string, depth: number): { ev: PositionEval | null } | null => {
  const c = evalCache.get(fen);
  return c && c.depth >= depth ? c : null;
};

/** Stop a running review (the search in flight is cancelled; results so far are discarded). */
export function cancelReview(): void {
  runToken++;
  reviewStore.set({ running: false });
  void api.engine.stop().catch(() => undefined);
}

// ---- persistence: finished reviews survive closing the app (localStorage works in the desktop renderer and on the website)
const SAVED_KEY = 'cva.reviews';
interface SavedReview { key: string; depth: number; savedAt: number; evals: Array<PositionEval | null> }
function readSaved(): SavedReview[] {
  try { const v = JSON.parse(localStorage.getItem(SAVED_KEY) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
function writeSaved(key: string, depth: number, evals: Array<PositionEval | null>): void {
  try {
    const rest = readSaved().filter((r) => r.key !== key);
    localStorage.setItem(SAVED_KEY, JSON.stringify([{ key, depth, savedAt: Date.now(), evals }, ...rest].slice(0, 12)));
  } catch { /* storage full or blocked: the review simply is not remembered */ }
}

/** Rate the moves from whatever evaluations exist so far (positions without one stay "unevaluated"; nothing is guessed). */
function publish(key: string, moves: ReviewMoveInput[], evals: Array<PositionEval | null>, extra: Partial<ReturnType<typeof reviewStore.get>>): void {
  const padded = Array.from({ length: moves.length + 1 }, (_, i) => evals[i] ?? null);
  const reviews = reviewGame(moves, padded);
  reviewStore.set({ key, moves, evals: padded, reviews, practice: practiceFrom(moves, reviews, padded), ...extra });
}

/** Load a saved review for this game, if one exists and nothing else is shown for it. Returns true if the screen now shows it. */
export function restoreReview(tree: MoveTree): boolean {
  const { moves, key } = gameForReview(tree);
  if (!moves.length) return false;
  const cur = reviewStore.get();
  if (cur.key === key && cur.reviews.length) return true;
  if (cur.running) return false;
  const saved = readSaved().find((r) => r.key === key && r.evals.length === moves.length + 1);
  if (!saved) return false;
  publish(key, moves, saved.evals, { running: false, done: saved.evals.length, total: saved.evals.length, depth: saved.depth, error: null, drill: null, live: false });
  return true;
}

/**
 * Analyse every position of the main line one after another at full strength (no strength limit), then rate the moves.
 * Positions where the game is over get no engine evaluation; their result comes from the rules.
 */
export async function runReview(tree: MoveTree, depth: number): Promise<void> {
  const { moves, fens, key } = gameForReview(tree);
  if (!moves.length) return;
  const token = ++runToken;
  const evals: Array<PositionEval | null> = [];
  reviewStore.set({ running: true, done: 0, total: fens.length, depth, key, moves, evals: [], reviews: [], practice: [], error: null, drill: null, live: false });
  try {
    for (let i = 0; i < fens.length; i++) {
      if (token !== runToken) return;
      if (isTerminal(fens[i])) { evals.push(null); reviewStore.set({ done: i + 1 }); continue; }
      const hit = cached(fens[i], depth);
      if (hit) { evals.push(hit.ev); reviewStore.set({ done: i + 1 }); continue; }
      const r = await searchOnce({ fen: fens[i], depth, multiPv: 3, purpose: 'review', tag: newTag('review') });
      if (token !== runToken) return;
      if (r.cancelled) { reviewStore.set({ running: false, error: 'The analysis was interrupted by another search. Press Analyse game to continue.' }); return; }
      const ev = evalFromLines(r.lines, r.depth);
      evalCache.set(fens[i], { ev, depth });
      evals.push(ev);
      reviewStore.set({ done: i + 1 });
    }
    publish(key, moves, evals, { running: false, live: false });
    writeSaved(key, depth, evals);
  } catch (e) {
    if (token === runToken) reviewStore.set({ running: false, error: (e as Error).message });
  }
}

/** Start the review for a finished game without the user pressing anything (restores a saved one instead when it exists). */
export function autoReview(tree: MoveTree): void {
  const { moves, key } = gameForReview(tree);
  if (!moves.length) return;
  const cur = reviewStore.get();
  if (cur.running) return;
  if (cur.key === key && cur.reviews.length && !cur.live) return; // already shown
  if (restoreReview(tree) && !reviewStore.get().live) return;
  void runReview(tree, cur.depth);
}

/**
 * Live analysis while a game is being played: evaluate ONE not-yet-known position at the review depth and update the running
 * statistics. Called when the engine is idle (it is the human's turn); a search for the engine's own move supersedes it.
 * Returns true if it did some work (the caller asks again), false if everything is analysed or the search was superseded.
 */
export async function liveStep(tree: MoveTree): Promise<boolean> {
  const { moves, fens, key } = gameForReview(tree);
  const st = reviewStore.get();
  if (!moves.length || st.running) return false;
  const depth = st.depth;
  const next = fens.findIndex((f) => !isTerminal(f) && !cached(f, depth));
  if (next < 0) return false;
  const r = await searchOnce({ fen: fens[next], depth, multiPv: 3, purpose: 'review', tag: newTag('live') }).catch(() => null);
  if (!r || r.cancelled) return false;
  evalCache.set(fens[next], { ev: evalFromLines(r.lines, r.depth), depth });
  if (gameForReview(tree).key !== key || reviewStore.get().running) return true;
  const evals = fens.map((f) => (isTerminal(f) ? null : cached(f, depth)?.ev ?? null));
  publish(key, moves, evals, { running: false, live: true, done: evals.filter(Boolean).length, total: fens.length, depth });
  return true;
}

const SCORE_NA = 'n/a';
export const fmtEval = (s: { kind: 'cp' | 'mate'; value: number } | null): string => (s ? formatScore(s) : SCORE_NA);

/** One sentence per fact, in the user's language. */
export function factText(f: Fact, t: TFn): string {
  const piece = (p: string) => t(`piece_${p}` as never);
  switch (f.k) {
    case 'missedMate': return t('fact_missedMate', { n: f.n, best: f.best });
    case 'allowsMate': return t('fact_allowsMate', { n: f.n, reply: f.reply });
    case 'hangsPiece': return t('fact_hangsPiece', { piece: piece(f.piece), square: f.square, reply: f.reply });
    case 'allowsCapture': return t('fact_allowsCapture', { piece: piece(f.piece), reply: f.reply });
    case 'missedCapture': return t('fact_missedCapture', { piece: piece(f.piece), best: f.best });
    case 'missedCheck': return t('fact_missedCheck', { best: f.best });
    case 'betterMove': return t('fact_betterMove', { best: f.best });
    case 'sacrifice': return t('fact_sacrifice', { piece: piece(f.piece) });
    case 'onlyGoodMove': return t('fact_onlyGoodMove', { pct: Math.round(f.gap * 100) });
    case 'missedWin': return t('fact_missedWin');
    case 'book': return f.name ? t('fact_book', { name: f.name }) : t('fact_bookPlain');
  }
}
