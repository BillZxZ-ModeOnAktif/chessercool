import { useMemo, useState } from 'react';
import { looksLikePgn, parsePgn } from '../../../shared/chess/pgn';
import { api } from '../../lib/api';
import { loadGame, toast } from '../../lib/actions';
import { autoReview } from '../../lib/reviewRun';
import { useT } from '../../lib/i18n';
import { useDispatch } from '../../lib/store';
import { Icon } from '../Icon';
import { Modal } from '../ui';

export function PgnDialog() {
  const t = useT();
  const d = useDispatch();
  const [text, setText] = useState('');
  const [pick, setPick] = useState(0);
  const [name, setName] = useState('game');
  const parsed = useMemo(() => (text.trim() ? parsePgn(text) : null), [text]);
  const close = () => d({ type: 'dialog', dialog: null });

  const openFile = async () => {
    try {
      const f = await api.files.openPgn();
      if (f) { setText(f.text); setName(f.name.replace(/\.pgn$/i, '')); setPick(0); }
    } catch (e) { toast(d, 'bad', (e as Error).message); }
  };
  const load = async () => {
    const g = parsed?.games[pick];
    if (!g) return;
    await loadGame(d, g, name);
    if (g.tree.nodes[0].children.length) { await api.engine.stop().catch(() => undefined); autoReview(g.tree); d({ type: 'view', view: 'review' }); }
    toast(d, 'good', t('loaded_pgn'));
    close();
  };
  return (
    <Modal title={t('pgn_title')} onClose={close} wide footer={<>
      <button className="btn" onClick={close}>{t('cancel')}</button>
      <button className="btn btn-primary" disabled={!parsed?.games.length} onClick={load} data-testid="pgn-load">{t('load')}</button>
    </>}>
      <div className="grid gap-4 md:grid-cols-[1fr_280px]">
        <div>
          <div className="mb-2 flex items-center gap-2">
            <button className="btn" onClick={openFile} data-testid="pgn-open"><Icon name="folder" size={15} />{t('pgn_open')}</button>
            <span className="text-sm text-mute">{t('pgn_paste')}</span>
          </div>
          <textarea className="input mono h-72 resize-none text-xs" value={text} onChange={(e) => { setText(e.target.value); setPick(0); }} spellCheck={false} data-testid="pgn-input" placeholder='[Event "…"]&#10;&#10;1. e4 e5 2. Nf3 …' />
        </div>
        <div className="min-h-0 text-sm">
          {parsed && (
            <>
              <div className="mb-2 text-mute" data-testid="pgn-summary">{t('pgn_games', { n: parsed.games.length })}{parsed.errors.length > 0 && <span className="ml-2 text-warn">· {t('pgn_errors', { n: parsed.errors.length })}</span>}</div>
              <ul className="max-h-60 space-y-1 overflow-auto">
                {parsed.games.map((g, i) => (
                  <li key={i}>
                    <button onClick={() => setPick(i)} className={`w-full rounded-lg px-3 py-2 text-left ${pick === i ? 'bg-accent/15 ring-1 ring-accent/40' : 'hover:bg-raise'}`}>
                      <div className="truncate font-medium">{g.headers.White ?? '?'} – {g.headers.Black ?? '?'}</div>
                      <div className="truncate text-xs text-mute">{[g.headers.Event, g.headers.Date, g.result].filter(Boolean).join(' · ')}</div>
                    </button>
                  </li>
                ))}
              </ul>
              {parsed.errors.length > 0 && <ul className="mt-2 space-y-0.5 text-xs text-warn">{parsed.errors.slice(0, 4).map((e) => <li key={e.index}>#{e.index + 1}: {e.message}</li>)}</ul>}
              {parsed.games.length === 0 && text.trim() && !looksLikePgn(text) && <p className="text-bad">{t('invalid_input')}</p>}
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
