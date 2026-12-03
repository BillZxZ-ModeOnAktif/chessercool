import { useSyncExternalStore } from 'react';
import type { PositionEval, MoveReview, PracticePosition, ReviewMoveInput } from '../../shared/review';
import type { StrengthApplied } from '../../shared/types';
import type { PresetId } from '../../shared/training';

/** Tiny external store: Train and Review state must survive switching screens, but does not belong in the main reducer. */
function createStore<T extends object>(initial: T) {
  let state = initial;
  const subs = new Set<() => void>();
  return {
    get: () => state,
    set: (patch: Partial<T>) => { state = { ...state, ...patch }; subs.forEach((f) => f()); },
    subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; },
  };
}

export interface TrainState {
  preset: PresetId;
  color: 'white' | 'black' | 'random';
  playing: boolean;
  side: 'white' | 'black';
  thinking: boolean;
  applied: StrengthApplied | null;
  appliedMs: number;
  over: string | null;
  error: string | null;
  /** Bumped on every new game; engine replies carry it so a reply from an abandoned game is dropped. */
  gameId: number;
}

export const trainStore = createStore<TrainState>({
  preset: 'intermediate', color: 'white', playing: false, side: 'white', thinking: false, applied: null, appliedMs: 0, over: null, error: null, gameId: 0,
});

export interface ReviewState {
  running: boolean;
  done: number;
  total: number;
  depth: number;
  /** Identifies the game these results belong to (start position + mainline moves). */
  key: string;
  moves: ReviewMoveInput[];
  evals: Array<PositionEval | null>;
  reviews: MoveReview[];
  practice: PracticePosition[];
  error: string | null;
  /** True while the numbers come from the live analysis of a game in progress (not a finished review). */
  live: boolean;
  /** The mistake currently being practised: the node before it, the node that was played, and the answer once given. */
  drill: { positionId: string; parent: number; mistakeNode: number; answer: { uci: string; grade: 'best' | 'good' | 'wrong' } | null } | null;
}

export const reviewStore = createStore<ReviewState>({
  running: false, done: 0, total: 0, depth: 12, key: '', moves: [], evals: [], reviews: [], practice: [], error: null, drill: null, live: false,
});

export function useStore<T extends object>(store: ReturnType<typeof createStore<T>>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
