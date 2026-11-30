import { api } from '../lib/api';
import { toast } from '../lib/actions';
import { useT } from '../lib/i18n';
import { useAppState, useDispatch } from '../lib/store';
import type { SettingsPatch } from '../../shared/settings';
import { Icon } from './Icon';
import { Field, Section, Select, Slider, Toggle } from './ui';

export function SettingsView() {
  const s = useAppState();
  const d = useDispatch();
  const t = useT();
  const cfg = s.settings;
  if (!cfg) return null;
  const e = cfg.engine, o = cfg.overlay, u = cfg.ui, up = cfg.updates;
  const save = async (patch: SettingsPatch) => {
    try { d({ type: 'settings', settings: await api.settings.update(patch) }); } catch (err) { toast(d, 'bad', (err as Error).message); }
  };
  const eng = s.engine;
  const maxThreads = eng.maxThreads ?? 16;
  const upd = s.updateEvent;

  return (
    <div className="min-h-0 flex-1 overflow-auto p-6" data-testid="settings">
      <div className="mx-auto grid max-w-[1100px] gap-5 lg:grid-cols-2">
        <h1 className="col-span-full text-xl font-semibold">{t('settings')}</h1>

        <Section title={t('settings_engine')} icon="cpu">
          <div className="mb-3 rounded-lg bg-panel2 p-3 text-sm">
            <div className="text-xs uppercase tracking-wide text-faint">{t('stockfish_status')}</div>
            <div className="mt-1 font-medium" data-testid="settings-engine-name">{eng.name ?? '—'} <span className="font-normal text-mute">· {eng.state}</span></div>
            {eng.path && <div className="mono mt-1 break-all text-xs text-mute selectable">{eng.path}</div>}
            <div className="mt-1 text-xs text-mute">
              {eng.integrity === 'verified' && <span className="text-good">{t('integrity_verified')} (SHA-256)</span>}
              {eng.integrity === 'mismatch' && <span className="text-bad">{t('integrity_mismatch')}</span>}
              {eng.integrity === 'unchecked' && t('integrity_unchecked')}
              {eng.message && <span className="ml-2">{eng.message}</span>}
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <button className="btn" onClick={() => api.engine.restart().catch((err: Error) => toast(d, 'bad', err.message))}><Icon name="refresh" size={14} />{t('restart_engine')}</button>
              <button className="btn" onClick={() => api.engine.chooseExecutable().catch((err: Error) => toast(d, 'bad', err.message))}><Icon name="folder" size={14} />{t('custom_engine')}</button>
              {eng.kind === 'custom' && <button className="btn" onClick={() => api.engine.useBundled().catch(() => undefined)}>{t('use_bundled')}</button>}
            </div>
          </div>
          <Field label={t('analysis_mode')}>
            <Select value={e.mode} onChange={(v) => save({ engine: { mode: v } })} options={[['depth', t('mode_depth')], ['time', t('mode_time')], ['infinite', t('mode_infinite')]]} />
          </Field>
          {e.mode === 'depth' && <Slider label={t('depth')} value={e.depth} min={1} max={40} onChange={(v) => save({ engine: { depth: v } })} />}
          {e.mode === 'time' && <Slider label={t('movetime')} value={e.movetimeMs} min={200} max={60000} step={100} onChange={(v) => save({ engine: { movetimeMs: v } })} />}
          <Slider label={t('multipv')} value={e.multiPv} min={1} max={8} onChange={(v) => save({ engine: { multiPv: v } })} />
          <Slider label={t('threads')} value={Math.min(e.threads, maxThreads)} min={1} max={Math.max(1, maxThreads)} onChange={(v) => save({ engine: { threads: v } })} />
          <Slider label={t('hash_mb')} value={e.hashMb} min={16} max={2048} step={16} onChange={(v) => save({ engine: { hashMb: v } })} />
          <Toggle label={t('auto_analyze')} checked={e.autoAnalyze} onChange={(v) => save({ engine: { autoAnalyze: v } })} />
          <Toggle label={t('prefer_lite')} checked={e.preferLite} onChange={(v) => save({ engine: { preferLite: v } })} />
        </Section>

        <Section title={t('settings_board')} icon="layers">
          <div className="grid grid-cols-2 gap-x-4">
            <Field label={t('theme')}><Select value={u.theme} onChange={(v) => save({ ui: { theme: v } })} options={[['dark', 'Dark'], ['midnight', 'Midnight'], ['light', 'Light']]} /></Field>
            <Field label={t('board_theme')}><Select value={u.boardTheme} onChange={(v) => save({ ui: { boardTheme: v } })} options={[['green', 'Green'], ['brown', 'Brown'], ['blue', 'Blue'], ['gray', 'Gray']]} /></Field>
            <Field label={t('language')}><Select value={u.language} onChange={(v) => save({ ui: { language: v } })} options={[['en', 'English'], ['id', 'Bahasa Indonesia']]} /></Field>
            <Field label={t('default_orientation')}><Select value={u.boardOrientation} onChange={(v) => save({ ui: { boardOrientation: v } })} options={[['white', t('white_bottom')], ['black', t('black_bottom')]]} /></Field>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-x-4">
            <Toggle label={t('show_arrows')} checked={o.showArrows} onChange={(v) => save({ overlay: { showArrows: v } })} />
            <Toggle label={t('show_highlights')} checked={o.showHighlights} onChange={(v) => save({ overlay: { showHighlights: v } })} />
            <Toggle label={t('show_threats')} checked={o.showThreats} onChange={(v) => save({ overlay: { showThreats: v } })} />
            <Toggle label={t('show_check')} checked={o.showCheck} onChange={(v) => save({ overlay: { showCheck: v } })} />
            <Toggle label={t('show_captured')} checked={o.showCaptured} onChange={(v) => save({ overlay: { showCaptured: v } })} />
          </div>
          <Slider label={t('arrow_count')} value={o.arrowCount} min={0} max={8} onChange={(v) => save({ overlay: { arrowCount: v } })} />
          <Slider label={t('arrow_thickness')} value={o.arrowThickness} min={1} max={10} onChange={(v) => save({ overlay: { arrowThickness: v } })} />
          <Slider label={t('highlight_opacity')} value={o.highlightOpacity} min={0} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => save({ overlay: { highlightOpacity: v } })} />
          <div className="mt-2 grid grid-cols-3 gap-3">
            {([['bestColor', 'best_color'], ['altColor', 'alt_color'], ['threatColor', 'threat_color']] as const).map(([k, label]) => (
              <label key={k} className="block"><span className="mb-1 block text-xs text-mute">{t(label)}</span>
                <input type="color" value={o[k]} onChange={(ev) => save({ overlay: { [k]: ev.target.value } })} className="h-9 w-full cursor-pointer rounded-md border border-line bg-transparent" data-testid={`color-${k}`} /></label>
            ))}
          </div>
        </Section>

        <Section title={t('settings_updates')} icon="download">
          <div className="mb-2 text-sm text-mute">{t('version')}: <span className="mono text-fg">{s.info?.version}</span>{s.info && !s.info.packaged && <span className="chip ml-2">dev</span>}</div>
          <Toggle label={t('check_startup')} checked={up.checkOnStartup} onChange={(v) => save({ updates: { checkOnStartup: v } })} />
          <Toggle label={t('auto_download')} checked={up.autoDownload} onChange={(v) => save({ updates: { autoDownload: v } })} />
          <Toggle label={t('allow_prerelease')} checked={up.allowPrerelease} onChange={(v) => save({ updates: { allowPrerelease: v } })} hint="Pre-releases are only offered if you opt in. Updates never downgrade the app." />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button className="btn" onClick={() => api.updater.check().catch((err: Error) => toast(d, 'bad', err.message))} disabled={upd?.type === 'checking'}><Icon name="refresh" size={14} className={upd?.type === 'checking' ? 'spin' : ''} />{t('check_now')}</button>
            <span className="text-sm text-mute" data-testid="update-status">
              {upd?.type === 'not-available' && t('update_none')}
              {upd?.type === 'available' && t('update_available', { v: upd.version, c: upd.currentVersion })}
              {upd?.type === 'disabled' && t('update_disabled', { r: upd.reason })}
              {upd?.type === 'error' && <span className="text-bad">{upd.message}</span>}
            </span>
          </div>
        </Section>

        <Section title={t('settings_app')} icon="gear">
          <dl className="grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
            <dt className="text-mute">{t('repository')}</dt>
            <dd><button className="text-accent hover:underline" onClick={() => s.info && api.app.openExternal(s.info.repositoryUrl)}>{s.info?.repositoryUrl}</button></dd>
            <dt className="text-mute">{t('data_folder')}</dt><dd className="mono break-all text-xs selectable">{s.info?.userDataDir}</dd>
            <dt className="text-mute">Platform</dt><dd className="mono text-xs">{s.info?.platform}</dd>
          </dl>
          <div className="mt-3 flex flex-wrap gap-2">
            <button className="btn" onClick={() => api.app.openLogFolder()}><Icon name="folder" size={14} />{t('open_logs')}</button>
            <button className="btn" onClick={async () => { d({ type: 'settings', settings: await api.settings.reset() }); }}>{t('reset_settings')}</button>
          </div>
          <p className="mt-4 text-xs text-faint">Chess Vision AI is free software (GPL-3.0). Chess analysis is performed by Stockfish, © the Stockfish developers. {t('fair_play')}</p>
        </Section>
      </div>
    </div>
  );
}
