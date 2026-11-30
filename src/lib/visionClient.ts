import type { SerializedTemplateSet } from '../../shared/vision/classify';
import type { Rect, RGBAImage } from '../../shared/vision/image';
import type { RecognitionResult } from '../../shared/vision/recognize';
import type { WorkerRequest, WorkerResponse } from './visionWorker';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** Promise wrapper around the recognition Web Worker (keeps the UI responsive during board detection). */
class VisionClient {
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

  private ensure(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./visionWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const p = this.pending.get(e.data.id);
      if (!p) return;
      this.pending.delete(e.data.id);
      if (e.data.ok) p.resolve(e.data.result); else p.reject(new Error(e.data.error));
    };
    w.onerror = (e) => {
      for (const p of this.pending.values()) p.reject(new Error(e.message || 'Recognition worker failed'));
      this.pending.clear();
      this.worker?.terminate();
      this.worker = null;
    };
    this.worker = w;
    return w;
  }

  private call<T>(msg: DistributiveOmit<WorkerRequest, 'id'>, transfer: Transferable[] = []): Promise<T> {
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.ensure().postMessage({ ...msg, id } as WorkerRequest, transfer);
    });
  }

  setLearned(set: SerializedTemplateSet | null): Promise<boolean> { return this.call({ type: 'setLearned', set }); }

  recognize(img: RGBAImage, rect?: Rect): Promise<RecognitionResult> {
    const copy = new Uint8ClampedArray(img.data).buffer as ArrayBuffer; // keep the caller's pixels intact
    return this.call({ type: 'recognize', width: img.width, height: img.height, data: copy, rect }, [copy]);
  }

  learn(truthImageOrder: Array<string | null>): Promise<SerializedTemplateSet> { return this.call({ type: 'learn', truth: truthImageOrder }); }
}

export const vision = new VisionClient();
