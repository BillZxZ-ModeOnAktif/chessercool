import type { AnalysisRequest, AnalysisResult } from '../../shared/types';
import { api } from './api';

let counter = 0;
export const newTag = (prefix: string): string => `${prefix}-${Date.now().toString(36)}-${++counter}`;

/**
 * Run one search and resolve with its result, matched by `tag` so independent features (Train, Review, live analysis) never
 * read each other's output. `cancelled` is true when the search was stopped or superseded. Rejects if the engine refuses it
 * or says nothing within `timeoutMs`.
 */
export function searchOnce(req: AnalysisRequest & { tag: string }, timeoutMs = 120_000): Promise<AnalysisResult> {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (fn: () => void) => { if (done) return; done = true; off(); clearTimeout(timer); fn(); };
    const off = api.engine.onResult((r) => { if (r.request.tag === req.tag) finish(() => resolve(r)); });
    const timer = setTimeout(() => finish(() => reject(new Error('The engine did not answer in time.'))), timeoutMs);
    api.engine.analyze(req).catch((e: Error) => finish(() => reject(e)));
  });
}
