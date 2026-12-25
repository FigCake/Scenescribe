import { t } from '../lib/i18n';
import { useEffect, useMemo } from 'react';
import { set, useStore } from '../state/store';
import { editProject } from '../state/edit';
import type { GlossaryEntry } from '../lib/project';

export function GlossaryDialog() {
  const open = useStore((s) => s.modal === 'glossary');
  const glossary = useStore((s) => s.project.glossary);
  const cues = useStore((s) => s.project.cues);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !useStore.getState().dialog) set({ modal: null });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const counts = useMemo(() => {
    if (!open) return [];
    const all = cues.map((c) => c.text.toLowerCase());
    return glossary.map((g) => {
      const k = g.source.trim().toLowerCase();
      return k ? all.reduce((n, t) => n + (t.includes(k) ? 1 : 0), 0) : 0;
    });
  }, [open, glossary, cues]);

  if (!open) return null;
  const update = (list: GlossaryEntry[], key = 'glossary') => editProject('Edit glossary', (p) => ({ ...p, glossary: list }), key);
  const change = (i: number, patch: Partial<GlossaryEntry>) => update(glossary.map((g, k) => (k === i ? { ...g, ...patch } : g)), `glossary:${i}:${Object.keys(patch)[0]}`);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && set({ modal: null })}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-label={t('Glossary')}>
        <div className="modal-title">{t('Glossary')}</div>
        <div className="modal-body">
          <p className="note">Set translations for names, places, and proper nouns. Translation always uses them. The number of lines containing each term is shown.</p>
          <table className="grid-table glossary">
            <thead>
              <tr>
                <th>{t('Source Term')}</th>
                <th>{t('Translation')}</th>
                <th>{t('Lines')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {glossary.map((g, i) => (
                <tr key={i}>
                  <td>
                    <input value={g.source} placeholder="e.g. Mr. Mason" aria-label={t('Source Term')} onChange={(e) => change(i, { source: e.target.value })} />
                  </td>
                  <td>
                    <input value={g.target} placeholder={t('Translation')} aria-label={t('Translation')} onChange={(e) => change(i, { target: e.target.value })} />
                  </td>
                  <td className="mono">{counts[i] ?? 0}</td>
                  <td>
                    <button className="icon-btn" title={t('Delete')} onClick={() => update(glossary.filter((_, k) => k !== i))}>
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn small" onClick={() => update([...glossary, { source: '', target: '' }])}>
              + {t('Term')}
            </button>
            {glossary.some((g) => !g.source.trim() && !g.target.trim()) && (
              <button className="btn small" onClick={() => update(glossary.filter((g) => g.source.trim() || g.target.trim()))}>
                {t('Remove Empty Rows')}
              </button>
            )}
          </div>
        </div>
        <div className="modal-buttons">
          <button className="btn primary" onClick={() => set({ modal: null })}>
            {t('Close')}
          </button>
        </div>
      </div>
    </div>
  );
}
