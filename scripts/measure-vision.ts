/**
 * Reproducible accuracy numbers for the recognition pipeline on *synthetic* renders (see docs/VISION.md).
 * Usage: npx tsx scripts/measure-vision.ts
 * These are NOT Chess.com screenshots; they measure the pipeline on known piece sets with known ground truth.
 */
import { Chess } from 'chess.js';
import { START_FEN, placementFromFen, rotate180 } from '../shared/chess/fen';
import { recognizeBoard } from '../shared/vision/recognize';
import { builtinTemplates } from '../shared/vision/builtin';
import { learnFromTruth, mergeLearned } from '../shared/vision/learn';
import { mergeTemplateSets, type TemplateSet } from '../shared/vision/classify';
import { renderBoard, THEMES, type PieceStyle } from '../tests/helpers/renderBoard';

// Deterministic pseudo-random game positions.
function positions(n: number, seed = 7): string[] {
  let s = seed;
  const rnd = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const c = new Chess();
    const plies = 8 + Math.floor(rnd() * 70);
    for (let p = 0; p < plies && !c.isGameOver(); p++) {
      const m = c.moves();
      c.move(m[Math.floor(rnd() * m.length)]);
    }
    out.push(c.fen());
  }
  return out;
}

function run(label: string, fens: string[], style: PieceStyle, set: TemplateSet) {
  let pieces = 0, wrong = 0, emptyWrong = 0, confidentlyWrong = 0, boards = 0, boardsPerfect = 0;
  const themes = Object.keys(THEMES);
  fens.forEach((fen, i) => {
    const orientation = i % 2 ? 'black' : 'white';
    const img = renderBoard({ fen, orientation, style, theme: themes[i % themes.length] as keyof typeof THEMES, hintDots: i % 3 === 0 ? ['e4', 'd4'] : [] });
    const rec = recognizeBoard(img, { templates: set });
    boards++;
    if (rec.squares.length !== 64) { wrong += 32; pieces += 32; return; }
    const truth = orientation === 'white' ? placementFromFen(fen) : rotate180(placementFromFen(fen));
    let bad = 0;
    rec.squares.forEach((s, k) => {
      if (truth[k]) pieces++;
      if ((s.piece ?? null) !== (truth[k] ?? null)) {
        bad++; wrong++;
        if (!truth[k]) emptyWrong++;
        if (s.confidence >= 0.45) confidentlyWrong++;
      }
    });
    if (!bad) boardsPerfect++;
  });
  console.log(`${label.padEnd(44)} boards ${boardsPerfect}/${boards} perfect | piece errors ${wrong}/${pieces} (${((100 * wrong) / pieces).toFixed(2)}%) | confidently wrong ${confidentlyWrong} | false pieces ${emptyWrong}`);
}

const fens = positions(24);
const builtin = builtinTemplates();
run('cburnett (training set)', fens, 'cburnett', builtin);
run('flat recolour of cburnett', fens, 'flat', builtin);
run('font glyphs, built-in templates only', fens, 'glyph', builtin);

// "Learn from this board": the user corrects ONE start-position screenshot of the glyph set.
const startImg = renderBoard({ fen: START_FEN, style: 'glyph' });
const startRec = recognizeBoard(startImg, { templates: builtin });
const learned = mergeLearned(null, learnFromTruth(startRec.squares, placementFromFen(START_FEN)));
run('font glyphs, after learning from 1 board', fens, 'glyph', mergeTemplateSets(builtin, learned));
