import { t } from '../lib/i18n';
import { useEffect, useRef, useState } from 'react';
import { get, set, useStore } from '../state/store';
import { REVIEW_KINDS } from '../lib/aiReview';
import * as E from '../state/edit';
import * as Ch from '../state/characters';
import { characterName } from '../state/characters';
import { type Cue } from '../lib/project';
import { parseTime } from '../lib/timecode';
import { readability, readabilityNote, type SubtitleRules } from '../lib/readability';
import { cueIssues, issuesNote } from '../lib/checks';
import type { GlossaryEntry } from '../lib/project';
import { voiceColor, voiceName } from '../state/voices';
import { spellingNote, type SpellMiss } from '../lib/spelling';
import { noteFix } from '../state/repeatFix';
import { holdPending } from '../state/pendingEdit';

function useCommitOnLeave(commit: () => void) {
  const latest = useRef(commit);
  latest.current = commit;
  useEffect(() => {
    const run = () => latest.current();
    const release = holdPending(run);
    return () => {
      release();
      run();
    };
  }, []);
}

export function CueBadges({ cue, rules, lang, glossary, only, typos }: { cue: Cue; rules: SubtitleRules; lang: string; glossary: GlossaryEntry[]; only: { leftover: boolean; glossary: boolean }; typos: SpellMiss[] }) {
  const r = readability(cue.tr, cue.end - cue.start, rules, lang);
  const iss = cueIssues(cue, glossary, lang, only);
  return (
    <>
      {cue.review && (
        <span className="read-badge review" title={`AI review · ${REVIEW_KINDS[cue.review.kind]}: ${cue.review.note}${cue.review.fix ? `\nSuggested: ${cue.review.fix}` : ''}`}>
          {t('Review')}
        </span>
      )}
      {cue.memory && (
        <span className="read-badge memory" title="Filled from translation memory (an earlier translation of the same line). Edit it to clear this mark.">
          {t('Memory')}
        </span>
      )}
      {(r.fast || r.long) && (
        <span className="read-badge" title={readabilityNote(r, rules)}>
          {t(r.fast ? 'Fast' : 'Long')}
        </span>
      )}
      {iss.glossary.length > 0 && (
        <span className="read-badge check" title={issuesNote({ glossary: iss.glossary, leftover: [] })}>
          {t('Term')}
        </span>
      )}
      {iss.leftover.length > 0 && (
        <span className="read-badge check" title={issuesNote({ glossary: [], leftover: iss.leftover })}>
          {t('Source Left')}
        </span>
      )}
      {typos.length > 0 && (
        <span className="read-badge check" title={spellingNote(typos)}>
          {t('Typo')}
        </span>
      )}
    </>
  );
}

export function CellEditor({ id, index, field, value }: { id: string; index: number; field: 'text' | 'tr'; value: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(value);
  const done = useRef(false);
  const first = useRef(value);
  const base = useRef(value);
  const targetLanguage = useStore((s) => s.project.targetLanguage);
  const srcLang = useStore((s) => (s.project.sourceLanguage !== 'auto' ? s.project.sourceLanguage : s.project.detectedLanguage));

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    }
  }, [text]);

  useEffect(() => {
    if (value === base.current) return;
    if (text === base.current) setText(value);
    base.current = value;
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps

  const commit = () => {
    if (done.current || text === base.current) return;
    const at = get().project.cues.findIndex((c) => c.id === id);
    if (at < 0) return;
    base.current = text;
    E.setText(at, field, text);
  };
  useCommitOnLeave(commit);

  const finish = (save: boolean, next?: { field: 'text' | 'tr' | null }) => {
    if (done.current) return;
    if (save) commit();
    done.current = true;
    if (save && text !== first.current) noteFix(field, first.current, text);
    set({ editing: next?.field ? { index, field: next.field } : null });
  };

  return (
    <div className={field === 'text' ? 'src editing' : 'tr editing'}>
      <textarea
        ref={ref}
        value={text}
        rows={1}
        spellCheck
        dir="auto"
        lang={(field === 'text' ? srcLang : targetLanguage) || undefined}
        aria-label={t(field === 'text' ? 'Source' : 'Translation')}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          const mod = e.ctrlKey || e.metaKey;
          if (e.key === 'Enter' && !e.shiftKey && !mod) {
            e.preventDefault();
            finish(true);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            finish(false);
          } else if (e.key === 'Tab') {
            e.preventDefault();
            finish(true, { field: field === 'text' ? 'tr' : 'text' });
          } else if (mod && e.code === 'KeyK' && field === 'text') {
            e.preventDefault();
            const at = e.currentTarget.selectionStart;
            finish(true);
            E.split(at);
          }
        }}
      />
    </div>
  );
}

