import { t } from '../lib/i18n';
import { useEffect, useMemo } from 'react';
import { set, updateSettings, useStore } from '../state/store';
import { editCues } from '../state/edit';
import { setStatus } from '../state/store';
import { CHANGE_LABEL, DEFAULT_TIMING, parseFps, tidyTiming, type ChangeKind, type TimingOptions } from '../lib/timing';
import { formatShortTime } from '../lib/srt';
import { findShots, shotsFor, shotsInput } from '../state/shots';
import { uiLocale } from '../lib/format';

export function TimingDialog() {
  const open = useStore((s) => s.modal === 'timing');
  const cues = useStore((s) => s.project.cues);
  const saved = useStore((s) => s.settings.timingOptions);
  const video = useStore((s) => s.mediaInfo?.video ?? null);
  const fps = parseFps(video) ?? 24;
  const o: TimingOptions = { ...DEFAULT_TIMING, ...saved, fps };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !useStore.getState().dialog) set({ modal: null });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const job = useStore((s) => s.job);
  useStore((s) => s.shots);
  const input = shotsInput();
  const shots = shotsFor(input);
  const result = useMemo(() => (open ? tidyTiming(cues, o, shots ?? []) : null), [open, cues, shots, JSON.stringify(o)]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!open || !result) return null;

  const patch = (p: Partial<TimingOptions>) => updateSettings((s) => ({ ...s, timingOptions: { ...s.timingOptions, ...p } }));
  const counts = new Map<ChangeKind, number>();
  for (const c of result.changes) for (const k of c.kinds) counts.set(k, (counts.get(k) ?? 0) + 1);
  const index = new Map(result.cues.map((c, i) => [c.id, i]));
  const merged = cues.length - result.cues.length;

  const field = (key: Exclude<keyof TimingOptions, 'snapShots'>, label: string, unit: string, step = 1) => (
    <label className="field">
      <span>{t(label)}</span>
      <span className="row">
        <input type="number" min={0} step={step} value={o[key]} onChange={(e) => e.target.value !== '' && patch({ [key]: Number(e.target.value) })} style={{ width: 90 }} />
        <span className="muted">{unit}</span>
      </span>
    </label>
  );

  const apply = () => {
    editCues('Timing cleanup', () => result.cues);
    setStatus(`Timing cleaned up: ${result.changes.length.toLocaleString(uiLocale())} lines${merged ? ` (${merged} merged)` : ''}. Undo with Ctrl+Z.`, 'ok');
    set({ modal: null });
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && set({ modal: null })}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-label={t('Timing Cleanup')}>
        <div className="modal-title">{t('Timing Cleanup')}</div>
        <div className="modal-body">
          <p className="note">
            Defaults: 2-frame gaps, 5/6 s (833 ms) minimum, 7 s maximum. Calculated at {fps.toFixed(3).replace(/\.?0+$/, '')} fps. Changes are
            previewed before applying.
          </p>
          <div className="timing-grid">
            {field('minGapFrames', 'Minimum Gap', 'frames')}
            {field('chainMs', 'Chain Threshold', 'ms', 50)}
            {field('minDurationMs', 'Minimum Duration', 'ms', 50)}
            {field('maxDurationMs', 'Maximum Duration', 'ms', 500)}
            {field('leadInMs', 'Lead-in', 'ms', 50)}
            {field('leadOutMs', 'Lead-out', 'ms', 50)}
          </div>
          <label className="check">
            <input type="checkbox" checked={o.mergeShortMs > 0} onChange={(e) => patch({ mergeShortMs: e.target.checked ? 600 : 0 })} />
            {t('Merge Short Lines')}
          </label>
          <div className="row" style={{ marginTop: 6 }}>
            <label className="check" style={{ marginTop: 0 }}>
              <input type="checkbox" checked={o.snapShots} disabled={!shots} onChange={(e) => patch({ snapShots: e.target.checked })} />
              {t('Snap to Shot Changes')}
            </label>
            {shots ? (
              <span className="muted">{shots.length.toLocaleString(uiLocale())} shot changes</span>
            ) : job?.label === 'Shot Detection' ? (
              <span className="muted">Detecting… {Math.round(job.fraction * 100)}%</span>
            ) : (
              <button className="btn small" disabled={!!job || !input} onClick={() => void findShots()} title={input ? '' : 'For DVDs, make a preview video first'}>
                {t('Detect Shot Changes')}
              </button>
            )}
          </div>
          <div className="section">
            <b>{result.changes.length.toLocaleString(uiLocale())} changes</b>{' '}
            <span className="muted">
              {[...counts].map(([k, n]) => `${CHANGE_LABEL[k]} ${n}`).join(' · ')}
              {merged ? ` · lines ${cues.length} → ${result.cues.length}` : ''}
            </span>
            {result.changes.length > 0 && (
              <table className="grid-table timing-preview">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>{t('Before')}</th>
                    <th>{t('After')}</th>
                    <th>{t('Reason')}</th>
                  </tr>
                </thead>
                <tbody>
                  {result.changes.slice(0, 200).map((c) => (
                    <tr key={c.id}>
                      <td className="mono">{(index.get(c.id) ?? 0) + 1}</td>
                      <td className="mono">
                        {formatShortTime(c.before.start)} – {formatShortTime(c.before.end)}
                      </td>
                      <td className="mono">
                        {formatShortTime(c.after.start)} – {formatShortTime(c.after.end)}
                      </td>
                      <td>{c.kinds.map((k) => CHANGE_LABEL[k]).join(', ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {result.changes.length > 200 && <p className="note">Showing the first 200 changes.</p>}
          </div>
        </div>
        <div className="modal-buttons">
          <button className="btn" onClick={() => patch({ ...DEFAULT_TIMING })}>
            {t('Defaults')}
          </button>
          <button className="btn primary" disabled={!result.changes.length} onClick={apply}>
            {t('Apply')}
          </button>
          <button className="btn" onClick={() => set({ modal: null })}>
            {t('Close')}
          </button>
        </div>
      </div>
    </div>
  );
}
