import { t } from '../lib/i18n';
import { useEffect, useMemo } from 'react';
import { set, useStore } from '../state/store';
import { buildExport, checkCues, EXPORT_KINDS, kindInfo, type ExportKind } from '../lib/exportSubs';
import * as X from '../state/exportSubs';
import { uiLocale } from '../lib/format';

const FONTS = ['Malgun Gothic', 'Pretendard', 'NanumGothic', 'Noto Sans KR', 'Arial'];

function nums(list: number[], max = 6): string {
  return list.length <= max ? list.join(', ') : `${list.slice(0, max).join(', ')} and ${list.length - max} more`;
}

export function ExportDialog() {
  const open = useStore((s) => s.modal === 'export');
  const kind = useStore((s) => s.exportKind);
  const o = useStore((s) => s.settings.exportOptions);
  const cues = useStore((s) => s.project.cues);
  const characters = useStore((s) => s.project.characters);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !useStore.getState().dialog) set({ modal: null });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const check = useMemo(() => (open ? checkCues(cues) : null), [open, cues]);
  const lineTypes = useStore((s) => s.project.lineTypes);
  const result = useMemo(() => (open ? buildExport({ cues, characters, lineTypes }, kind, o) : null), [open, cues, characters, lineTypes, kind, o]);
  if (!open || !check || !result) return null;

  const info = kindInfo(kind);
  const usesTr = kind !== 'src' && !(kind === 'ass' && o.assText === 'src');
  const preview = result.text
    .replace(/^\uFEFF/, '')
    .split('\n')
    .slice(0, kind === 'ass' ? 24 : 16)
    .join('\n');
  const warn: string[] = [];
  if (check.badTimes.length) warn.push(`End time not after start: ${nums(check.badTimes)}`);
  if (check.overlaps.length) warn.push(`Overlaps the next line: ${nums(check.overlaps)} (some players show both at once)`);
  if (check.tooShort.length) warn.push(`Shown for under 0.5 s: ${nums(check.tooShort)}`);
  if (usesTr && check.untranslated.length) warn.push(`Missing translation: ${nums(check.untranslated)}`);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && set({ modal: null })}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-label={t('Export Subtitles')}>
        <div className="modal-title">{t('Export Subtitles')}</div>
        <div className="modal-body export">
          <div className="export-kinds" role="radiogroup" aria-label={t('Format')}>
            {EXPORT_KINDS.map((k) => (
              <button
                key={k.value}
                role="radio"
                aria-checked={kind === k.value}
                className={`engine-card ${kind === k.value ? 'on' : ''}`}
                onClick={() => set({ exportKind: k.value as ExportKind })}
              >
                <b>{t(k.label)}</b>
              </button>
            ))}
          </div>
          <p className="note">{info.note}</p>

          {usesTr && (
            <label className="field">
              <span>{t('Untranslated Lines')}</span>
              <select value={o.missing} onChange={(e) => X.setExportOptions({ missing: e.target.value as 'source' | 'skip' })}>
                <option value="source">{t('Fill with Source')}</option>
                <option value="skip">{t('Skip')}</option>
              </select>
            </label>
          )}
          {kind === 'dual' && (
            <label className="field">
              <span>{t('Top Line')}</span>
              <select value={o.dualTop} onChange={(e) => X.setExportOptions({ dualTop: e.target.value as 'tr' | 'src' })}>
                <option value="tr">{t('Translation')}</option>
                <option value="src">{t('Source')}</option>
              </select>
            </label>
          )}
          {kind === 'ass' && (
            <>
              <label className="field">
                <span>{t('Text')}</span>
                <select value={o.assText} onChange={(e) => X.setExportOptions({ assText: e.target.value as 'tr' | 'src' })}>
                  <option value="tr">{t('Translation')}</option>
                  <option value="src">{t('Source')}</option>
                </select>
              </label>
              <label className="field">
                <span>{t('Font')}</span>
                <input list="export-fonts" value={o.assFont} onChange={(e) => X.setExportOptions({ assFont: e.target.value })} />
                <datalist id="export-fonts">
                  {FONTS.map((f) => (
                    <option key={f} value={f} />
                  ))}
                </datalist>
              </label>
              <p className="note">
                The font must be installed on the playback device, or the player substitutes another. The app preview uses Pretendard.
              </p>
            </>
          )}
          <div className="row wrap">
            <label className="check">
              <input type="checkbox" checked={o.bom} onChange={(e) => X.setExportOptions({ bom: e.target.checked })} />
              {t('UTF-8 BOM')}
            </label>
            <label className="check">
              <input type="checkbox" checked={o.crlf} onChange={(e) => X.setExportOptions({ crlf: e.target.checked })} />
              {t('Windows Line Endings (CRLF)')}
            </label>
            {kind !== 'src' && kind !== 'ass' && (
              <label className="check" title="For deaf and hard-of-hearing viewers: when the speaker changes, the line starts with (Name). Only lines with a speaker set (dialogue characters).">
                <input type="checkbox" checked={o.speakerNames} onChange={(e) => X.setExportOptions({ speakerNames: e.target.checked })} />
                {t('Speaker Names (SDH)')}
              </label>
            )}
            <button className="link-btn" title="Which line types are written in italics (Inner Thought and Monologue by default)" onClick={() => set({ modal: 'lineTypes' })}>
              {t('Line Type Settings…')}
            </button>
          </div>

          {warn.length > 0 && (
            <div className="export-warn">
              <b>{t('Check Before Saving')}</b> <span className="muted">(you can still save; numbers are table line numbers)</span>
              <ul>
                {warn.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="section">
            <b>{t('Preview')}</b>{' '}
            <span className="muted">
              {result.lines.toLocaleString(uiLocale())} lines{result.filled ? ` · ${result.filled} filled with source` : ''}
              {result.skipped ? ` · ${result.skipped} skipped` : ''}
            </span>
            <pre className="export-preview mono">{preview}</pre>
          </div>
        </div>
        <div className="modal-buttons">
          <button
            className="btn primary"
            disabled={result.lines === 0}
            onClick={async () => {
              if (await X.saveExport(kind)) set({ modal: null });
            }}
          >
            {t('Save…')}
          </button>
          <button className="btn" onClick={() => set({ modal: null })}>
            {t('Close')}
          </button>
        </div>
      </div>
    </div>
  );
}
