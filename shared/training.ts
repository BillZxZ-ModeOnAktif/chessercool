import type { StrengthSpec } from './types';

/**
 * Training opponents. Every preset is expressed ONLY through UCI options the engine build advertises (UCI_LimitStrength/UCI_Elo,
 * Skill Level) plus a time budget; EngineManager checks what the engine supports and reports what it applied.
 *
 * Honest limits: Stockfish's UCI_Elo scale starts at 1320 and is calibrated for a specific time control, so "Beginner" is the
 * weakest the engine can be set (about 1320 on that scale) and real strength varies with the time given. Nothing is faked or
 * randomised on top: the moves are the engine's own, at the requested limit.
 */
export type PresetId = 'beginner' | 'casual' | 'intermediate' | 'advanced' | 'expert' | 'maximum';

export interface TrainingPreset {
  id: PresetId;
  /** UCI_Elo target, or null for full strength. */
  elo: number | null;
  /** Skill Level (0-20) used if the engine has no UCI_Elo. */
  skill: number;
  /** Thinking time per move. */
  movetimeMs: number;
}

export const TRAINING_PRESETS: readonly TrainingPreset[] = [
  { id: 'beginner', elo: 1320, skill: 0, movetimeMs: 150 },
  { id: 'casual', elo: 1500, skill: 4, movetimeMs: 250 },
  { id: 'intermediate', elo: 1800, skill: 9, movetimeMs: 400 },
  { id: 'advanced', elo: 2200, skill: 13, movetimeMs: 700 },
  { id: 'expert', elo: 2600, skill: 17, movetimeMs: 1000 },
  { id: 'maximum', elo: null, skill: 20, movetimeMs: 1500 },
];

export function presetById(id: string): TrainingPreset {
  return TRAINING_PRESETS.find((p) => p.id === id) ?? TRAINING_PRESETS[2];
}

/** The `strength` request for a preset; undefined (= full strength, limiter off) for Maximum. */
export function strengthFor(p: TrainingPreset): StrengthSpec | undefined {
  return p.elo === null ? undefined : { elo: p.elo, skill: p.skill };
}
