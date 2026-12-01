import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { START_FEN, placementFromFen, placementToFen, rotate180 } from '../shared/chess/fen';
import { detectBoard } from '../shared/vision/detect';
import { recognizeBoard } from '../shared/vision/recognize';
import { interpretRecognition } from '../shared/vision/interpret';
import { builtinTemplates } from '../shared/vision/builtin';
import { learnFromTruth, mergeLearned } from '../shared/vision/learn';
import { mergeTemplateSets } from '../shared/vision/classify';
import { renderBoard, THEMES, type PieceStyle } from './helpers/renderBoard';

const MIDGAME = 'r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P1B2/2PBPN2/PP1N1PPP/R2QK2R w KQ - 0 9';
const ENDGAME = '8/5pk1/6p1/3R4/8/6P1/5PK1/3r4 b - - 0 40';

/** Compare recognised pieces (image order) with the expected FEN placement. */
function accuracy(fen: string, orientation: 'white' | 'black', opts: Parameters<typeof renderBoard>[0] extends infer _ ? Partial<Parameters<typeof renderBoard>[0]> : never = {}, templates = builtinTemplates()) {
  const img = renderBoard({ fen, orientation, ...opts });
  const rec = recognizeBoard(img, { templates });
  if (rec.squares.length !== 64) throw new Error(`recognition failed: ${rec.error}`);
  const truthFen = placementFromFen(fen);
  const truthImage = orientation === 'white' ? truthFen : rotate180(truthFen);
  let wrong = 0;
  const bad: string[] = [];
  rec.squares.forEach((s, i) => {
    if ((s.piece ?? null) !== (truthImage[i] ?? null)) { wrong++; bad.push(`${i}:${truthImage[i] ?? '.'}→${s.piece ?? '.'}`); }
  });
  return { rec, wrong, bad, img };
}

describe('board detection', () => {
  for (const theme of Object.keys(THEMES)) {
    it(`finds the board in a full-page screenshot (${theme} theme)`, () => {
      const img = renderBoard({ fen: START_FEN, theme, boardX: 190, boardY: 57, boardSize: 560 });
      const det = detectBoard(img);
      expect(det).not.toBeNull();
      expect(Math.abs(det!.rect.x - 190)).toBeLessThanOrEqual(2);
      expect(Math.abs(det!.rect.y - 57)).toBeLessThanOrEqual(2);
      expect(Math.abs(det!.rect.size - 560)).toBeLessThanOrEqual(3);
      expect(det!.confidence).toBeGreaterThan(0.8);
    });
  }

  it('handles different image and board sizes', () => {
    for (const [w, h, x, y, s] of [[1280, 800, 300, 40, 720], [640, 480, 20, 10, 400], [1920, 1080, 600, 100, 800]] as const) {
      const img = renderBoard({ fen: MIDGAME, width: w, height: h, boardX: x, boardY: y, boardSize: s });
      const det = detectBoard(img);
      expect(det, `${w}x${h}`).not.toBeNull();
      expect(Math.abs(det!.rect.x - x)).toBeLessThanOrEqual(3);
      expect(Math.abs(det!.rect.size - s)).toBeLessThanOrEqual(4);
    }
  });

  it('finds the board wherever it sits in a dark-background page (regression: background + dark square looked like a board)', () => {
    const cases: Array<[number, number, number, number, number]> = [];
    for (const [x, y, sz] of [[120, 60, 640], [190, 60, 640], [300, 60, 640], [120, 70, 640], [120, 60, 720]] as const) cases.push([1280, 800, x, y, sz]);
    for (const [x, y, sz] of [[400, 100, 800], [100, 150, 720]] as const) cases.push([1920, 1080, x, y, sz]);
    for (const theme of ['green', 'brown', 'blue']) {
      for (const [w, h, x, y, s] of cases) {
        const det = detectBoard(renderBoard({ fen: MIDGAME, theme, width: w, height: h, boardX: x, boardY: y, boardSize: s, chrome: true }));
        expect(det, `${theme} ${w}x${h} board ${x},${y},${s}`).not.toBeNull();
        expect(Math.abs(det!.rect.x - x), `x ${theme} ${x},${y},${s}`).toBeLessThanOrEqual(4);
        expect(Math.abs(det!.rect.y - y), `y ${theme} ${x},${y},${s}`).toBeLessThanOrEqual(4);
        expect(Math.abs(det!.rect.size - s), `size ${theme} ${x},${y},${s}`).toBeLessThanOrEqual(5);
      }
    }
  }, 120_000);

  it('returns null for an image without a board', () => {
    const img = { width: 300, height: 300, data: new Uint8ClampedArray(300 * 300 * 4).fill(120) };
    expect(detectBoard(img)).toBeNull();
  });
});

describe('piece recognition on the training piece set (cburnett)', () => {
  for (const [name, fen] of [['start position', START_FEN], ['middlegame', MIDGAME], ['endgame', ENDGAME]] as const) {
    for (const orientation of ['white', 'black'] as const) {
      it(`${name}, ${orientation} at the bottom`, () => {
        const { wrong, bad } = accuracy(fen, orientation);
        expect(wrong, bad.join(' ')).toBe(0);
      });
    }
  }

  it('ignores legal-move hint dots and coordinate labels', () => {
    const { wrong, bad } = accuracy(MIDGAME, 'white', { hintDots: ['e5', 'g5', 'a4', 'h4'], coordinates: true });
    expect(wrong, bad.join(' ')).toBe(0);
  });

  it('reads pieces on tinted last-move squares', () => {
    const { wrong, bad } = accuracy(MIDGAME, 'white', { highlight: ['d3', 'f3'] });
    expect(wrong, bad.join(' ')).toBe(0);
  });
});

