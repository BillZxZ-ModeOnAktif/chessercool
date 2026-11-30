import { describe, expect, it } from 'vitest';
import { formatScore, parseBestMove, parseId, parseInfo, parseOption, scoreForWhite, scoreSortValue, scoreToBar, toEngineLine } from '../shared/uci/parse';

describe('UCI parsing (lines in the format Stockfish prints)', () => {
  it('parses a full MultiPV info line', () => {
    const p = parseInfo('info depth 14 seldepth 21 multipv 2 score cp -38 nodes 123456 nps 654321 hashfull 12 tbhits 0 time 188 pv e7e5 g1f3 b8c6');
    expect(p).toMatchObject({ depth: 14, seldepth: 21, multipv: 2, nodes: 123456, nps: 654321, hashfull: 12, timeMs: 188 });
    expect(p?.score).toEqual({ kind: 'cp', value: -38 });
    expect(p?.pv).toEqual(['e7e5', 'g1f3', 'b8c6']);
    const line = toEngineLine(p!);
    expect(line?.multipv).toBe(2);
  });

  it('parses mate scores and bounds', () => {
    expect(parseInfo('info depth 8 multipv 1 score mate 3 nodes 100 pv a1a8')?.score).toEqual({ kind: 'mate', value: 3 });
    expect(parseInfo('info depth 8 multipv 1 score mate -2 nodes 100 pv a1a8')?.score).toEqual({ kind: 'mate', value: -2 });
    const b = parseInfo('info depth 9 score cp 50 lowerbound nodes 10 pv e2e4');
    expect(b?.bound).toBe('lower');
    expect(parseInfo('info depth 9 score cp 50 upperbound nodes 10 pv e2e4')?.bound).toBe('upper');
  });

  it('defaults multipv to 1, ignores non-info lines and info strings, rejects PVs with junk', () => {
    expect(parseInfo('info depth 1 score cp 10 pv e2e4')?.multipv).toBe(1);
    expect(parseInfo('bestmove e2e4')).toBeNull();
    expect(parseInfo('info string NNUE evaluation using nn-xyz.nnue')?.string).toMatch(/NNUE/);
    expect(parseInfo('info depth 1 score cp 10 pv e2e4 NOTAMOVE e7e5')?.pv).toEqual(['e2e4', 'e7e5']);
    expect(toEngineLine(parseInfo('info depth 1 nodes 5')!)).toBeNull(); // no score/pv → not a line
  });

  it('parses bestmove, id and option lines', () => {
    expect(parseBestMove('bestmove e2e4 ponder e7e5')).toEqual({ move: 'e2e4', ponder: 'e7e5' });
    expect(parseBestMove('bestmove (none)')).toEqual({ move: null, ponder: null });
    expect(parseBestMove('bestmove a7a8q')?.move).toBe('a7a8q');
    expect(parseId('id name Stockfish 19')).toEqual({ key: 'name', value: 'Stockfish 19' });
    expect(parseOption('option name Threads type spin default 1 min 1 max 1024')).toMatchObject({ name: 'Threads', type: 'spin', min: 1, max: 1024, default: '1' });
    expect(parseOption('option name Clear Hash type button')?.name).toBe('Clear Hash');
    expect(parseOption('option name Style type combo default Normal var Normal var Aggressive')?.vars).toEqual(['Normal', 'Aggressive']);
  });
});

describe('score presentation', () => {
  it('flips to White perspective and formats', () => {
    expect(scoreForWhite({ kind: 'cp', value: 35 }, 'b')).toEqual({ kind: 'cp', value: -35 });
    expect(scoreForWhite({ kind: 'mate', value: 2 }, 'b')).toEqual({ kind: 'mate', value: -2 });
    expect(formatScore({ kind: 'cp', value: 35 })).toBe('+0.35');
    expect(formatScore({ kind: 'cp', value: -120 })).toBe('-1.20');
    expect(formatScore({ kind: 'cp', value: 0 })).toBe('0.00');
    expect(formatScore({ kind: 'mate', value: 3 })).toBe('#3');
    expect(formatScore({ kind: 'mate', value: -4 })).toBe('#-4');
  });

  it('maps scores to a bar and sorts mates above centipawns', () => {
    expect(scoreToBar({ kind: 'cp', value: 0 })).toBeCloseTo(0.5, 5);
    expect(scoreToBar({ kind: 'cp', value: 600 })).toBeGreaterThan(0.95);
    expect(scoreToBar({ kind: 'mate', value: -1 })).toBe(0);
    expect(scoreSortValue({ kind: 'mate', value: 2 })).toBeGreaterThan(scoreSortValue({ kind: 'cp', value: 5000 }));
    expect(scoreSortValue({ kind: 'mate', value: 2 })).toBeGreaterThan(scoreSortValue({ kind: 'mate', value: 5 }));
  });
});
