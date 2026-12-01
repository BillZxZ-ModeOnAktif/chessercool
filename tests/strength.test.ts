import { describe, expect, it } from 'vitest';
import { EngineManager, type EngineLaunch } from '../electron/engine/EngineManager';
import { START_FEN } from '../shared/chess/fen';
import type { AnalysisRequest, AnalysisResult } from '../shared/types';
import { fakeFactory } from './helpers/fakeEngine';

const launch: EngineLaunch = { kind: 'custom', label: 'fake', path: 'fake', spec: { command: 'fake', args: [] } };
const BASE = ['option name Threads type spin default 1 min 1 max 8', 'option name Hash type spin default 16 min 1 max 1024', 'option name MultiPV type spin default 1 min 1 max 256'];
const FULL = [...BASE, 'option name UCI_LimitStrength type check default false', 'option name UCI_Elo type spin default 1320 min 1320 max 3190', 'option name Skill Level type spin default 20 min 0 max 20'];
const SKILL_ONLY = [...BASE, 'option name Skill Level type spin default 20 min 0 max 20'];

async function run(options: string[], reqs: Array<Partial<AnalysisRequest>>) {
  const { factory, engines } = fakeFactory({ searchMs: 20, options });
  const m = new EngineManager({ factory, updateIntervalMs: 1 });
  await m.start(launch);
  const results: AnalysisResult[] = [];
  for (const r of reqs) {
    const done = new Promise<AnalysisResult>((res) => m.once('result', res as (v: AnalysisResult) => void));
    m.analyze({ fen: START_FEN, depth: 6, multiPv: 1, ...r });
    results.push(await done);
  }
  const caps = m.status().capabilities;
  m.dispose();
  return { results, sent: engines[0].lines.filter((l) => l.startsWith('setoption')), caps };
}

/** These use the scripted UCI peer: they prove which commands EngineManager sends and how it reports them, not how Stockfish plays. */
describe('playing-strength options (scripted UCI peer)', () => {
  it('uses UCI_LimitStrength + UCI_Elo when the engine advertises them', async () => {
    const { results, sent } = await run(FULL, [{ strength: { elo: 1500, skill: 4 } }]);
    expect(sent).toContain('setoption name UCI_LimitStrength value true');
    expect(sent).toContain('setoption name UCI_Elo value 1500');
    expect(results[0].strengthApplied).toEqual({ mode: 'elo', value: 1500, note: undefined });
  });

  it('clamps the Elo to the advertised range and says so', async () => {
    const { results, sent } = await run(FULL, [{ strength: { elo: 900 } }]);
    expect(sent).toContain('setoption name UCI_Elo value 1320');
    expect(results[0].strengthApplied?.value).toBe(1320);
    expect(results[0].strengthApplied?.note).toMatch(/Requested 900/);
  });

  it('falls back to Skill Level when UCI_Elo is missing, and reports that', async () => {
    const { results, sent } = await run(SKILL_ONLY, [{ strength: { elo: 1500, skill: 4 } }]);
    expect(sent).toContain('setoption name Skill Level value 4');
    expect(sent.some((l) => l.includes('UCI_Elo'))).toBe(false);
    expect(results[0].strengthApplied?.mode).toBe('skill');
    expect(results[0].strengthApplied?.note).toMatch(/UCI_Elo is not available/);
  });

  it('sends nothing and reports "unsupported" when the engine has no strength options', async () => {
    const { results, sent } = await run(BASE, [{ strength: { elo: 1500, skill: 4 } }]);
    expect(sent.some((l) => /UCI_|Skill/.test(l))).toBe(false);
    expect(results[0].strengthApplied?.mode).toBe('unsupported');
  });

  it('restores full strength for the next request that has no strength', async () => {
    const { results, sent } = await run(FULL, [{ strength: { elo: 1500 } }, {}]);
    expect(results[1].strengthApplied).toEqual({ mode: 'full' });
    expect(sent.lastIndexOf('setoption name UCI_LimitStrength value false')).toBeGreaterThan(sent.lastIndexOf('setoption name UCI_Elo value 1500'));
    expect(sent).toContain('setoption name Skill Level value 20');
  });

  it('does not resend options that have not changed', async () => {
    const { sent } = await run(FULL, [{ strength: { elo: 1800 } }, { strength: { elo: 1800 } }]);
    expect(sent.filter((l) => l === 'setoption name UCI_Elo value 1800')).toHaveLength(1);
  });

  it('exposes what the engine advertises', async () => {
    const full = await run(FULL, [{}]);
    expect(full.caps).toMatchObject({ limitStrength: true, elo: { min: 1320, max: 3190 }, skillLevel: { min: 0, max: 20 }, multiPv: true });
    const none = await run(BASE, [{}]);
    expect(none.caps).toMatchObject({ limitStrength: false, elo: null, skillLevel: null });
  });
});

import { analysisRequestSchema } from '../shared/ipc';
describe('analysis request validation', () => {
  const base = { fen: START_FEN, multiPv: 1 };
  it('accepts train/review purposes, a tag and a bounded strength', () => {
    expect(analysisRequestSchema.safeParse({ ...base, purpose: 'train', tag: 'train-1', strength: { elo: 1500, skill: 4 } }).success).toBe(true);
    expect(analysisRequestSchema.safeParse({ ...base, purpose: 'review' }).success).toBe(true);
  });
  it('rejects out-of-range or unknown fields', () => {
    expect(analysisRequestSchema.safeParse({ ...base, strength: { skill: 21 } }).success).toBe(false);
    expect(analysisRequestSchema.safeParse({ ...base, strength: { elo: 50 } }).success).toBe(false);
    expect(analysisRequestSchema.safeParse({ ...base, purpose: 'cheat' }).success).toBe(false);
    expect(analysisRequestSchema.safeParse({ ...base, tag: 'x'.repeat(61) }).success).toBe(false);
  });
});