export function TimeEditor({ cue }: { cue: Cue }) {
  const [start, setStart] = useState(formatEditTime(cue.start));
  const [end, setEnd] = useState(formatEditTime(cue.end));
  const startRef = useRef<HTMLInputElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    startRef.current?.focus();
    startRef.current?.select();
  }, []);
  const s = parseTime(start);
  const e2 = parseTime(end);
  const done = useRef(false);
  const base = useRef({ start, end });
  const commit = () => {
    if (done.current || s === null || e2 === null || (start === base.current.start && end === base.current.end)) return;
    const at = get().project.cues.findIndex((c) => c.id === cue.id);
    if (at < 0) return;
    base.current = { start, end };
    E.setTimes(at, s, e2);
  };
  useCommitOnLeave(commit);
  const close = (save: boolean) => {
    if (save) commit();
    done.current = true;
    set({ editing: null });
  };
  return (
    <div
      className="time editing"
      ref={wrap}
      onBlur={(e) => {
        if (!wrap.current?.contains(e.relatedTarget as Node)) close(true);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          close(true);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          close(false);
        }
      }}
    >
      <input ref={startRef} className={s === null ? 'bad' : ''} value={start} aria-label={t('Start')} onChange={(e) => setStart(e.target.value)} />
      <input className={e2 === null ? 'bad' : ''} value={end} aria-label={t('End')} onChange={(e) => setEnd(e.target.value)} />
    </div>
  );
}

function formatEditTime(ms: number): string {
  const v = Math.max(0, Math.round(ms));
  const h = Math.floor(v / 3600000);
  const m = Math.floor((v % 3600000) / 60000);
  const sec = Math.floor((v % 60000) / 1000);
  const r = v % 1000;
  const p = (n: number, w: number) => String(n).padStart(w, '0');
  return `${h ? `${h}:` : ''}${p(m, 2)}:${p(sec, 2)}.${p(r, 3)}`;
}

export function WhoCell({ cue, onClick }: { cue: Cue; onClick: () => void }) {
  const voices = useStore((s) => s.project.voices);
  const characters = useStore((s) => s.project.characters);
  const ch = characters.find((x) => x.id === cue.speaker);
  if (ch) {
    const suggested = cue.speakerState === 'suggested';
    return (
      <div className={`voice ${suggested ? 'unsure' : ''}`} title={`${characterName(ch)}${suggested ? ' (suggested · confirm with a number key or this cell)' : ''}`} onClick={onClick}>
        <span className="voice-chip" style={{ ['--vc' as string]: ch.color }}>
          {characters.indexOf(ch) + 1}
        </span>
        <span className="voice-cell-name">{characterName(ch)}</span>
      </div>
    );
  }
  const v = voices.find((x) => x.id === cue.voice);
  if (!v) {
    return (
      <div className="voice muted" onClick={onClick}>
        —
      </div>
    );
  }
  const flag = cue.voiceFlag;
  const title = `${voiceName(v)}${flag === 'unsure' ? ' (uncertain)' : flag === 'mixed' ? ' (multiple voices)' : ''} · no speaker yet`;
  return (
    <div className={`voice voice-only ${flag ?? ''}`} title={title} onClick={onClick}>
      <span className="voice-chip" style={{ ['--vc' as string]: voiceColor({ voices }, v.id) ?? undefined }}>
        {v.label}
        {flag === 'mixed' && '+'}
      </span>
      <span className="voice-cell-name">{v.name.trim() || ''}</span>
    </div>
  );
}

export function SpeakerEditor({ index, value }: { index: number; value?: string }) {
  const characters = useStore((s) => s.project.characters);
  const ref = useRef<HTMLSelectElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div className="voice editing">
      <select
        ref={ref}
        value={value ?? ''}
        aria-label={t('Speaker')}
        onChange={(e) => {
          Ch.setSpeaker(index, e.target.value || null);
          set({ editing: null });
        }}
        onBlur={() => set({ editing: null })}
        onKeyDown={(e) => e.key === 'Escape' && set({ editing: null })}
      >
        <option value="">{t('No Speaker')}</option>
        {characters.map((c, i) => (
          <option key={c.id} value={c.id}>
            {`${i < 9 ? `${i + 1}. ` : ''}${characterName(c)}`}
          </option>
        ))}
      </select>
    </div>
  );
}
