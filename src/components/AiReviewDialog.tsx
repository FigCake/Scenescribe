import { t } from '../lib/i18n';
import { useEffect } from 'react';
import { set, useStore } from '../state/store';
import { REVIEW_KINDS } from '../lib/aiReview';
import { formatShortTime } from '../lib/srt';
import { applyReviews, dismissReviews } from '../state/aiReview';
import { selectCue } from '../state/player';
import { uiLocale } from '../lib/format';

export function AiReviewDialog() {
  const open = useStore((s) => s.modal === 'aiReview');
  const cues = useStore((s) => s.project.cues);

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
  const items = cues.map((c, i) => ({ c, i })).filter(({ c }) => c.review);
  const withFix = items.filter(({ c }) => c.review!.fix);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-label={t('AI Review Results')}>
        <div className="modal-title">{t('AI Review Results')} ({items.length.toLocaleString(uiLocale())})</div>
        <div className="modal-body">
          {items.length === 0 ? (
            <p className="note">No review results left.</p>
          ) : (
            <>
              <p className="note">Click a line number to jump to it. Apply inserts the fix; Dismiss keeps the translation and clears the mark. Everything can be undone with Ctrl+Z.</p>
              <div className="review-list">
                {items.map(({ c, i }) => (
                  <div className="review-item" key={c.id}>
                    <div className="head">
                      <button className="link-btn" onClick={() => selectCue(i)} title={t('Go to Line')}>
                        #{i + 1} · {formatShortTime(c.start)}
                      </button>
                      <span className="kind">{t(REVIEW_KINDS[c.review!.kind])}</span>
                    </div>
                    <div className="note">{c.review!.note}</div>
                    <div className="muted">{c.text}</div>
                    {c.review!.fix ? (
                      <>
                        <div className="tr-old">{c.tr}</div>
                        <div className="tr-new">→ {c.review!.fix}</div>
                      </>
                    ) : (
                      <div className="tr-new">{c.tr}</div>
                    )}
                    <div className="buttons">
                      {c.review!.fix && (
                        <button className="btn small primary" onClick={() => applyReviews([c.id])}>
                          {t('Apply')}
                        </button>
                      )}
                      <button className="btn small" onClick={() => dismissReviews([c.id])}>
                        {t('Dismiss')}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
        <div className="modal-buttons">
          <button className="btn" disabled={!withFix.length} onClick={() => applyReviews(withFix.map(({ c }) => c.id))}>
            {t('Apply All')} ({withFix.length})
          </button>
          <button className="btn" disabled={!items.length} onClick={() => dismissReviews(items.map(({ c }) => c.id))}>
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
