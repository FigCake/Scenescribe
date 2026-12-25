import { t } from '../lib/i18n';
import { useEffect } from 'react';
import { set, useStore } from '../state/store';
import { askAlternatives, applyAlternative } from '../state/alternatives';
import { JobProgress } from './JobProgress';

export function AlternativesDialog() {
  const open = useStore((s) => s.modal === 'alternatives');
  const alt = useStore((s) => s.alternatives);
  const cue = useStore((s) => s.project.cues.find((c) => c.id === s.alternatives?.cueId));
  const index = useStore((s) => s.project.cues.findIndex((c) => c.id === s.alternatives?.cueId));
  const job = useStore((s) => s.job);
  const close = () => set({ modal: null, alternatives: null });

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (useStore.getState().dialog) return;
      if (e.key === 'Escape') close();
      const n = Number(e.key);
      const options = useStore.getState().alternatives?.options ?? [];
      if (n >= 1 && n <= options.length && !(e.target instanceof HTMLTextAreaElement)) {
        e.preventDefault();
        applyAlternative(options[n - 1]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open || !alt || !cue) return null;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={t('Other Translations')}>
        <div className="modal-title">{`${t('Other Translations')} · #${index + 1}`}</div>
        <div className="modal-body">
          <div className="alt-source">{cue.text}</div>
          <div className="alt-current">
            <span className="muted">{t('Current Translation')}</span> {cue.tr.trim() ? cue.tr : '—'}
          </div>
          <ol className="alt-list">
            {alt.options.map((o, i) => (
              <li key={i}>
                <span className="alt-text">{o}</span>
                <button className="btn small" disabled={!!job} onClick={() => applyAlternative(o)} title={`Use this translation (${i + 1})`}>
                  {t('Use This')}
                </button>
              </li>
            ))}
          </ol>
          {job ? <JobProgress /> : <p className="note">Press 1–{alt.options.length} to use a translation. Undo with Ctrl+Z.</p>}
        </div>
        <div className="modal-buttons">
          <button className="btn" disabled={!!job} onClick={() => void askAlternatives()}>
            {t('Ask Again')}
          </button>
          <button className="btn" onClick={close}>
            {t('Close')}
          </button>
        </div>
      </div>
    </div>
  );
}