describe('robustness to unseen styling (flat colours; measured, not assumed)', () => {
  it('recognises flat-coloured variants of the training silhouettes', () => {
    let wrong = 0;
    for (const theme of ['green', 'brown', 'blue', 'purple']) {
      wrong += accuracy(MIDGAME, 'white', { style: 'flat', theme }).wrong;
      wrong += accuracy(START_FEN, 'black', { style: 'flat', theme }).wrong;
    }
    expect(wrong).toBe(0);
  });
});

describe('held-out piece set (font glyphs the classifier never saw)', () => {
  it('is recognised as unfamiliar, never confidently wrong, and review is forced', () => {
    const before = accuracy(START_FEN, 'white', { style: 'glyph' });
    expect(before.rec.unfamiliarStyle).toBe(true);
    const confidentlyWrong = before.rec.squares.filter((s, i) => (s.piece ?? null) !== (placementFromFen(START_FEN)[i] ?? null) && s.confidence >= 0.45);
    expect(confidentlyWrong.length).toBe(0);
    const r = interpretRecognition(before.rec, { orientation: 'white', turn: 'w' });
    expect(r.needsReview).toBe(true);
    expect(r.reasons.join(' ')).toMatch(/not familiar/);
  });

  it('learning from one corrected board makes a different position in that style almost fully correct', () => {
    const style: PieceStyle = 'glyph';
    const first = accuracy(START_FEN, 'white', { style });
    const learned = learnFromTruth(first.rec.squares, placementFromFen(START_FEN));
    const set = mergeTemplateSets(builtinTemplates(), mergeLearned(null, learned));
    const after = accuracy(MIDGAME, 'white', { style }, set);
    expect(after.rec.unfamiliarStyle).toBe(false);
    expect(after.wrong).toBeLessThanOrEqual(2);
  });

  it('known styles are not flagged as unfamiliar', () => {
    for (const style of ['cburnett', 'flat'] as PieceStyle[]) {
      expect(accuracy(MIDGAME, 'white', { style }).rec.unfamiliarStyle, style).toBe(false);
    }
  });
});

describe('interpretation', () => {
  it('turns a recognised start position into the correct FEN', () => {
    const { rec } = accuracy(START_FEN, 'white');
    const r = interpretRecognition(rec, { orientation: 'white', turn: 'w' });
    expect(r.fen).toBe(START_FEN);
    expect(r.needsReview).toBe(false);
  });

  it('detects black-at-the-bottom automatically', () => {
    const { rec } = accuracy(START_FEN, 'black');
    const r = interpretRecognition(rec, { turn: 'w' });
    expect(r.orientation).toBe('black');
    expect(placementToFen(r.placement)).toBe(START_FEN.split(' ')[0]);
    expect(r.orientationConfidence).toBeGreaterThan(0.5);
  });

  it('detects orientation in a middlegame and an endgame', () => {
    for (const fen of [MIDGAME, ENDGAME]) {
      for (const o of ['white', 'black'] as const) {
        const { rec } = accuracy(fen, o);
        const r = interpretRecognition(rec, { turn: 'auto' });
        expect(r.orientation, `${fen} ${o}`).toBe(o);
      }
    }
  });

  it('reads side to move from the last-move highlight and flags assumptions otherwise', () => {
    // After 1.e4 the highlighted squares are e2/e4 and Black is to move.
    const chess = new Chess();
    chess.move('e4');
    const img = renderBoard({ fen: chess.fen(), highlight: ['e2', 'e4'] });
    const rec = recognizeBoard(img, { templates: builtinTemplates() });
    const r = interpretRecognition(rec, { orientation: 'white' });
    expect(r.turn).toBe('b');
    expect(r.turnSource).toBe('last-move');

    const plain = recognizeBoard(renderBoard({ fen: chess.fen() }), { templates: builtinTemplates() });
    const r2 = interpretRecognition(plain, { orientation: 'white' });
    expect(r2.turnSource).toBe('assumed');
    expect(r2.needsReview).toBe(true);
  });

  it('never silently accepts an impossible position', () => {
    // Two white kings.
    const bad = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNK w - - 0 1';
    const { rec } = accuracy(bad, 'white');
    const r = interpretRecognition(rec, { orientation: 'white', turn: 'w' });
    expect(r.issues.length).toBeGreaterThan(0);
    expect(r.needsReview).toBe(true);
  });
});

describe('manual calibration', () => {
  it('accepts a user-supplied rectangle', () => {
    const img = renderBoard({ fen: MIDGAME, boardX: 211, boardY: 33, boardSize: 480 });
    const rec = recognizeBoard(img, { templates: builtinTemplates(), rect: { x: 211, y: 33, size: 480 } });
    expect(rec.error).toBeUndefined();
    expect(rec.squares.length).toBe(64);
  });

  it('rejects a rectangle that is not a board', () => {
    const img = renderBoard({ fen: MIDGAME });
    const rec = recognizeBoard(img, { templates: builtinTemplates(), rect: { x: 5, y: 5, size: 100 } });
    expect(rec.error).toBeTruthy();
  });
});
