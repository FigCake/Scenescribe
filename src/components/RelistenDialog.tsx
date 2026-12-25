import { t } from '../lib/i18n';
import { useEffect, useMemo, useState } from 'react';
import { set, useStore } from '../state/store';
import { languageOptions, whisperLanguageName } from '../lib/languages';
import { formatShortTime } from '../lib/srt';
import { formatBytes } from '../lib/format';
import { cloudModel } from '../lib/cloudAsr';
import { applyRelisten, relistenCue, relistenMany } from '../state/relisten';
import { effectiveModelId } from '../state/models';
import { selectCue } from '../state/player';

type Range = 'one' | 'around' | 'flagged' | 'srcReview';

export function RelistenDialog() {
  const open = useStore((s) => s.modal === 'relisten');
  const index = useStore((s) => s.selectedCue);
  const cues = useStore((s) => s.project.cues);
  const asr = useStore((s) => s.project.asr);
  const models = useStore((s) => s.models);
  const main = useStore((s) => (s.project.sourceLanguage !== 'auto' ? s.project.sourceLanguage : s.project.detectedLanguage));
  const cue = cues[index];
  const [language, setLanguage] = useState('auto');
  const [range, setRange] = useState<Range>('one');
  const [model, setModel] = useState('');

  const ranges = useMemo(() => {
    const ids = (pred: (i: number) => boolean) => cues.map((c, i) => (pred(i) && c.text.trim() ? c.id : null)).filter((x): x is string => !!x);
    return {
      one: cue ? [cue.id] : [],
      around: ids((i) => Math.abs(i - index) <= 1),
      flagged: ids((i) => !!cues[i].flag),
      srcReview: ids((i) => !!cues[i].srcReview),
    } satisfies Record<Range, string[]>;
  }, [cues, index, cue]);

  useEffect(() => {
    if (!open) return;
    setRange(cue ? 'one' : 'flagged');
    setModel('');
    setLanguage(cue?.lang ?? main ?? 'auto');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !useStore.getState().dialog) set({ modal: null });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;
  const close = () => set({ modal: null });
  const ids = ranges[range];
  const current = effectiveModelId(asr);
  const currentLabel = cloudModel(current)?.label ?? current;
  const whisper = (models ?? []).filter((m) => m.asr && m.engine === 'whisper').sort((a, b) => b.accuracy - a.accuracy);
  const go = () => {
    close();
    if (range === 'one' && cue) void relistenCue(index, language, model || null);
    else void relistenMany(ids, language, model || null);
  };
  const short = range === 'one' && cue && cue.end - cue.start < 1500;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={t('Re-transcribe')}>
        <div className="modal-title">
          {t('Re-transcribe')}
          {cue && (
            <span className="muted">
              {' '}
              (#{index + 1} · {formatShortTime(cue.start)} – {formatShortTime(cue.end)})
            </span>
          )}
        </div>
        <div className="modal-body">
          <p className="note">
            Re-transcribes only the selected range. Choose the spoken language for foreign phrases, or a more accurate model for misheard lines. Recognition hints are
            included. If a line mixes two languages, split it first (Ctrl+K).
          </p>
          {cue && range === 'one' && <p className="mono">{cue.text || '—'}</p>}
          <label className="field">
            <span>{t('Range')}</span>
            <select value={range} onChange={(e) => setRange(e.target.value as Range)} aria-label={t('Range')}>
              <option value="one" disabled={!cue}>
                {t('This Line')}
              </option>
              <option value="around" disabled={!cue}>
                {t('With Neighbors')} ({ranges.around.length})
              </option>
              <option value="flagged" disabled={!ranges.flagged.length}>
                {t('All Flagged')} ({ranges.flagged.length})
              </option>
              <option value="srcReview" disabled={!ranges.srcReview.length}>
                {t('All from Source Review')} ({ranges.srcReview.length})
              </option>
            </select>
          </label>
          <label className="field">
            <span>{t('Language')}</span>
            <select value={language} onChange={(e) => setLanguage(e.target.value)} aria-label={t('Language')}>
              <option value="auto">{t('Auto-detect')}</option>
              {main && <option value={main}>{`${whisperLanguageName(main)} (${t('Main')})`}</option>}
              {languageOptions()
                .filter((l) => l.code !== main)
                .map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="field">
            <span>{t('Model')}</span>
            <select value={model} onChange={(e) => setModel(e.target.value)} aria-label={t('Model')}>
              <option value="">{`${t('Current Model')} (${currentLabel})`}</option>
              {whisper
                .filter((m) => m.id !== current)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {`${m.id} · ${'●'.repeat(m.accuracy)}${'○'.repeat(5 - m.accuracy)}${m.downloaded ? ' · ✓' : ` · downloads ${formatBytes(m.size)}`}`}
                  </option>
                ))}
            </select>
          </label>
          {short && language === 'auto' && <p className="note warn">Lines under 1.5 s may be detected as the wrong language.</p>}
          {range !== 'one' && <p className="note">For multiple lines, you'll compare before and after and choose which to apply. Translations of changed lines are cleared.</p>}
        </div>
        <div className="modal-buttons">
          <button className="btn primary" disabled={!ids.length} onClick={go}>
            {t('Re-transcribe')}{range !== 'one' ? ` (${ids.length})` : ''}
          </button>
          <button className="btn" onClick={close}>
            {t('Close')}
          </button>
        </div>
      </div>
    </div>
  );
}

const SUSPECT: Record<string, string> = { stock: 'Common filler', uncertain: 'Low confidence', empty: 'No speech' };

export function RelistenResultsDialog() {
  const open = useStore((s) => s.modal === 'relistenResults');
  const results = useStore((s) => s.relistenResults);
  const cues = useStore((s) => s.project.cues);
  const main = useStore((s) => (s.project.sourceLanguage !== 'auto' ? s.project.sourceLanguage : s.project.detectedLanguage));
  const [picked, setPicked] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!open || !results) return;
    setPicked(new Set(results.filter((r) => r.after && r.after !== r.before && !r.suspect).map((r) => r.id)));
  }, [open, results]);

  if (!open || !results) return null;
  const close = () => set({ modal: null, relistenResults: null });
  const pos = new Map(cues.map((c, i) => [c.id, i]));
  const toggle = (id: string) => {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  };
  return (
    <div className="modal-backdrop">
      <div className="modal wide" role="dialog" aria-modal="true" aria-label={t('Re-transcription Results')}>
        <div className="modal-title">{t('Re-transcription Results')} ({results.length})</div>
        <div className="modal-body">
          <p className="note">Choose lines to apply. Unchanged and suspicious results are unchecked.</p>
          <div className="review-list">
            {results.map((r) => {
              const i = pos.get(r.id);
              const same = r.after === r.before;
              return (
                <label className="review-item check" key={r.id}>
                  <input type="checkbox" checked={picked.has(r.id)} disabled={!r.after || i === undefined} onChange={() => toggle(r.id)} />
                  <span style={{ flex: 1 }}>
                    <span className="head">
                      {i !== undefined && (
                        <button type="button" className="link-btn" onClick={() => selectCue(i)}>
                          #{i + 1}
                        </button>
                      )}
                      {r.language && r.language !== 'auto' && r.language !== main && <span className="kind">{whisperLanguageName(r.language)}</span>}
                      {r.suspect && <span className="kind">{t(SUSPECT[r.suspect] ?? r.suspect)}</span>}
                      {same && <span className="muted">{t('Unchanged')}</span>}
                    </span>
                    <span className="tr-old" style={{ display: 'block' }}>
                      {r.before}
                    </span>
                    <span className="tr-new" style={{ display: 'block' }}>
                      → {r.after || '(no speech recognized)'}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        </div>
        <div className="modal-buttons">
          <button className="btn primary" disabled={!picked.size} onClick={() => applyRelisten([...picked])}>
            {t('Apply Selected')} ({picked.size})
          </button>
          <button className="btn" onClick={close}>
            {t('Discard')}
          </button>
        </div>
      </div>
    </div>
  );
}
