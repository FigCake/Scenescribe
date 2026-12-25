import { t } from '../lib/i18n';
import { useEffect } from 'react';
import { set, setStatus, updateSettings, useStore } from '../state/store';
import { editProject } from '../state/edit';
import { DEFAULT_GUIDES, defaultLineTypes, SPECIAL_KINDS, type LineTypeOption, type LineTypeSettings, type SpecialKind } from '../lib/lineKinds';

export function LineTypesDialog() {
  const open = useStore((s) => s.modal === 'lineTypes');
  const lt = useStore((s) => s.project.lineTypes);
  const hasDefault = useStore((s) => !!s.settings.defaultLineTypes);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !useStore.getState().dialog) set({ modal: null });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;

  const change = (next: LineTypeSettings, mergeKey?: string) => editProject('Change line types', (p) => ({ ...p, lineTypes: next }), mergeKey);
  const patch = (k: SpecialKind, o: Partial<LineTypeOption>, mergeKey?: string) => change({ ...lt, kinds: { ...lt.kinds, [k]: { ...lt.kinds[k], ...o } } }, mergeKey);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && set({ modal: null })}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-label={t('Line Type Settings')}>
        <div className="modal-title">{t('Line Type Settings')}</div>
        <div className="modal-body line-types">
          <p className="note">
            Choose which line types you use and how each is translated and exported. Set a line&apos;s type with Edit → Line Type. These settings are saved with
            this project.
          </p>
          <label className="check">
            <input type="checkbox" checked={lt.autoLyrics} onChange={(e) => change({ ...lt, autoLyrics: e.target.checked })} />
            {t('Treat ♪ Lines as Song Lyrics')}
          </label>
          <table className="line-types-table">
            <thead>
              <tr>
                <th>{t('Line Type')}</th>
                <th title="Off: hidden from menus; lines set to this type are treated as dialogue">{t('Use')}</th>
                <th title="Written in italics when exported (.srt/.vtt <i>, .ass \\i1)">{t('Italic')}</th>
                <th title="Off: not sent to the AI; the source text is copied as the translation (e.g. keep song lyrics in the original language)">{t('Translate')}</th>
                <th>{t('AI Instruction')}</th>
              </tr>
            </thead>
            <tbody>
              {SPECIAL_KINDS.map((k) => {
                const o = lt.kinds[k.value];
                const name = t(k.label);
                return (
                  <tr key={k.value} className={o.use ? '' : 'off'}>
                    <th scope="row">{name}</th>
                    <td>
                      <input type="checkbox" aria-label={`${name}: ${t('Use')}`} checked={o.use} onChange={(e) => patch(k.value, { use: e.target.checked })} />
                    </td>
                    <td>
                      <input type="checkbox" aria-label={`${name}: ${t('Italic')}`} checked={o.italic} disabled={!o.use} onChange={(e) => patch(k.value, { italic: e.target.checked })} />
                    </td>
                    <td>
                      <input type="checkbox" aria-label={`${name}: ${t('Translate')}`} checked={o.translate} disabled={!o.use} onChange={(e) => patch(k.value, { translate: e.target.checked })} />
                    </td>
                    <td className="guide">
                      <textarea
                        rows={2}
                        aria-label={`${name}: ${t('AI Instruction')}`}
                        value={o.guide}
                        disabled={!o.use || !o.translate}
                        placeholder={DEFAULT_GUIDES[k.value]}
                        onChange={(e) => patch(k.value, { guide: e.target.value }, `lineTypes:${k.value}`)}
                      />
                      <button
                        className="icon-btn"
                        title={t('Reset')}
                        aria-label={`${name}: ${t('Reset')}`}
                        disabled={!o.use || !o.translate || o.guide === DEFAULT_GUIDES[k.value]}
                        onClick={() => patch(k.value, { guide: DEFAULT_GUIDES[k.value] })}
                      >
                        ↺
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="note">The AI instruction is sent as written with every translation and AI review request. Any language works; keep it short.</p>
        </div>
        <div className="modal-buttons">
          <button className="btn" title="Back to the built-in settings for this project" onClick={() => change(defaultLineTypes())}>
            {t('Restore Defaults')}
          </button>
          <button
            className="btn"
            title={hasDefault ? 'New projects start with these settings (replaces the saved default)' : 'New projects start with these settings'}
            onClick={() => {
              updateSettings((s) => ({ ...s, defaultLineTypes: lt }));
              setStatus('Saved as the default for new projects.', 'ok');
            }}
          >
            {t('Save as Default')}
          </button>
          <span className="spacer" />
          <button className="btn primary" onClick={() => set({ modal: null })}>
            {t('Close')}
          </button>
        </div>
      </div>
    </div>
  );
}
