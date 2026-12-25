import { t } from '../lib/i18n';
import { set, useStore } from '../state/store';
import { baseName } from '../lib/paths';
import { continueQueue, stopQueue } from '../state/queue';

export function QueueReviewBar() {
  const item = useStore((s) => (s.queue.paused ? s.queue.items.find((x) => x.id === s.queue.paused) : null));
  const stopping = useStore((s) => s.queue.stopping);
  const job = useStore((s) => s.job);
  const waiting = useStore((s) => s.queue.items.filter((x) => x.status === 'wait').length);
  if (!item) return null;
  return (
    <div className="queue-review-bar" role="status">
      <span>
        <b>{t('Batch Queue Paused')}</b> · {baseName(item.path, true)}: fix the transcription, then click Continue.
        {waiting > 0 && <span className="muted"> {waiting} more waiting.</span>}
      </span>
      <span className="queue-review-buttons">
        <button className="btn small" onClick={() => set({ modal: 'queue' })}>
          {t('Batch Queue…')}
        </button>
        <button className="btn small danger" disabled={stopping} onClick={() => void stopQueue()}>
          {t('Stop')}
        </button>
        <button className="btn small primary" disabled={!!job || stopping} onClick={continueQueue} title={job ? 'Wait for the current task to finish' : undefined}>
          {t('Continue')}
        </button>
      </span>
    </div>
  );
}
