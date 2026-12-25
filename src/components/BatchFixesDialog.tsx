import { t } from '../lib/i18n';
import { useEffect, useState } from 'react';
import { useStore } from '../state/store';
import { previewFixHits } from '../state/queue';
import { looksLikeSpellingFix } from '../lib/batchFixes';

export function BatchFixesDialog() {
  const req = useStore((s) => (s.modal === 'batchFixes' ? s.batchFixes : null));
  const [off, setOff] = useState<Set<number>>(new Set());
  const [here, setHere] = useState(true);
  const [done, setDone] = useState(true);
  const [waiting, setWaiting] = useState(true);
  const [doneHits, setDoneHits] = useState<number[] | null>(null);

  useEffect(() => {
    setOff(new Set((req?.fixes ?? []).flatMap((f, i) => (looksLikeSpellingFix(f) ? [] : [i]))));
    setDoneHits(null);
    if (!req?.donePaths.length) return;
    let alive = true;
    void previewFixHits(req.donePaths, req.fixes).then((h) => alive && setDoneHits(h));
    return () => {
      alive = false;
    };
  }, [req]);

  useEffect(() => {
    if (!req) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !useStore.getState().dialog) req.resolve(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [req]);

  if (!req) return null;
  const { fixes, hereHits, donePaths } = req;
  const chosen = fixes.filter((_, i) => !off.has(i));
  const hereLines = hereHits.reduce((a, n, i) => a + (off.has(i) ? 0 : n), 0);
  const toggle = (i: number) =>
    setOff((s) => {
      const n = new Set(s);
      if (n.has(i)) n.delete(i);
      else n.add(i);
      return n;
    });
  const useHere = here && hereLines > 0;
  const useDone = done && donePaths.length > 0;
  const useWaiting = waiting && req.waiting > 0;
  const apply = () => req.resolve({ fixes: chosen, here: useHere, done: useDone, waiting: useWaiting });
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && req.resolve(null)}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-label={t('Apply Fixes to Other Episodes')}>
        <div className="modal-title">{t('Apply Fixes to Other Episodes')}</div>
        <div className="modal-body">
          <p className="note">You changed these words in the source text. Fix them the same way in the other episodes of the batch queue too?</p>
          <div className="queue-list" aria-label={t('Fixes')}>
            {fixes.map((f, i) => (
              <label className="check fix-row" key={`${f.from}→${f.to}`}>
                <input type="checkbox" checked={!off.has(i)} onChange={() => toggle(i)} />
                <span>
                  <span className="tr-old">{f.from}</span> → <b>{f.to}</b>
                  <span className="queue-note">
                    {!looksLikeSpellingFix(f) && 'Reworded, not a spelling fix? Check before applying. · '}
                    {hereHits[i]} more here
                    {donePaths.length > 0 && ` · ${doneHits ? doneHits[i] : '…'} in other episodes`}
                  </span>
                </span>
              </label>
            ))}
          </div>
          <div className="label">{t('Apply To')}</div>
          <label className="check">
            <input type="checkbox" checked={useHere} disabled={!hereLines} onChange={(e) => setHere(e.target.checked)} />
            <span>
              {t('This Episode')} ({hereLines} {hereLines === 1 ? 'line' : 'lines'})
            </span>
          </label>
          <label className="check">
            <input type="checkbox" checked={useDone} disabled={!donePaths.length} onChange={(e) => setDone(e.target.checked)} />
            <span>
              {t('Already Transcribed Episodes')} ({donePaths.length})
            </span>
          </label>
          <label className="check">
            <input type="checkbox" checked={useWaiting} disabled={!req.waiting} onChange={(e) => setWaiting(e.target.checked)} />
            <span>
              {t('Episodes Still Waiting')} ({req.waiting})
            </span>
          </label>
          <p className="note">Episodes already transcribed get a backup first. Waiting episodes are transcribed with these words as hints and fixed right after.</p>
        </div>
        <div className="modal-buttons">
          <button className="btn primary" disabled={!chosen.length || !(useHere || useDone || useWaiting)} onClick={apply}>
            {t('Apply')}
          </button>
          <button className="btn" onClick={() => req.resolve({ fixes: [], here: false, done: false, waiting: false })} title="Don't ask about these fixes again">
            {t('Skip')}
          </button>
          <button className="btn" onClick={() => req.resolve(null)} title="Ask again later">
            {t('Later')}
          </button>
        </div>
      </div>
    </div>
  );
}
