import { t } from '../lib/i18n';
import { useEffect, useState } from 'react';
import { set, useStore } from '../state/store';
import { SOURCE_REVIEW_KINDS, spellingCount } from '../lib/sourceReview';
import { formatShortTime } from '../lib/srt';
import { applySourceFixes, applySpellings, dismissSourceFixes, dismissSpellings } from '../state/sourceReview';
import { selectCue } from '../state/player';

export function SourceReviewDialog() {
  const open = useStore((s) => s.modal === 'sourceReview');
  const cues = useStore((s) => s.project.cues);
  const spellings = useStore((s) => s.project.spellingSuggestions);
  const audio = useStore((s) => s.project.audioResult);
  const [clearTr, setClearTr] = useState(false);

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
  const items = cues.map((c, i) => ({ c, i })).filter(({ c }) => c.srcReview);
  const hasTr = cues.some((c) => c.tr.trim());
  const relisten = (i: number) => {
    selectCue(i);
    set({ modal: 'relisten' });
  };
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-label={t('Source Review Results')}>
        <div className="modal-title">{t('Source Review Results')}</div>
        <div className="modal-body">
          <p className="note">
            The AI judges from context without hearing the audio. If unsure, use Re-listen to re-transcribe the line. Everything can be undone with Ctrl+Z.
          </p>
          {hasTr && (
            <label className="check">
              <input type="checkbox" checked={clearTr} onChange={(e) => setClearTr(e.target.checked)} />
              {t('Clear Translations of Changed Lines')}
            </label>
          )}

          <div className="label">{t('Name Spellings')} ({spellings.length})</div>
          {spellings.length === 0 ? (
            <p className="note">No spellings to unify.</p>
          ) : (
            <div className="review-list">
              {spellings.map((s) => (
                <div className="review-item" key={s.from}>
                  <div className="head">
                    <span className="kind">{t(SOURCE_REVIEW_KINDS.name)}</span>
                    <span>
                      <span className="tr-old">{s.from}</span> → <b>{s.to}</b>
                    </span>
                    <span className="muted">{spellingCount(cues, s)} lines</span>
                  </div>
                  <div className="buttons">
                    <button className="btn small primary" onClick={() => applySpellings([s], clearTr)}>
                      {t('Replace All')}
                    </button>
                    <button className="btn small" onClick={() => dismissSpellings([s])}>
                      {t('Dismiss')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="label" style={{ marginTop: 12 }}>
            {t('Possibly Misheard')} ({items.length})
          </div>
          {items.length === 0 ? (
            <p className="note">None left.</p>
          ) : (
            <div className="review-list">
              {items.map(({ c, i }) => (
                <div className="review-item" key={c.id}>
                  <div className="head">
                    <button className="link-btn" onClick={() => selectCue(i)} title={t('Go to Line')}>
                      #{i + 1} · {formatShortTime(c.start)}
                    </button>
                    <span className="kind">{t(SOURCE_REVIEW_KINDS[c.srcReview!.kind])}</span>
                  </div>
                  <div className="note">{c.srcReview!.note}</div>
                  <div className="tr-old">{c.text}</div>
                  <div className="tr-new">→ {c.srcReview!.fix}</div>
                  <div className="buttons">
                    <button className="btn small primary" onClick={() => applySourceFixes([c.id], clearTr)}>
                      {t('Apply')}
                    </button>
                    <button className="btn small" onClick={() => dismissSourceFixes([c.id])}>
                      {t('Dismiss')}
                    </button>
                    <button className="btn small" disabled={!audio} onClick={() => relisten(i)} title="Re-transcribe this line to check the audio">
                      {t('Re-listen…')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="modal-buttons">
          <button className="btn" disabled={!spellings.length} onClick={() => applySpellings(spellings, clearTr)}>
            {t('Replace All Names')} ({spellings.length})
          </button>
          <button
            className="btn"
            disabled={!items.length}
            onClick={() =>
              applySourceFixes(
                items.map(({ c }) => c.id),
                clearTr,
              )
            }
          >
            {t('Apply All Lines')} ({items.length})
          </button>
          <button
            className="btn"
            disabled={!items.length && !spellings.length}
            onClick={() => {
              dismissSourceFixes(items.map(({ c }) => c.id));
              dismissSpellings(spellings);
            }}
          >
            {t('Dismiss All')}
          </button>
          <button className="btn primary" onClick={close}>
            {t('Close')}
          </button>
        </div>
      </div>
    </div>
  );
}
