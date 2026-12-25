import { t } from '../lib/i18n';
import { useEffect, useMemo, useState } from 'react';
import { set, useStore } from '../state/store';
import { alignById, alignByTime, sameText, wordDiff, type DiffPart } from '../lib/compare';
import { formatShortTime } from '../lib/srt';
import { selectCue } from '../state/player';
import { applyCompared } from '../state/compare';
import { uiLocale } from '../lib/format';

function Diff({ parts, show }: { parts: DiffPart[]; show: 'del' | 'add' }) {
  return (
    <>
      {parts
        .filter((p) => p.kind === 'same' || p.kind === show)
        .map((p, i) =>
          p.kind === 'same' ? (
            <span key={i}>{p.text}</span>
          ) : (
            <mark key={i} className={`cmp-${p.kind}`}>
              {p.text}
            </mark>
          ),
        )}
    </>
  );
}

export function CompareDialog() {
  const open = useStore((s) => s.modal === 'compare');
  const compare = useStore((s) => s.compare);
  const cues = useStore((s) => s.project.cues);
  const [field, setField] = useState<'text' | 'tr'>('tr');
  const [onlyDiff, setOnlyDiff] = useState(true);
  const close = () => set({ modal: null, compare: null });

  useEffect(() => {
    if (!open) return;
    setField(useStore.getState().project.cues.some((c) => c.tr.trim()) ? 'tr' : 'text');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !useStore.getState().dialog) close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const rows = useMemo(() => (compare ? (compare.byId ? alignById : alignByTime)(cues, compare.cues, field) : []), [compare, cues, field]);
  if (!open || !compare) return null;
  const diff = rows.filter((r) => !sameText(r.mine, r.other));
  const shown = onlyDiff ? diff : rows;
  const usable = diff.filter((r): r is typeof r & { index: number } => r.index !== null && r.other.trim() !== '');
  const n = (x: number) => x.toLocaleString(uiLocale());
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-label={t('Compare')}>
        <div className="modal-title">
          {t('Compare')}: {compare.label}
        </div>
        <div className="modal-body">
          <div className="row wrap">
            <label className="field">
              <span>{t('Compare With')}</span>
              <select value={field} onChange={(e) => setField(e.target.value as 'text' | 'tr')}>
                <option value="tr">{t('Translation')}</option>
                <option value="text">{t('Source')}</option>
              </select>
            </label>
            <label className="check small">
              <input type="checkbox" checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)} />
              {t('Only Differences')}
            </label>
          </div>
          <p className="note">
            {n(diff.length)} different · {n(rows.length - diff.length)} same. Click a line number to jump to it. Ctrl+Z undoes any change.
          </p>
          <div className="review-list">
            {shown.length === 0 && <p className="muted">No differences.</p>}
            {shown.map((r, k) => {
              const same = sameText(r.mine, r.other);
              const parts = same ? [] : wordDiff(r.mine, r.other);
              return (
                <div className="review-item" key={`${r.index ?? 'x'}-${r.start}-${k}`}>
                  <div className="head">
                    {r.index === null ? (
                      <span className="muted">
                        {formatShortTime(r.start)} · {t('Not in Current')}
                      </span>
                    ) : (
                      <button className="link-btn" onClick={() => selectCue(r.index!)} title={t('Go to Line')}>
                        #{r.index + 1} · {formatShortTime(r.start)}
                      </button>
                    )}
                  </div>
                  <div className="cmp-line">
                    <span className="cmp-label">{t('Current')}</span>
                    <span className="cmp-text">{r.mine ? same ? r.mine : <Diff parts={parts} show="del" /> : <span className="muted">—</span>}</span>
                  </div>
                  <div className="cmp-line">
                    <span className="cmp-label">{t('Other')}</span>
                    <span className="cmp-text">{r.other ? same ? r.other : <Diff parts={parts} show="add" /> : <span className="muted">—</span>}</span>
                  </div>
                  {!same && r.index !== null && r.other.trim() && (
                    <div className="buttons">
                      <button className="btn small" onClick={() => applyCompared([{ index: r.index!, other: r.other }], field)}>
                        {t('Use Other')}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        <div className="modal-buttons">
          <button className="btn" disabled={!usable.length} onClick={() => applyCompared(usable, field)}>
            {t('Use Other for All')} ({n(usable.length)})
          </button>
          <button className="btn primary" onClick={close}>
            {t('Close')}
          </button>
        </div>
      </div>
    </div>
  );
}
