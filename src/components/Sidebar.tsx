import { useT } from '../lib/i18n';
import { api } from '../lib/api';
import { loadFen, loadGame } from '../lib/actions';
import { parsePgn } from '../../shared/chess/pgn';
import { useAppState, useDispatch, type DialogKind } from '../lib/store';
import { Icon, Logo, type IconName } from './Icon';

export function Sidebar() {
  const s = useAppState();
  const d = useDispatch();
  const t = useT();
  const item = (icon: IconName, label: string, onClick: () => void, active = false, testId?: string) => (
    <button onClick={onClick} data-testid={testId}
      className={`flex w-full items-center gap-3 max-md:w-auto max-md:shrink-0 max-md:whitespace-nowrap rounded-lg px-3 py-2 text-left text-sm transition-colors ${active ? 'bg-accent/15 text-fg' : 'text-mute hover:bg-raise hover:text-fg'}`}>
      <Icon name={icon} size={17} className={active ? 'text-accent' : ''} />{label}
    </button>
  );
  const open = (k: DialogKind) => () => { d({ type: 'view', view: 'analysis' }); d({ type: 'dialog', dialog: k }); };
  return (
    <nav className="flex min-h-0 shrink-0 gap-1 border-b border-line bg-panel px-2 py-2 max-md:w-full max-md:flex-row max-md:overflow-x-auto md:w-[236px] md:flex-col md:border-b-0 md:border-r md:px-3 md:py-4" aria-label="Main">
      <div className="mb-4 flex items-center gap-2.5 px-2 max-md:hidden"><Logo size={30} /><div className="leading-tight"><div className="font-semibold">Chess Vision</div><div className="text-[11px] uppercase tracking-[.18em] text-accent">AI</div></div></div>
      {item('target', t('nav_analysis'), () => d({ type: 'view', view: 'analysis' }), s.view === 'analysis', 'nav-analysis')}
      {item('cpu', t('nav_train'), () => d({ type: 'view', view: 'train' }), s.view === 'train', 'nav-train')}
      {item('layers', t('nav_review'), () => d({ type: 'view', view: 'review' }), s.view === 'review', 'nav-review')}
      {item('file', t('nav_pgn'), open('pgn'), false, 'nav-pgn')}
      {item('keyboard', t('nav_fen'), open('fen'), false, 'nav-fen')}
      {item('camera', t('nav_screenshot'), open('shot'), false, 'nav-shot')}
      {item('camera', t('nav_photo'), open('photo'), false, 'nav-photo')}
      {item('eye', t('nav_capture'), open('capture'), false, 'nav-capture')}
      <div className="mt-4 flex items-center justify-between px-3 text-[11px] max-md:hidden uppercase tracking-wide text-faint">
        <span>{t('recent')}</span>
        {s.history.length > 0 && <button className="hover:text-fg" onClick={() => api.history.clear().then(() => d({ type: 'history', history: [] }))}>{t('clear')}</button>}
      </div>
      <div className="min-h-0 flex-1 overflow-auto max-md:hidden" data-testid="history">
        {s.history.length === 0 && <p className="px-3 py-2 text-xs text-faint">{t('recent_empty')}</p>}
        {s.history.map((h) => (
          <div key={h.id} className="group flex items-center rounded-lg hover:bg-raise">
            <button className="flex min-w-0 flex-1 items-center gap-2 px-3 py-1.5 text-left text-[13px] text-mute group-hover:text-fg"
              onClick={() => {
                d({ type: 'view', view: 'analysis' });
                const parsed = h.kind === 'pgn' && h.pgn ? parsePgn(h.pgn) : null;
                if (parsed && parsed.games[0]) void loadGame(d, parsed.games[0], h.title, false);
                else void loadFen(d, h.fen, h.kind === 'pgn' ? 'fen' : h.kind, h.title, false);
              }}>
              <Icon name={h.kind === 'pgn' ? 'file' : h.kind === 'screenshot' ? 'camera' : h.kind === 'capture' ? 'eye' : 'keyboard'} size={14} />
              <span className="truncate">{h.title}</span>
            </button>
            <button className="btn btn-ghost btn-icon opacity-0 group-hover:opacity-100" aria-label={t('delete')} onClick={() => api.history.remove(h.id).then(() => api.history.list()).then((h2) => d({ type: 'history', history: h2 }))}><Icon name="x" size={13} /></button>
          </div>
        ))}
      </div>
      {item('gear', t('nav_settings'), () => d({ type: 'view', view: 'settings' }), s.view === 'settings', 'nav-settings')}
      <div className="px-3 pt-1 text-[11px] text-faint max-md:hidden">v{s.info?.version ?? '–'}</div>
    </nav>
  );
}
