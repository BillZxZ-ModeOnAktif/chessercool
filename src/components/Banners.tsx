import { useEffect } from 'react';
import { api } from '../lib/api';
import { useT } from '../lib/i18n';
import { useAppState, useDispatch } from '../lib/store';
import { Icon } from './Icon';

export function UpdateBanner() {
  const s = useAppState();
  const d = useDispatch();
  const t = useT();
  const e = s.updateEvent;
  if (!e || !(e.type === 'available' || e.type === 'progress' || e.type === 'downloaded')) return null;
  return (
    <div className="flex items-center justify-between gap-3 border-b border-accent/30 bg-accent/10 px-5 py-2 text-sm" role="status" data-testid="update-banner">
      <div className="flex items-center gap-2"><Icon name="download" size={15} className="text-accent" />
        {e.type === 'available' && t('update_available', { v: e.version, c: e.currentVersion })}
        {e.type === 'progress' && t('update_downloading', { p: Math.round(e.percent) })}
        {e.type === 'downloaded' && t('update_ready', { v: e.version })}
      </div>
      <div className="flex gap-2">
        {e.type === 'available' && <button className="btn btn-primary" onClick={() => api.updater.download().catch(() => undefined)}>{t('update_download')}</button>}
        {e.type === 'downloaded' && <button className="btn btn-primary" onClick={() => api.updater.install().catch(() => undefined)}>{t('update_restart')}</button>}
        <button className="btn btn-ghost" onClick={() => d({ type: 'updateEvent', event: null })}>{t('update_later')}</button>
      </div>
    </div>
  );
}

export function Toasts() {
  const s = useAppState();
  const d = useDispatch();
  useEffect(() => {
    if (!s.toasts.length) return;
    const last = s.toasts[s.toasts.length - 1];
    const h = setTimeout(() => d({ type: 'dismissToast', id: last.id }), 4200);
    return () => clearTimeout(h);
  }, [s.toasts, d]);
  const tone = { info: 'border-line', good: 'border-good/50', warn: 'border-warn/50', bad: 'border-bad/50' } as const;
  return (
    <div className="pointer-events-none fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 flex-col items-center gap-2" aria-live="polite">
      {s.toasts.map((x) => (
        <div key={x.id} className={`card pop-in pointer-events-auto flex items-center gap-2 px-4 py-2 text-sm ${tone[x.kind]}`} data-testid="toast">
          <Icon name={x.kind === 'good' ? 'check' : x.kind === 'info' ? 'sparkle' : 'alert'} size={15} className={x.kind === 'good' ? 'text-good' : x.kind === 'bad' ? 'text-bad' : x.kind === 'warn' ? 'text-warn' : 'text-mute'} />
          {x.text}
        </div>
      ))}
    </div>
  );
}
