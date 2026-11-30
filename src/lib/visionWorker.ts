/// <reference lib="webworker" />
import { builtinTemplates } from '../../shared/vision/builtin';
import { deserializeTemplates, mergeTemplateSets, serializeTemplates, type SerializedTemplateSet, type TemplateSet } from '../../shared/vision/classify';
import { learnFromTruth, mergeLearned } from '../../shared/vision/learn';
import { recognizeBoard, type RecognitionResult } from '../../shared/vision/recognize';
import type { Rect } from '../../shared/vision/image';

export type WorkerRequest =
  | { id: number; type: 'setLearned'; set: SerializedTemplateSet | null }
  | { id: number; type: 'recognize'; width: number; height: number; data: ArrayBuffer; rect?: Rect }
  | { id: number; type: 'learn'; truth: Array<string | null> };

export type WorkerResponse = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string };

let learned: TemplateSet | null = null;
let last: RecognitionResult | null = null;

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const m = e.data;
  try {
    if (m.type === 'setLearned') {
      learned = m.set && m.set.templates.length ? deserializeTemplates(m.set, 'learned') : null;
      ctx.postMessage({ id: m.id, ok: true, result: true } satisfies WorkerResponse);
    } else if (m.type === 'recognize') {
      const templates = mergeTemplateSets(builtinTemplates(), learned);
      const img = { width: m.width, height: m.height, data: new Uint8ClampedArray(m.data) };
      last = recognizeBoard(img, { templates, rect: m.rect });
      ctx.postMessage({ id: m.id, ok: true, result: last } satisfies WorkerResponse);
    } else if (m.type === 'learn') {
      if (!last || last.squares.length !== 64) throw new Error('Nothing to learn from yet.');
      learned = mergeLearned(learned, learnFromTruth(last.squares, m.truth));
      ctx.postMessage({ id: m.id, ok: true, result: serializeTemplates(learned, 'learned') } satisfies WorkerResponse);
    }
  } catch (err) {
    ctx.postMessage({ id: m.id, ok: false, error: (err as Error).message } satisfies WorkerResponse);
  }
};
