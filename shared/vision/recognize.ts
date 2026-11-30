import { classifySquare, type Classification, type TemplateSet } from './classify';
import { detectBoard, gridScore, type BoardDetection } from './detect';
import type { RGB, RGBAImage, Rect } from './image';
import { extractSquare, type SquareFeatures } from './squares';

export interface SquareRecognition {
  /** Image order: 0 = top-left on screen. */
  index: number;
  /** FEN letter or null when empty. */
  piece: string | null;
  /** 1 for confident empty squares, else the classifier's confidence. */
  confidence: number;
  tinted: boolean;
  /** Best alternative guesses (for the correction UI). */
  alternatives: string[];
  features: SquareFeatures;
  classification: Classification | null;
}

export interface RecognitionResult {
  detection: BoardDetection | null;
  rect: Rect | null;
  light: RGB | null;
  dark: RGB | null;
  squares: SquareRecognition[];
  /** Median distance between the pieces on the board and their closest known template (lower = more familiar). */
  styleDistance: number | null;
  /** True when the piece art does not resemble anything the classifier knows → every piece needs confirmation. */
  unfamiliarStyle: boolean;
  /** Why recognition stopped early, if it did. */
  error?: string;
}

export interface RecognizeOptions {
  /** Use this board rectangle instead of auto-detecting (manual calibration). */
  rect?: Rect;
  templates: TemplateSet;
}

/** Locate the board and classify all 64 squares. Pure function over pixels. */
export function recognizeBoard(img: RGBAImage, opts: RecognizeOptions): RecognitionResult {
  let detection: BoardDetection | null = null;
  let rect: Rect | null = null;
  let light: RGB | null = null, dark: RGB | null = null;

  if (opts.rect) {
    const g = gridScore(img, opts.rect);
    rect = opts.rect;
    light = g.light.map(Math.round) as RGB;
    dark = g.dark.map(Math.round) as RGB;
    detection = { rect, light, dark, confidence: g.score };
    if (g.score < 0.2) {
      return { detection, rect, light, dark, squares: [], styleDistance: null, unfamiliarStyle: false, error: 'The selected rectangle does not look like a chessboard.' };
    }
  } else {
    detection = detectBoard(img);
    if (!detection) return { detection: null, rect: null, light: null, dark: null, squares: [], styleDistance: null, unfamiliarStyle: false, error: 'No chessboard was found in this image.' };
    rect = detection.rect; light = detection.light; dark = detection.dark;
  }

  const squares: SquareRecognition[] = [];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const features = extractSquare(img, rect, row, col, { light, dark });
      if (!features.isPiece) {
        squares.push({ index: row * 8 + col, piece: null, confidence: features.area > 0.05 && features.area < 0.11 ? 0.7 : 1, tinted: features.tinted, alternatives: [], features, classification: null });
        continue;
      }
      const c = classifySquare(features, opts.templates);
      squares.push({
        index: row * 8 + col, piece: c.piece, confidence: c.confidence, tinted: features.tinted,
        alternatives: c.ranking.slice(1, 3).map((r) => (c.color === 'w' ? r.type.toUpperCase() : r.type)),
        features, classification: c,
      });
    }
  }
  const d1 = squares.filter((q) => q.classification).map((q) => q.classification!.ranking[0].dist).sort((a, b) => a - b);
  const styleDistance = d1.length >= 4 ? d1[d1.length >> 1] : null;
  const unfamiliarStyle = styleDistance !== null && styleDistance > UNFAMILIAR_STYLE_DISTANCE;
  if (unfamiliarStyle) {
    // Do not let an unfamiliar piece set look confident: cap every piece below the review threshold.
    for (const q of squares) if (q.piece) q.confidence = Math.min(q.confidence, 0.4);
  }
  return { detection, rect, light, dark, squares, styleDistance, unfamiliarStyle };
}

/** Known styles measure ≈0.06–0.11 in tests; a different piece set measured ≈0.17. */
export const UNFAMILIAR_STYLE_DISTANCE = 0.13;
