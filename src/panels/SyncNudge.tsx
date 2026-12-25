import { useState } from 'react';
import { t } from '../lib/i18n';
import { useStore } from '../state/store';
import { formatShortcut } from '../state/shortcuts';
import * as E from '../state/edit';
import * as Sy from '../state/sync';

const BUTTONS: { glyph: string; scope: Sy.NudgeScope; dir: -1 | 1; label: string; shortcut: string }[] = [
  { glyph: '«', scope: 'after', dir: -1, label: 'Move lines from here earlier', shortcut: 'Alt+Shift+ArrowLeft' },
  { glyph: '‹', scope: 'line', dir: -1, label: 'Move this line earlier', shortcut: 'Alt+ArrowLeft' },
  { glyph: '›', scope: 'line', dir: 1, label: 'Move this line later', shortcut: 'Alt+ArrowRight' },
  { glyph: '»', scope: 'after', dir: 1, label: 'Move lines from here later', shortcut: 'Alt+Shift+ArrowRight' },
];

export function SyncNudge() {
  const step = useStore((s) => s.settings.syncStep);
  const can = useStore(() => Sy.canNudge());
  const moved = useStore((s) => (s.nudged ? Sy.nudgedFor(null) : 0));
  const canUndo = useStore((s) => s.historySize[0] > 0);
  const [tip, setTip] = useState(-1);
  const sec = (step / 1000).toFixed(1);
  const b = BUTTONS[tip];

  return (
    <div className="sync-nudge" role="group" aria-label={t('Sync')}>
      <span className="label">{t('Sync')}</span>
      <div className="nudge-btns">
        {BUTTONS.map((x, i) => {
          const text = `${x.label} ${sec}s · ${formatShortcut(x.shortcut)}`;
          return (
            <button
              key={x.glyph}
              className="nudge-btn"
              aria-label={text}
              disabled={!can}
              onMouseEnter={() => setTip(i)}
              onMouseLeave={() => setTip(-1)}
              onFocus={() => setTip(i)}
              onBlur={() => setTip(-1)}
              onClick={() => Sy.nudge(x.scope, x.dir)}
            >
              {x.glyph}
            </button>
          );
        })}
        {b && can && (
          <span className="nudge-tip" role="tooltip" style={{ left: tip * 26 + 12 }}>
            {`${b.label} ${sec}s · ${formatShortcut(b.shortcut)}`}
          </span>
        )}
      </div>
      <select className="nudge-step" aria-label={t('Step')} value={step} onChange={(e) => Sy.setSyncStep(Number(e.target.value))}>
        <option value={100}>0.1s</option>
        <option value={500}>0.5s</option>
        <option value={1000}>1s</option>
      </select>
      {moved !== 0 && (
        <span className="nudge-moved" title="Moved so far for the selected line">
          {Sy.signedSeconds(moved)}
        </span>
      )}
      <button className="nudge-undo" disabled={!canUndo} title="Undo (Ctrl+Z). Repeated presses on the same line undo together." onClick={E.undo}>
        {t('Undo')}
      </button>
    </div>
  );
}
