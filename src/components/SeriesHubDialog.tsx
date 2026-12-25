import { t } from '../lib/i18n';
import { useEffect, useState } from 'react';
import { set, useStore } from '../state/store';
import { baseName } from '../lib/paths';
import { resolveFrom } from '../lib/seriesFile';
import { editProject } from '../state/edit';
import * as SL from '../state/seriesLink';
import * as S from '../state/series';

export function SeriesHubDialog() {
  const open = useStore((s) => s.modal === 'seriesHub');
  const series = useStore((s) => s.series);
  const p = useStore((s) => s.project);
  const path = useStore((s) => s.path);
  const job = useStore((s) => s.job);
  const [title, setTitle] = useState('');

  useEffect(() => {
    if (!open) return;
    setTitle(series?.title ?? '');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !useStore.getState().dialog) set({ modal: null });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, series?.path]);

  if (!open) return null;
  const close = () => set({ modal: null });
  const removeRule = (key: 'spellingRules' | 'mishearings', from: string) =>
    editProject('Remove series rule', (cur) => ({ ...cur, [key]: cur[key].filter((s) => s.from !== from) }));
  const removeRegister = (d: string) => editProject('Remove series rule', (cur) => ({ ...cur, registerNotes: cur.registerNotes.filter((x) => x !== d) }));

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-label={t('Series')}>
        <div className="modal-title">{t('Series')}</div>
        <div className="modal-body">
          {!p.seriesPath || !series ? (
            <>
              <p className="note">
                Group related episodes into a series to keep reference info, characters, glossary, hints, style, and transcription settings in sync. Name spellings,
                misheard words, and register notes accumulate within the series and carry to the next episode. Other series are not affected.
              </p>
              {p.seriesPath && !series && <p className="note warn">Series file not found: {p.seriesPath}</p>}
            </>
          ) : (
            <>
              <label className="field">
                <span>{t('Series Name')}</span>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  onBlur={() => title.trim() && title !== series.title && SL.renameSeries(title.trim())}
                  aria-label={t('Series Name')}
                />
              </label>
              <p className="note muted" title={series.path}>
                {t('Series File')}: {series.path}
              </p>

              <div className="label">{t('Episodes')} ({series.episodes.length})</div>
              <div className="review-list">
                {series.episodes.map((e, i) => {
                  const full = resolveFrom(series.path, e.file);
                  const current = full === path;
                  return (
                    <div className="review-item" key={e.file}>
                      <div className="head">
                        <span className="muted">{i + 1}</span>
                        <b>{e.title || baseName(full)}</b>
                        {current ? (
                          <span className="kind">{t('Current')}</span>
                        ) : (
                          <button className="btn small" disabled={!!job} onClick={() => void SL.openEpisode(e)}>
                            {t('Open')}
                          </button>
                        )}
                      </div>
                      <div className="muted" style={{ fontSize: 12 }}>
                        {e.file}
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="row" style={{ marginTop: 6 }}>
                <button className="btn" disabled={!!job} onClick={() => void SL.newEpisodeDialog()}>
                  {t('New Episode…')}
                </button>
              </div>

              <div className="label" style={{ marginTop: 12 }}>
                {t('Accumulated Rules')}
              </div>
              <label className="check">
                <input type="checkbox" checked={p.autoApplyRules} onChange={(e) => editProject('Series settings', (cur) => ({ ...cur, autoApplyRules: e.target.checked }))} />
                {t('Apply Spelling Rules After Transcription')}
              </label>
              <RuleList
                title={t('Name Spellings')}
                items={p.spellingRules.map((s) => ({ key: s.from, text: `${s.from} → ${s.to}` }))}
                empty="Spellings unified in Source Review appear here."
                onRemove={(k) => removeRule('spellingRules', k)}
              />
              <RuleList
                title={t('Misheard Words')}
                items={p.mishearings.map((s) => ({ key: s.from, text: `${s.from} → ${s.to}` }))}
                empty="Short fixes from Source Review appear here."
                onRemove={(k) => removeRule('mishearings', k)}
              />
              <RuleList
                title={t('Register')}
                items={p.registerNotes.map((d) => ({ key: d, text: d.replace(/^@\s*/, '') }))}
                empty="Register notes from AI Review appear here."
                onRemove={removeRegister}
              />
            </>
          )}
          <div className="section">
            <p className="note">You can also copy characters, glossary, instructions and rules from another episode or project file, or save them to a file to reuse later.</p>
            <div className="row">
              <button className="btn small" disabled={!!job} onClick={() => void S.importSeriesDialog()}>
                {t('Copy from Another Episode…')}
              </button>
              <button className="btn small" onClick={() => void S.exportSeries()}>
                {t('Save to File…')}
              </button>
            </div>
          </div>
        </div>
        <div className="modal-buttons">
          {!p.seriesPath || !series ? (
            <>
              <button className="btn primary" disabled={!!job} onClick={() => void SL.createSeries()}>
                {t('New Series')}
              </button>
              <button className="btn" disabled={!!job} onClick={() => void SL.joinSeriesDialog()}>
                {t('Add to Existing Series…')}
              </button>
            </>
          ) : (
            <button className="btn" disabled={!!job} onClick={() => void SL.leaveSeries()}>
              {t('Remove from Series')}
            </button>
          )}
          <button className="btn primary" onClick={close}>
            {t('Close')}
          </button>
        </div>
      </div>
    </div>
  );
}

function RuleList({ title, items, empty, onRemove }: { title: string; items: { key: string; text: string }[]; empty: string; onRemove: (key: string) => void }) {
  return (
    <div style={{ marginTop: 8 }}>
      <div className="muted">
        {title} ({items.length})
      </div>
      {items.length === 0 ? (
        <p className="note">{empty}</p>
      ) : (
        <div className="series-rules">
          {items.map((x) => (
            <span className="series-rule" key={x.key}>
              {x.text}
              <button className="link-btn" onClick={() => onRemove(x.key)} aria-label={`${t('Delete')} ${x.text}`}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
