import { t } from '../lib/i18n';
import { useEffect, useState } from 'react';
import { set, useStore } from '../state/store';
import { SERIES_PARTS, type SeriesPart } from '../lib/series';
import { applySeriesDraft } from '../state/series';
import { uiLocale } from '../lib/format';

export function SeriesDialog() {
  const open = useStore((s) => s.modal === 'series');
  const draft = useStore((s) => s.seriesDraft);
  const [parts, setParts] = useState<SeriesPart[]>(['prompts', 'characters', 'glossary', 'hints', 'rules']);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !useStore.getState().dialog) set({ modal: null, seriesDraft: null });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open || !draft) return null;
  const summary: Record<SeriesPart, string> = {
    prompts: [draft.prompts.work, draft.prompts.characters, draft.prompts.notes].filter((x) => x.trim()).length
      ? `${[draft.prompts.work, draft.prompts.characters, draft.prompts.notes].filter((x) => x.trim()).length} fields`
      : 'empty',
    general: draft.prompts.general.trim() ? `${draft.prompts.general.trim().length.toLocaleString(uiLocale())} characters` : 'empty',
    characters: draft.characters.length
      ? `${draft.characters.length} (${draft.characters
          .map((c) => c.name || 'unnamed')
          .slice(0, 6)
          .join(', ')}${draft.characters.length > 6 ? ' …' : ''})`
      : 'none',
    glossary: draft.glossary.length ? `${draft.glossary.length} terms` : 'none',
    hints: draft.recognitionHints.trim() ? draft.recognitionHints.trim().slice(0, 60) : 'none',
    rules: draft.subtitleRules ? `${draft.subtitleRules.perLine} per line · ${draft.subtitleRules.maxLines} lines · ${draft.subtitleRules.cps} CPS` : 'default',
  };
  const close = () => set({ modal: null, seriesDraft: null });
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={t('Import Project Settings')}>
        <div className="modal-title">{t('Import Project Settings')}</div>
        <div className="modal-body">
          <p className="note">
            Choose what to import from <b>{draft.title}</b>. Existing text is kept and new text appended; duplicate characters and terms are skipped.
          </p>
          {SERIES_PARTS.map((p) => (
            <label className="check" key={p.value}>
              <input type="checkbox" checked={parts.includes(p.value)} onChange={(e) => setParts(e.target.checked ? [...parts, p.value] : parts.filter((x) => x !== p.value))} />
              <span>
                {t(p.label)} <span className="muted">· {summary[p.value]}</span>
              </span>
            </label>
          ))}
        </div>
        <div className="modal-buttons">
          <button className="btn primary" disabled={!parts.length} onClick={() => applySeriesDraft(parts)}>
            {t('Import')}
          </button>
          <button className="btn" onClick={close}>
            {t('Close')}
          </button>
        </div>
      </div>
    </div>
  );
}
