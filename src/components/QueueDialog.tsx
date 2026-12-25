import { t } from '../lib/i18n';
import { useEffect } from 'react';
import { set, useStore } from '../state/store';
import { EXPORT_KINDS, type ExportKind } from '../lib/exportSubs';
import { QUEUE_REVIEWS, QUEUE_STATUS_LABEL, queueSummary, type QueueReview } from '../lib/queue';
import { baseName } from '../lib/paths';
import * as Q from '../state/queue';
import { command, disabledReason, isEnabled } from '../state/commands';

export function QueueDialog() {
  const open = useStore((s) => s.modal === 'queue');
  const queue = useStore((s) => s.queue);
  const o = useStore((s) => s.settings.queueOptions);
  const job = useStore((s) => s.job);
  useStore((s) => s.project.cues);
  const shareCmd = command('tools.shareFixes');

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
  const { items, running, stopping, paused } = queue;
  const waiting = items.filter((x) => x.status === 'wait').length;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-label={t('Batch Queue')}>
        <div className="modal-title">{t('Batch Queue')}</div>
        <div className="modal-body">
          <p className="note">
            Applies the current project's <b>settings</b> (prompts, characters, glossary, hints, line length, languages, transcription settings) to every file. A project
            (.scenescribe) is saved next to each video, numbered like (2) if the name exists. You can drop files onto this window.
          </p>
          <div className="queue-list" aria-label={t('Files')}>
            {items.length === 0 && <div className="muted queue-empty">No files yet. Click Add Files.</div>}
            {items.map((x, i) => (
              <div className={`queue-row ${x.status}`} key={x.id}>
                <span className="queue-no">{i + 1}</span>
                <span className="queue-name" title={x.path}>
                  {baseName(x.path, true)}
                  {(x.note || x.outputs.length > 0) && (
                    <span className="queue-note">
                      {x.note}
                      {x.outputs.length > 0 && ` · saved: ${x.outputs.join(', ')}`}
                    </span>
                  )}
                </span>
                <span className={`queue-status ${x.status}`}>{t(paused === x.id ? 'Paused' : QUEUE_STATUS_LABEL[x.status])}</span>
                <span className="queue-move">
                  {x.status === 'wait' && (
                    <>
                      <button className="btn small" disabled={i === 0} onClick={() => Q.moveInQueue(x.id, -1)} title={t('Move Up')} aria-label={`${t('Move Up')} ${baseName(x.path, true)}`}>
                        ↑
                      </button>
                      <button className="btn small" disabled={i === items.length - 1} onClick={() => Q.moveInQueue(x.id, 1)} title={t('Move Down')} aria-label={`${t('Move Down')} ${baseName(x.path, true)}`}>
                        ↓
                      </button>
                    </>
                  )}
                  {x.projectPath && !running && (
                    <button className="btn small" onClick={() => void Q.openQueueEpisode(x.id)} title="Open this episode to check or fix it" aria-label={`${t('Open')} ${baseName(x.path, true)}`}>
                      {t('Open')}
                    </button>
                  )}
                </span>
                <button className="btn small" disabled={running && (x.status === 'run' || paused === x.id)} onClick={() => Q.removeFromQueue(x.id)} aria-label={`${t('Remove')} ${baseName(x.path, true)}`}>
                  {t('Remove')}
                </button>
              </div>
            ))}
          </div>
          <div className="queue-tools">
            <button className="btn" onClick={() => void Q.addFilesDialog()}>
              {t('Add Files…')}
            </button>
            <button className="btn" disabled={running || !items.some((x) => x.status !== 'wait')} onClick={Q.tidyQueue} title="Remove finished files; requeue failed or stopped ones">
              {t('Reset')}
            </button>
            <button className="btn" disabled={!isEnabled(shareCmd)} onClick={() => void Q.offerFixes({ manual: true })} title={disabledReason(shareCmd) ?? 'Find words you fixed in this episode and apply them to the other episodes'}>
              {t('Share My Fixes…')}
            </button>
            <span className="muted">{items.length ? queueSummary(items) : ''}</span>
          </div>
          <label className="field">
            <span>{t('Pause for Review')}</span>
            <select value={o.review} disabled={running} onChange={(e) => Q.setQueueOptions({ review: e.target.value as QueueReview })} aria-label={t('Pause for Review')}>
              {QUEUE_REVIEWS.map((r) => (
                <option key={r.value} value={r.value}>
                  {t(r.label)}
                </option>
              ))}
            </select>
          </label>
          {o.review !== 'none' && (
            <p className="note">
              The queue stops after transcribing so you can fix the source text. Words you fix are used for the next files, and you can apply them to the files already done.
            </p>
          )}
          <label className="check">
            <input type="checkbox" checked={o.translate} disabled={running} onChange={(e) => Q.setQueueOptions({ translate: e.target.checked })} />
            <span>{t('Translate After Transcribing')}</span>
          </label>
          <label className="field">
            <span>{t('Also Export')}</span>
            <select
              value={o.exportKind ?? ''}
              disabled={running}
              onChange={(e) => Q.setQueueOptions({ exportKind: (e.target.value || null) as ExportKind | null })}
              aria-label={t('Also Export')}
            >
              <option value="">{t('Project Only')}</option>
              {EXPORT_KINDS.map((k) => (
                <option key={k.value} value={k.value}>
                  {t(k.label)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="modal-buttons">
          {paused && (
            <button className="btn primary" disabled={!!job || stopping} onClick={Q.continueQueue}>
              {t('Continue')}
            </button>
          )}
          {running ? (
            <button className="btn danger" disabled={stopping} onClick={() => void Q.stopQueue()}>
              {stopping ? 'Stopping…' : t('Stop')}
            </button>
          ) : (
            <button className="btn primary" disabled={!waiting || !!job} onClick={() => void Q.runQueue()}>
              {t('Start')} ({waiting})
            </button>
          )}
          <button className="btn" onClick={close}>
            {t(running ? 'Hide' : 'Close')}
          </button>
        </div>
      </div>
    </div>
  );
}
