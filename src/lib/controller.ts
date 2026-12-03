import { useEffect, useRef } from 'react';
import { Chess } from 'chess.js';
import { validateFen } from '../../shared/chess/fen';
import { nullMoveFen } from '../../shared/chess/position';
import { exportPgn } from '../../shared/chess/pgn';
import { continuation } from '../../shared/chess/tree';
import type { AnalysisRequest, AnalysisResult } from '../../shared/types';
import { api } from './api';
import { reviewStore } from './trainStore';
import { currentFen, type Action, type AppState } from './store';

/** Finished depth-limited searches, keyed by position + search settings: revisiting a position costs nothing. */
const cache = new Map<string, AnalysisResult>();
export function clearAnalysisCache(): void { cache.clear(); }

export function searchKey(fen: string, s: AppState['settings']): string {
  const e = s!.engine;
  return `${fen}|${e.mode}|${e.depth}|${e.movetimeMs}|${e.multiPv}`;
}

export function buildRequest(fen: string, s: NonNullable<AppState['settings']>): AnalysisRequest {
  const e = s.engine;
  return {
    fen, multiPv: e.multiPv, purpose: 'main',
    ...(e.mode === 'depth' ? { depth: e.depth } : e.mode === 'time' ? { movetimeMs: e.movetimeMs } : {}),
  };
}

export function isTerminal(fen: string): 'checkmate' | 'stalemate' | 'draw' | null {
  try {
    const c = new Chess(fen);
    if (c.isCheckmate()) return 'checkmate';
    if (c.isStalemate()) return 'stalemate';
    if (c.isDraw()) return 'draw';
  } catch { /* invalid */ }
  return null;
}

