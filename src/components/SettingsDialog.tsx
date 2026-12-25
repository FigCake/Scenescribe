import { t, UI_LANGS, type UiLang } from '../lib/i18n';
import { useEffect, useState } from 'react';
import * as native from '../lib/native';
import { formatBytes } from '../lib/format';
import { BATCH_SIZES, currentModel, recommendBatchSize } from '../lib/engines';
import { alertError, ask, set, updateSettings, useStore, type Theme } from '../state/store';
import { dropMissingWork } from '../state/audio';
import { setLanguage } from '../state/commands';
import { toggleAlwaysOnTop } from '../state/actions';
import { setSyncStep } from '../state/sync';
import { setReviewAutoplay } from '../state/lineReview';

const SYNC_STEPS = [100, 500, 1000];

export function SettingsDialog() {
  const open = useStore((s) => s.modal === 'settings');
  const st = useStore((s) => s.settings);
  const job = useStore((s) => s.job);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !useStore.getState().dialog) set({ modal: null });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;
  const close = () => set({ modal: null });
  const toggle = (key: 'autosave' | 'reopenLast' | 'autoLineBreak' | 'showReceipt' | 'checkUpdates', on: boolean) => updateSettings((s) => ({ ...s, [key]: on }));
  const recommended = recommendBatchSize(currentModel(st.engine));

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal settings" role="dialog" aria-modal="true" aria-label={t('Settings')}>
        <div className="modal-title">{t('Settings')}</div>
        <div className="modal-body">
          <div className="section">
            <div className="section-head">
              <span className="label">{t('General')}</span>
            </div>
            <label className="field">
              <span>{t('Language')}</span>
              <select value={st.language ?? 'en'} onChange={(e) => setLanguage(e.target.value as UiLang)}>
                {UI_LANGS.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>{t('Theme')}</span>
              <select value={st.theme} onChange={(e) => updateSettings((s) => ({ ...s, theme: e.target.value as Theme }))}>
                <option value="system">{t('System')}</option>
                <option value="light">{t('Light')}</option>
                <option value="dark">{t('Dark')}</option>
              </select>
            </label>
            <label className="field">
              <span>{t('Main Layout')}</span>
              <select value={st.trFirst ? 'tr' : 'src'} onChange={(e) => updateSettings((s) => ({ ...s, trFirst: e.target.value === 'tr' }))}>
                <option value="src">{t('Source | Translation')}</option>
                <option value="tr">{t('Translation | Source')}</option>
              </select>
            </label>
            <label className="check">
              <input type="checkbox" checked={st.alwaysOnTop} onChange={() => void toggleAlwaysOnTop()} />
              {t('Always on Top')}
            </label>
            <label className="check">
              <input type="checkbox" checked={st.checkUpdates} onChange={(e) => toggle('checkUpdates', e.target.checked)} />
              {t('Check for Updates on Start')}
            </label>
          </div>

          <div className="section">
            <div className="section-head">
              <span className="label">{t('Projects')}</span>
            </div>
            <label className="check">
              <input type="checkbox" checked={st.autosave} onChange={(e) => toggle('autosave', e.target.checked)} />
              {t('Autosave')}
            </label>
            <label className="check">
              <input type="checkbox" checked={st.reopenLast} onChange={(e) => toggle('reopenLast', e.target.checked)} />
              {t('Reopen Last Project on Start')}
            </label>
          </div>

          <StorageSection busy={!!job} />

          <div className="section">
            <div className="section-head">
              <span className="label">{t('Editing and Review')}</span>
            </div>
            <label className="field">
              <span>{t('Sync Step')}</span>
              <select value={st.syncStep} onChange={(e) => setSyncStep(Number(e.target.value))}>
                {SYNC_STEPS.map((ms) => (
                  <option key={ms} value={ms}>
                    {(ms / 1000).toFixed(1)} s
                  </option>
                ))}
              </select>
            </label>
            <label className="check">
              <input type="checkbox" checked={st.autoLineBreak} onChange={(e) => toggle('autoLineBreak', e.target.checked)} />
              {t('Auto Line Breaks')}
            </label>
            <label className="check">
              <input type="checkbox" checked={st.reviewAutoplay} onChange={(e) => setReviewAutoplay(e.target.checked)} />
              {t('Play Each Line')}
            </label>
          </div>

          <div className="section">
            <div className="section-head">
              <span className="label">{t('AI')}</span>
            </div>
            <label className="field">
              <span>{t('Batch Size')}</span>
              <select value={st.batchSize ?? 0} disabled={!!job} onChange={(e) => updateSettings((s) => ({ ...s, batchSize: Number(e.target.value) || null }))}>
                <option value={0}>{`${t('Auto')} (${recommended})`}</option>
                {BATCH_SIZES.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label className="check">
              <input type="checkbox" checked={st.showReceipt} onChange={(e) => toggle('showReceipt', e.target.checked)} />
              {t('Show Receipt After Each AI Task')}
            </label>
            <div className="row">
              <button className="btn small" onClick={() => set({ modal: 'engine' })}>
                {t('Translation Engines…')}
              </button>
              <button className="btn small" onClick={() => set({ modal: 'models' })}>
                {t('Speech Models…')}
              </button>
              <button className="btn small" onClick={() => set({ modal: 'lineTypes' })}>
                {t('Line Type Settings…')}
              </button>
            </div>
            <p className="note">Line types and line length rules are saved with each project.</p>
          </div>
        </div>
        <div className="modal-buttons">
          <button className="btn primary" onClick={close}>
            {t('Close')}
          </button>
        </div>
      </div>
    </div>
  );
}

function StorageSection({ busy }: { busy: boolean }) {
  const [size, setSize] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    native.workCacheSize().then((n) => alive && setSize(n), () => alive && setSize(null));
    return () => {
      alive = false;
    };
  }, []);

  const clear = async () => {
    const answer = await ask({
      title: 'Clear Work Files',
      message: 'Delete extracted audio and preview videos? They are made again when needed. Projects and subtitles are not affected.',
      buttons: [
        { label: 'Delete', value: 'delete', kind: 'danger' },
        { label: 'Cancel', value: 'cancel' },
      ],
      cancelValue: 'cancel',
    });
    if (answer !== 'delete') return;
    try {
      await native.clearWorkCache();
    } catch (e) {
      await alertError("Couldn't Clear Work Files", e);
    }
    await dropMissingWork();
    setSize(await native.workCacheSize().catch(() => null));
  };

  return (
    <div className="section">
      <div className="section-head">
        <span className="label">{t('Storage')}</span>
      </div>
      <div className="row">
        <span>
          {t('Work Files')}: <b>{size === null ? '…' : formatBytes(size)}</b>
        </span>
        <button className="btn small" disabled={busy || !size} onClick={() => void clear()}>
          {t('Clear Work Files')}
        </button>
      </div>
      <p className="note">Audio and preview videos made from your media. Files unused for 30 days are removed automatically.</p>
    </div>
  );
}
