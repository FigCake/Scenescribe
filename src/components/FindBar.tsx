import { t } from '../lib/i18n';
import { useEffect, useRef } from 'react';
import { useStore } from '../state/store';
import * as F from '../state/find';
import type { FindField, Match } from '../lib/find';
import { uiLocale } from '../lib/format';

export function FindBar() {
  const f = useStore((s) => s.find);
  const job = useStore((s) => s.job);
  const { matches, error } = F.useFindMatches();
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!f) return;
    input.current?.focus();
    input.current?.select();
  }, [f?.focus]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!f) return null;
  const pos =
    f.current >= 0 && f.current < matches.length
      ? `${f.current + 1} / ${matches.length.toLocaleString(uiLocale())}`
      : matches.length
        ? `${matches.length.toLocaleString(uiLocale())} found`
        : f.query
          ? 'No results'
          : '';
  const keys = (e: React.KeyboardEvent, enter: () => void) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      F.closeFind();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) F.step(-1);
      else enter();
    }
  };
  const toggle = (k: 'caseSensitive' | 'wholeWord' | 'regex') => F.patchFind({ opts: { ...f.opts, [k]: !f.opts[k] }, current: -1 });

  return (
    <div className="find-bar" role="search" aria-label="Find bar">
      <div className="find-row">
        <button
          className="icon-btn"
          title={f.replace ? 'Hide replace' : 'Replace (Ctrl+H)'}
          aria-label={f.replace ? 'Hide replace' : 'Show replace'}
          onClick={() => F.patchFind({ replace: !f.replace })}
        >
          {f.replace ? '▾' : '▸'}
        </button>
        <input
          ref={input}
          className={error ? 'bad' : ''}
          value={f.query}
          placeholder={t('Find')}
          aria-label={t('Find')}
          onChange={(e) => F.patchFind({ query: e.target.value, current: -1 })}
          onKeyDown={(e) => keys(e, () => F.step(1))}
          spellCheck={false}
        />
        <span className={`find-count ${f.query && !matches.length ? 'none' : ''}`}>{error && f.query ? 'Regex error' : pos}</span>
        <button className="icon-btn" title="Previous (Shift+F3)" aria-label={t('Find Previous')} disabled={!matches.length} onClick={() => F.step(-1)}>
          ↑
        </button>
        <button className="icon-btn" title="Next (F3)" aria-label={t('Find Next')} disabled={!matches.length} onClick={() => F.step(1)}>
          ↓
        </button>
        <select value={f.opts.field} aria-label={t('Search In')} onChange={(e) => F.patchFind({ opts: { ...f.opts, field: e.target.value as FindField }, current: -1 })}>
          <option value="both">{t('Source + Translation')}</option>
          <option value="text">{t('Source')}</option>
          <option value="tr">{t('Translation')}</option>
        </select>
        <button className={`toggle ${f.opts.caseSensitive ? 'on' : ''}`} title={t('Match Case')} aria-pressed={f.opts.caseSensitive} onClick={() => toggle('caseSensitive')}>
          Aa
        </button>
        <button className={`toggle ${f.opts.wholeWord ? 'on' : ''}`} title={t('Whole Word')} aria-pressed={f.opts.wholeWord} onClick={() => toggle('wholeWord')}>
          W
        </button>
        <button className={`toggle ${f.opts.regex ? 'on' : ''}`} title="Regular expression ($1 etc. in replacement)" aria-pressed={f.opts.regex} onClick={() => toggle('regex')}>
          .*
        </button>
        <button className="icon-btn" title="Close (Esc)" aria-label={t('Close')} onClick={F.closeFind}>
          ✕
        </button>
      </div>
      {f.replace && (
        <div className="find-row">
          <span className="find-indent" />
          <input
            value={f.replacement}
            placeholder={f.opts.regex ? `${t('Replace With')} ($1, $2…)` : t('Replace With')}
            aria-label={t('Replace With')}
            onChange={(e) => F.patchFind({ replacement: e.target.value })}
            onKeyDown={(e) => keys(e, F.replaceCurrent)}
            spellCheck={false}
          />
          <button className="btn small" disabled={!matches.length || !!job} onClick={F.replaceCurrent}>
            {t('Replace')}
          </button>
          <button className="btn small" disabled={!matches.length || !!job} onClick={F.replaceEverywhere}>
            {t('Replace All')}
          </button>
        </div>
      )}
      {error && f.query && <div className="find-error">{error}</div>}
    </div>
  );
}

export function Highlighted({ text, marks, current }: { text: string; marks: Match[]; current: Match | null }) {
  if (!marks.length) return <>{text}</>;
  const out: React.ReactNode[] = [];
  let at = 0;
  marks.forEach((m, k) => {
    if (m.start > at) out.push(text.slice(at, m.start));
    out.push(
      <mark key={k} className={current === m ? 'cur' : ''}>
        {text.slice(m.start, m.end)}
      </mark>,
    );
    at = m.end;
  });
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}
