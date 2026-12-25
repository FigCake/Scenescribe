import { t } from '../lib/i18n';
import { useEffect, useMemo, useState } from 'react';
import { set, setStatus, useStore } from '../state/store';
import { editCues } from '../state/edit';
import { hasVideo } from '../state/player';
import { FPS_PRESETS, retime, snapFps, syncWarnings, twoPoint } from '../lib/syncMath';
import { formatClockTime, parseOffset, parseTime, signedSeconds } from '../lib/timecode';
import { parseFps } from '../lib/timing';
import { formatShortTime } from '../lib/srt';
import { uiLocale } from '../lib/format';

type Mode = 'shift' | 'two' | 'fps';

type Plan = { from: number; scale: number; offset: number } | { why: string };

export function SyncDialog() {
  const open = useStore((s) => s.modal === 'sync');
  const cues = useStore((s) => s.project.cues);
  const selected = useStore((s) => s.selectedCue);
  const playerMs = useStore((s) => s.playerMs);
  const videoFps = useStore((s) => snapFps(parseFps(s.mediaInfo?.video ?? null)));
  const [mode, setMode] = useState<Mode>('shift');
  const [fromSelected, setFromSelected] = useState(false);
  const [shift, setShift] = useState('+0.000');
  const [a, setA] = useState(0);
  const [b, setB] = useState(0);
  const [ta, setTa] = useState('');
  const [tb, setTb] = useState('');
  const [fpsFrom, setFpsFrom] = useState(25);
  const [fpsTo, setFpsTo] = useState(24000 / 1001);

  useEffect(() => {
    if (!open) return;
    const last = Math.max(0, cues.length - 1);
    setA(0);
    setB(last);
    setTa(cues[0] ? formatClockTime(cues[0].start) : '');
    setTb(cues[last] ? formatClockTime(cues[last].start) : '');
    setFromSelected(false);
    setShift('+0.000');
    const to = videoFps ?? 24000 / 1001;
    setFpsTo(to);
    setFpsFrom(Math.abs(to - 25) < 0.01 ? 24000 / 1001 : 25);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !useStore.getState().dialog) set({ modal: null });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const plan = useMemo((): Plan => {
    if (mode === 'shift') {
      const ms = parseOffset(shift);
      if (ms === null) return { why: 'Enter the offset in seconds (e.g. 1.5 or -0.25) or as a time (e.g. -1:02.5).' };
      return { from: fromSelected && selected >= 0 ? selected : 0, scale: 1, offset: ms };
    }
    if (mode === 'fps') {
      if (fpsFrom === fpsTo) return { why: 'Choose two different frame rates.' };
      return { from: 0, scale: fpsFrom / fpsTo, offset: 0 };
    }
    const pa = parseTime(ta);
    const pb = parseTime(tb);
    if (pa === null || pb === null) return { why: 'Enter both times as h:mm:ss.mmm (e.g. 0:01:23.450).' };
    if (!cues[a] || !cues[b]) return { why: 'Choose two lines.' };
    if (a !== b && cues[a].start === cues[b].start) return { why: 'Choose two lines that start at different times.' };
    const p = twoPoint(cues[a].start, pa, cues[b].start, pb);
    if (!(p.scale > 0.5 && p.scale < 2)) return { why: `These times give a speed ratio of ${p.scale.toFixed(3)}. Check that each time belongs to its line.` };
    return { from: 0, ...p };
  }, [mode, shift, fromSelected, selected, ta, tb, a, b, cues, fpsFrom, fpsTo]);

  if (!open) return null;
  const ok = 'scale' in plan;
  const exIndex = mode === 'two' ? b : mode === 'fps' ? cues.length - 1 : ok ? Math.min(plan.from, cues.length - 1) : 0;
  const example = ok ? cues[exIndex] : undefined;
  const after = example && ok ? retime([example], 0, plan.scale, plan.offset)[0] : null;
  const warn = ok ? syncWarnings(cues, plan.from, plan.scale, plan.offset) : null;
  const unchanged = ok && plan.scale === 1 && plan.offset === 0;
  const canMatch = hasVideo() && !!cues[selected];

  const apply = () => {
    if (!ok || unchanged) return;
    editCues('Sync adjustment', (c) => retime(c, plan.from, plan.scale, plan.offset));
    set({ modal: null });
    const n = cues.length - plan.from;
    const what = plan.scale !== 1 ? `speed ×${plan.scale.toFixed(5)}${plan.offset ? `, ${signedSeconds(plan.offset, 3)}` : ''}` : signedSeconds(plan.offset, 3);
    setStatus(`Adjusted ${n.toLocaleString(uiLocale())} lines (${what}). Undo with Ctrl+Z.`, 'ok');
  };

  const lineSelect = (value: number, onChange: (v: number) => void, label: string) => (
    <select value={value} aria-label={label} onChange={(e) => onChange(Number(e.target.value))}>
      {cues.map((c, i) => (
        <option key={c.id} value={i}>
          {`${i + 1}. ${formatShortTime(c.start)} ${c.text.slice(0, 30)}`}
        </option>
      ))}
    </select>
  );

  const fpsSelect = (value: number, onChange: (v: number) => void, label: string) => (
    <select value={String(value)} aria-label={label} onChange={(e) => onChange(Number(e.target.value))}>
      {FPS_PRESETS.map((p) => (
        <option key={p.label} value={String(p.value)}>
          {`${p.label} fps`}
        </option>
      ))}
    </select>
  );

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && set({ modal: null })}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={t('Sync Adjustment')}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !(e.target instanceof HTMLSelectElement) && !(e.target instanceof HTMLButtonElement)) apply();
        }}
      >
        <div className="modal-title">{t('Sync Adjustment')}</div>
        <div className="modal-body sync">
          <div className="seg" role="radiogroup">
            <button role="radio" aria-checked={mode === 'shift'} className={mode === 'shift' ? 'on' : ''} onClick={() => setMode('shift')}>
              {t('Shift')}
            </button>
            <button role="radio" aria-checked={mode === 'two'} className={mode === 'two' ? 'on' : ''} onClick={() => setMode('two')}>
              {t('Two-Point Sync')}
            </button>
            <button role="radio" aria-checked={mode === 'fps'} className={mode === 'fps' ? 'on' : ''} onClick={() => setMode('fps')}>
              {t('Frame Rate')}
            </button>
          </div>
          {mode === 'shift' && (
            <>
              <p className="note">Use when all subtitles are early or late by the same amount. + delays, - advances (e.g. -1.5).</p>
              <label className="field">
                <span>{t('Offset (s)')}</span>
                <div className="row" style={{ flex: 1 }}>
                  <input className="clock" value={shift} onChange={(e) => setShift(e.target.value)} style={{ flex: 1 }} />
                  <button
                    className="btn small"
                    disabled={!canMatch}
                    title="Set the offset so the selected line starts at the current playback position"
                    onClick={() => setShift(signedSeconds(playerMs - cues[selected].start, 3, ''))}
                  >
                    {t('Selected Line to Playhead')}
                  </button>
                </div>
              </label>
              <label className="check">
                <input type="checkbox" checked={fromSelected} disabled={!cues[selected]} onChange={(e) => setFromSelected(e.target.checked)} />
                {cues[selected] ? `${t('From Selected')} (#${selected + 1})` : t('From Selected')}
              </label>
            </>
          )}
          {mode === 'two' && (
            <>
              <p className="note">
                Use when subtitles drift over time (frame rate mismatch). Enter the correct start time for one early and one late line; everything is rescaled to match.
              </p>
              <div className="sync-point">
                {lineSelect(a, setA, t('First Line'))}
                <span>→</span>
                <input className="clock" value={ta} aria-label={t('First Line')} onChange={(e) => setTa(e.target.value)} />
                <button className="btn small" disabled={!hasVideo()} onClick={() => setTa(formatClockTime(playerMs))} title="Current playback position">
                  {t('Playhead')}
                </button>
              </div>
              <div className="sync-point">
                {lineSelect(b, setB, t('Second Line'))}
                <span>→</span>
                <input className="clock" value={tb} aria-label={t('Second Line')} onChange={(e) => setTb(e.target.value)} />
                <button className="btn small" disabled={!hasVideo()} onClick={() => setTb(formatClockTime(playerMs))} title="Current playback position">
                  {t('Playhead')}
                </button>
              </div>
            </>
          )}
          {mode === 'fps' && (
            <>
              <p className="note">
                Use when the subtitles were timed for another release of the same video (e.g. a 25 fps PAL release on a 23.976 fps video). All times are rescaled.
              </p>
              <label className="field">
                <span>{t('Subtitles')}</span>
                {fpsSelect(fpsFrom, setFpsFrom, t('Subtitle Frame Rate'))}
              </label>
              <label className="field">
                <span>{t('Video')}</span>
                {fpsSelect(fpsTo, setFpsTo, t('Video Frame Rate'))}
              </label>
              {videoFps === null && <p className="note">The video&apos;s frame rate is unknown. Check it in your player.</p>}
            </>
          )}
          {ok && plan.scale !== 1 && <p className="note">Speed ratio {plan.scale.toFixed(5)} (e.g. 25 → 23.976 fps is 1.04271)</p>}
          <p className={`note ${ok ? '' : 'error-text'}`}>
            {!ok
              ? plan.why
              : example && after
                ? `${t('Line')} ${exIndex + 1}: ${formatShortTime(example.start)} → ${formatShortTime(after.start)}`
                : ''}
          </p>
          {warn && warn.clamped > 0 && (
            <p className="note error-text">
              ⚠ {warn.clamped} {warn.clamped === 1 ? 'line would start' : 'lines would start'} before 0:00 and be moved to 0:00.
            </p>
          )}
          {warn && warn.overlap && <p className="note error-text">⚠ Line {plan && 'from' in plan ? plan.from + 1 : ''} would overlap the line before it.</p>}
        </div>
        <div className="modal-buttons">
          <button className="btn" onClick={() => set({ modal: null })}>
            {t('Cancel')}
          </button>
          <button className="btn primary" disabled={!ok || unchanged || cues.length === 0} onClick={apply}>
            {t('Apply')}
          </button>
        </div>
      </div>
    </div>
  );
}