/** Wires engine/updater events into the store and schedules analyses when the position or settings change. */
export function useController(state: AppState, dispatch: (a: Action) => void): void {
  const ref = useRef(state);
  ref.current = state;
  const lastView = useRef(state.view);
  const altRef = useRef<{ queue: Array<{ nodeId: number; fen: string; san: string }>; token: number }>({ queue: [], token: 0 });

  // ---- subscriptions
  const ready0 = state.ready;
  useEffect(() => {
    if (!ready0) return; // the preload bridge is only guaranteed to be used after boot has loaded the initial state
    const offs = [
      api.engine.onStatus((status) => dispatch({ type: 'engine', status })),
      api.engine.onUpdate((u) => {
        const s = ref.current;
        if (u.request.purpose === 'threat' || u.request.purpose === 'train' || u.request.purpose === 'review' || u.request.fen !== currentFen(s)) return;
        dispatch({ type: 'analysisUpdate', update: u });
      }),
      api.engine.onResult((r) => {
        const s = ref.current;
        if (r.request.purpose === 'train' || r.request.purpose === 'review') return; // owned by the Train / Review screens
        if (r.request.purpose === 'threat') {
          const nf = nullMoveFen(currentFen(s));
          const top = r.lines[0];
          if (!r.cancelled && nf && r.request.fen === nf && top) dispatch({ type: 'threat', threat: { fen: currentFen(s), move: top.pv[0], score: top.score, pv: top.pv } });
          return;
        }
        if (altRef.current.queue.length || s.alt.running) { handleAltResult(r); return; }
        if (r.request.fen !== currentFen(s)) return;
        dispatch({ type: 'analysisResult', result: r });
        if (!r.cancelled && r.lines.length) {
          const st = ref.current.settings!;
          if (st.engine.mode !== 'infinite') cache.set(searchKey(r.request.fen, st), r);
          // Opponent-threat search: what would the other side play if it were to move now?
          const nf = nullMoveFen(r.request.fen);
          if (nf && st.overlay.showThreats) {
            api.engine.analyze({ fen: nf, depth: 12, multiPv: 1, purpose: 'threat' }).catch(() => undefined);
          }
        }
      }),
      api.updater.onEvent((event) => dispatch({ type: 'updateEvent', event })),
    ];
    return () => offs.forEach((f) => f());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready0]);

  // ---- analysis scheduling
  const fen = state.ready ? currentFen(state) : '';
  const ready = state.engine.state === 'ready' || state.engine.state === 'searching';
  const e = state.settings?.engine;
  useEffect(() => {
    const s = ref.current;
    if (!s.ready || !s.settings || !ready || !fen) return;
    // Training and review drive the engine themselves; auto-analysis would cancel their searches.
    const viewChanged = lastView.current !== s.view;
    lastView.current = s.view;
    if (s.view === 'train' || s.view === 'review') { if (viewChanged && !reviewStore.get().running) api.engine.stop().catch(() => undefined); return; }
    if (s.alt.running) return;
    dispatch({ type: 'threat', threat: null });
    const key = searchKey(fen, s.settings);
    const manual = s.refreshNonce !== lastNonce.current;
    lastNonce.current = s.refreshNonce;
    if (!manual && !s.settings.engine.autoAnalyze) { api.engine.stop().catch(() => undefined); dispatch({ type: 'analysisStopped' }); return; }
    if (s.paused) return;
    const cached = cache.get(key);
    if (cached && !manual) {
      api.engine.stop().catch(() => undefined);
      dispatch({ type: 'analysisCached', fen, result: cached });
      const nf = nullMoveFen(fen);
      if (nf && s.settings.overlay.showThreats) api.engine.analyze({ fen: nf, depth: 12, multiPv: 1, purpose: 'threat' }).catch(() => undefined);
      return;
    }
    if (isTerminal(fen) === 'checkmate' || isTerminal(fen) === 'stalemate') {
      api.engine.stop().catch(() => undefined);
      dispatch({ type: 'analysisStopped' });
      return;
    }
    const v = validateFen(fen);
    if (!v.ok) { dispatch({ type: 'analysisError', message: v.issues[0]?.message ?? 'Invalid position' }); return; }
    dispatch({ type: 'analysisStart', fen });
    api.engine.analyze(buildRequest(fen, s.settings)).catch((err: Error) => dispatch({ type: 'analysisError', message: err.message }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fen, ready, e?.depth, e?.multiPv, e?.mode, e?.movetimeMs, e?.autoAnalyze, state.refreshNonce, state.paused, state.alt.running, state.view]);

  // ---- alternatives comparison
  function handleAltResult(r: AnalysisResult): void {
    const q = altRef.current;
    const s = ref.current;
    const item = s.alt.items.find((i) => i.fenAfter === r.request.fen);
    if (item) {
      const line = r.lines[0];
      const turn = r.request.fen.split(' ')[1];
      const items = s.alt.items.map((i) => (i === item ? {
        ...i, pending: false, depth: r.depth,
        score: line ? (turn === 'w' ? line.score : { kind: line.score.kind, value: -line.score.value } as typeof line.score) : null,
        reply: line?.pv[0] ?? null,
      } : i));
      dispatch({ type: 'alt', alt: { ...s.alt, items } });
      ref.current = { ...s, alt: { ...s.alt, items } };
    }
    runNextAlt(q.token);
  }

  function runNextAlt(token: number): void {
    const q = altRef.current;
    if (token !== q.token) return;
    const next = q.queue.shift();
    const s = ref.current;
    if (!next) {
      dispatch({ type: 'alt', alt: { ...s.alt, running: false } });
      return;
    }
    api.engine.analyze({ fen: next.fen, depth: Math.min(16, s.settings!.engine.depth), multiPv: 1, purpose: 'main' }).catch(() => runNextAlt(token));
  }

  useEffect(() => {
    (window as unknown as { __cvaAltStart?: () => void }).__cvaAltStart = () => {
      const s = ref.current;
      const node = s.tree.nodes[s.nodeId];
      if (!node.children.length || !s.settings) return;
      const items = node.children.map((c) => {
        const ch = s.tree.nodes[c];
        return { nodeId: c, san: ch.san, score: null, depth: 0, reply: null, fenAfter: ch.fen, pending: true };
      });
      const token = ++altRef.current.token;
      altRef.current.queue = items.map((i) => ({ nodeId: i.nodeId, fen: i.fenAfter, san: i.san }));
      dispatch({ type: 'alt', alt: { running: true, parent: s.nodeId, items } });
      ref.current = { ...s, alt: { running: true, parent: s.nodeId, items } };
      runNextAlt(token);
    };
    return () => { delete (window as unknown as { __cvaAltStart?: () => void }).__cvaAltStart; };
  });

  // ---- keyboard navigation
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const t = ev.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
      const s = ref.current;
      if (s.dialog || s.view !== 'analysis') return;
      const node = s.tree.nodes[s.nodeId];
      if (ev.key === 'ArrowLeft' && node.parent !== null) dispatch({ type: 'goto', nodeId: node.parent });
      else if (ev.key === 'ArrowRight' && node.children.length) dispatch({ type: 'goto', nodeId: node.children[0] });
      else if (ev.key === 'Home') dispatch({ type: 'goto', nodeId: 0 });
      else if (ev.key === 'End') { const c = continuation(s.tree, s.nodeId); if (c.length) dispatch({ type: 'goto', nodeId: c[c.length - 1] }); }
      else if (ev.key.toLowerCase() === 'f') dispatch({ type: 'orientation', value: s.orientation === 'white' ? 'black' : 'white' });
      else return;
      ev.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dispatch]);
}

const lastNonce = { current: 0 };

export function startAlternatives(): void {
  (window as unknown as { __cvaAltStart?: () => void }).__cvaAltStart?.();
}

export function pgnForState(s: AppState): string {
  return exportPgn(s.tree, s.headers, s.gameResult);
}
