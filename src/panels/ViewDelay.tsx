import { useEffect, useRef } from 'react';
import { t } from '../lib/i18n';
import { updateLayout, useStore } from '../state/store';
import * as P from '../state/player';
import * as Sy from '../state/sync';

export function VideoMenu({ at, onClose }: { at: { x: number; y: number }; onClose: () => void }) {
  const delayOpen = useStore((s) => s.viewDelayOpen);
  const viewDelay = useStore((s) => s.viewDelay);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    box.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('mousedown', onClose);
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('mousedown', onClose);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);

  const item = (run: () => void) => () => {
    run();
    onClose();
  };

  return (
    <div
      ref={box}
      className="video-menu"
      role="menu"
      aria-label={t('Video Preview')}
      style={{ left: at.x, top: at.y }}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        e.stopPropagation();
        const items = [...(box.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
        const i = items.indexOf(document.activeElement as HTMLButtonElement);
        items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
      }}
    >
      <button role="menuitemcheckbox" aria-checked={delayOpen} onClick={item(() => Sy.openViewDelay(!delayOpen))}>
        <span className="check">{delayOpen ? '✓' : ''}</span>
        {t('Subtitle Sync (View Only)')}
      </button>
      <button role="menuitem" disabled={viewDelay === 0} onClick={item(Sy.resetViewDelay)}>
        <span className="check" />
        {t('Reset View-Only Delay')}
      </button>
      <div className="sep" />
      <button role="menuitem" onClick={item(P.togglePlay)}>
        <span className="check" />
        {t('Play / Pause')}
      </button>
      <button role="menuitem" onClick={item(() => updateLayout({ videoOpen: false }))}>
        <span className="check" />
        {t('Hide Video Panel')}
      </button>
    </div>
  );
}

export function ViewDelayBar({ delay }: { delay: number }) {
  return (
    <div className="view-delay-bar" role="group" aria-label={t('Subtitle Sync (View Only)')}>
      <span className="vd-label" title={t('Subtitle Sync (View Only)')}>
        {t('Subtitle Sync (View Only)')}
      </span>
      <button className="vd-btn" aria-label="Show subtitles earlier (view only, <)" title="Earlier (view only) · <" onClick={() => Sy.changeViewDelay(-1)}>
        ‹
      </button>
      <span className="vd-value">{Sy.signedSeconds(delay)}</span>
      <button className="vd-btn" aria-label="Show subtitles later (view only, >)" title="Later (view only) · >" onClick={() => Sy.changeViewDelay(1)}>
        ›
      </button>
      <span className="spacer" />
      <button className={`vd-apply ${delay ? 'on' : ''}`} disabled={!delay} title="Move every line in the file by this amount (undoable)" onClick={() => void Sy.applyViewDelay()}>
        {t('Apply to File')}
      </button>
      <button className="vd-text" disabled={!delay} onClick={Sy.resetViewDelay}>
        {t('Reset')}
      </button>
      <button className="vd-btn plain" aria-label={t('Close')} title="Close (the view-only delay is kept)" onClick={() => Sy.openViewDelay(false)}>
        ×
      </button>
    </div>
  );
}
