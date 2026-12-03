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

/** Stop a running review (the search in flight is cancelled; results so far are discarded). */
export function cancelReview(): void {
  runToken++;
  reviewStore.set({ running: false });
  void api.engine.stop().catch(() => undefined);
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
  reviewStore.set({ running: true, done: 0, total: fens.length, depth, key, moves, evals: [], reviews: [], practice: [], error: null, drill: null });
  try {
    for (let i = 0; i < fens.length; i++) {
      if (token !== runToken) return;
      if (isTerminal(fens[i])) { evals.push(null); reviewStore.set({ done: i + 1 }); continue; }
      const r = await searchOnce({ fen: fens[i], depth, multiPv: 3, purpose: 'review', tag: newTag('review') });
      if (token !== runToken || r.cancelled) return;
      evals.push(evalFromLines(r.lines, r.depth));
      reviewStore.set({ done: i + 1 });
    }
    const reviews = reviewGame(moves, evals);
    reviewStore.set({ running: false, evals, reviews, practice: practiceFrom(moves, reviews, evals) });
  } catch (e) {
    if (token === runToken) reviewStore.set({ running: false, error: (e as Error).message });
  }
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
