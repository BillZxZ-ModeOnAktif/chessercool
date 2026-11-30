import { useMemo, useState } from 'react';
import { validateFen, START_FEN } from '../../../shared/chess/fen';
import { loadFen, toast } from '../../lib/actions';
import { useT } from '../../lib/i18n';
import { currentFen, useAppState, useDispatch } from '../../lib/store';
import { Modal } from '../ui';

export function FenDialog() {
  const t = useT();
  const d = useDispatch();
  const s = useAppState();
  const [text, setText] = useState(currentFen(s));
  const v = useMemo(() => validateFen(text.trim()), [text]);
  const close = () => d({ type: 'dialog', dialog: null });
  const submit = async () => {
    const err = await loadFen(d, v.fen ?? text.trim());
    if (err) { toast(d, 'bad', err); return; }
    toast(d, 'good', t('loaded_fen'));
    close();
  };
  return (
    <Modal title={t('fen_title')} onClose={close} footer={<>
      <button className="btn" onClick={close}>{t('cancel')}</button>
      <button className="btn btn-primary" disabled={!v.ok} onClick={submit} data-testid="fen-load">{t('analyse_position')}</button>
    </>}>
      <p className="mb-2 text-sm text-mute">{t('fen_hint')}</p>
      <textarea className="input mono h-24 resize-none" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} autoFocus data-testid="fen-input"
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && v.ok) { e.preventDefault(); void submit(); } }} />
      <div className="mt-2 min-h-[2.5rem] text-sm" data-testid="fen-feedback">
        {text.trim() === '' ? null : v.ok
          ? <span className="text-good">✓ {v.fen}</span>
          : <ul className="space-y-0.5 text-bad">{v.issues.map((i, k) => <li key={k}>• {i.message}</li>)}</ul>}
      </div>
      <button className="btn btn-ghost mt-1 !px-2 text-xs" onClick={() => setText(START_FEN)}>{t('start_position')}</button>
    </Modal>
  );
}
