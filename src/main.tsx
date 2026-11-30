import { StrictMode, useEffect, useMemo, useReducer, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './App';
import { ensureApi } from './lib/api';
import { useController } from './lib/controller';
import { I18nContext, makeT } from './lib/i18n';
import { DispatchContext, StateContext, initialState, reducer } from './lib/store';
import { vision } from './lib/visionClient';

function Root() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [fatal, setFatal] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const api = await ensureApi();
      const [settings, info, engine, history, templates] = await Promise.all([
        api.settings.get(), api.app.info(), api.engine.status(), api.history.list(), api.templates.load().catch(() => null),
      ]);
      if (templates) await vision.setLearned(templates).catch(() => undefined);
      dispatch({ type: 'init', settings, info, engine, history });
    })().catch((e: Error) => setFatal(e.message));
  }, []);

  useController(state, dispatch);
  const t = useMemo(() => makeT(state.settings?.ui.language ?? 'en'), [state.settings?.ui.language]);

  if (fatal) {
    return <div className="grid h-full place-items-center p-8"><div className="card max-w-lg p-6"><h1 className="mb-2 text-lg font-semibold text-bad">Chess Vision AI could not start</h1><p className="selectable text-sm text-mute">{fatal}</p></div></div>;
  }
  if (!state.ready) return <div className="grid h-full place-items-center text-mute"><span className="animate-pulse-soft">Chess Vision AI…</span></div>;
  return (
    <StateContext.Provider value={state}>
      <DispatchContext.Provider value={dispatch}>
        <I18nContext.Provider value={t}><App /></I18nContext.Provider>
      </DispatchContext.Provider>
    </StateContext.Provider>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>);
