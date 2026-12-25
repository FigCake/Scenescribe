import { t } from '../lib/i18n';
import { ContextMenu } from '../components/ContextMenu';
import { rowMenu as rowMenu_ } from '../state/menus';
import { checksFor, italicKinds, LINE_KINDS, lineKind } from '../lib/lineKinds';
import { SyncNudge } from './SyncNudge';
import { GettingStarted } from './GettingStarted';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import * as A from '../state/actions';
import { set, updateLayout, useStore } from '../state/store';
import { formatShortTime } from '../lib/srt';
import { flagLabel } from '../state/asr';
import { whisperLanguageName } from '../lib/languages';
import * as P from '../state/player';
import { FindBar, Highlighted } from '../components/FindBar';
import { useFindMatches } from '../state/find';
import type { Match } from '../lib/find';
import { rulesFor } from '../lib/readability';
import { uiLocale } from '../lib/format';
import { CellEditor, CueBadges, SpeakerEditor, TimeEditor, WhoCell } from './CueCells';
import { knownWords, missesFor } from '../lib/spelling';
import { FixOffer } from './FixOffer';

export function CueTable() {
  const cues = useStore((s) => s.project.cues);
  const voices = useStore((s) => s.project.voices);
  const characters = useStore((s) => s.project.characters);
  const charMap = useMemo(() => new Map(characters.map((c) => [c.id, c])), [characters]);
  const rowMenu = useStore((s) => s.rowMenu);
  const setRowMenu = (at: { x: number; y: number } | null) => set({ rowMenu: at });
  const closeRowMenu = useCallback(() => set({ rowMenu: null }), []);
  const lineTypes = useStore((s) => s.project.lineTypes);
  const italicSet = useMemo(() => italicKinds(lineTypes), [lineTypes]);
  const showWho = voices.length > 0 || characters.length > 0;
  const editing = useStore((s) => s.editing);
  const selected = useStore((s) => s.selectedCue);
  const videoOpen = useStore((s) => s.settings.layout.videoOpen);
  const trFirst = useStore((s) => s.settings.trFirst);
  const seenGuide = useStore((s) => s.settings.seenGuide);
  const busy = useStore((s) => (s.flow === 'transcribe' ? 'Transcribing…' : s.job?.kind === 'extract' ? 'Extracting audio…' : null));
  const scrollRef = useRef<HTMLDivElement>(null);
  const downSel = useRef(-1);
  const translated = cues.reduce((n, c) => n + (c.tr.trim() ? 1 : 0), 0);
  const find = useStore((s) => s.find);
  const subtitleRules = useStore((s) => s.project.subtitleRules);
  const targetLanguage = useStore((s) => s.project.targetLanguage);
  const translationStyle = useStore((s) => s.project.translationStyle);
  const rules = useMemo(() => rulesFor({ subtitleRules, targetLanguage, translationStyle }), [subtitleRules, targetLanguage, translationStyle]);
  const glossary = useStore((s) => s.project.glossary);
  const spelling = useStore((s) => s.spelling);
  const known = useMemo(() => knownWords(glossary, characters), [glossary, characters]);
  const { matches } = useFindMatches();
  const marks = useMemo(() => {
    const m = new Map<string, Match[]>();
    for (const x of matches) {
      const k = `${x.cue}:${x.field}`;
      const list = m.get(k);
      if (list) list.push(x);
      else m.set(k, [x]);
    }
    return m;
  }, [matches]);
  const currentMatch = find && find.current >= 0 ? (matches[find.current] ?? null) : null;
  const flagged = cues.reduce((n, c) => n + (c.flag && c.flag !== 'repeat' ? 1 : 0), 0);
  const srcLang = useStore((s) => (s.project.sourceLanguage !== 'auto' ? s.project.sourceLanguage : s.project.detectedLanguage));
  const srcHead = srcLang ? `${t('Source')} · ${whisperLanguageName(srcLang)}` : t('Source');
  const trHead = `${t('Translation')} · ${whisperLanguageName(targetLanguage)}`;
  const fields = trFirst ? (['tr', 'text'] as const) : (['text', 'tr'] as const);

  const virtualizer = useVirtualizer({ count: cues.length, getScrollElement: () => scrollRef.current, estimateSize: () => 44, overscan: 12, getItemKey: (i) => cues[i].id });

  useEffect(() => {
    if (selected >= 0 && selected < cues.length) virtualizer.scrollToIndex(selected, { align: 'auto' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  return (
    <section className="table-wrap">
      <div className="table-toolbar">
        <span className="title">{t('Subtitles')}</span>
        <span className="count">
          {cues.length.toLocaleString(uiLocale())} lines{cues.length > 0 && ` · ${translated.toLocaleString(uiLocale())} translated`}
          {flagged > 0 && <span className="flag-count"> · {flagged} flagged</span>}
        </span>
        <span className="spacer" />
        {cues.length > 0 && <SyncNudge />}
        {!videoOpen && (
          <button className="btn small" onClick={() => updateLayout({ videoOpen: true })}>
            {t('Show Video Panel')}
          </button>
        )}
      </div>
      <FixOffer />
      <FindBar />
      {cues.length === 0 && busy ? (
        <div className="empty-state">
          <div className="box">
            <h3>{busy}</h3>
            <p>Subtitles will appear here. Progress is shown in the side panel and status bar.</p>
          </div>
        </div>
      ) : cues.length === 0 && !seenGuide ? (
        <div className="empty-state">
          <GettingStarted />
        </div>
      ) : cues.length === 0 ? (
        <div className="empty-state">
          <div className="box">
            <h3>{t('No Subtitles')}</h3>
            <p>Open a video to transcribe, or import existing source subtitles. You can also drop files onto the window.</p>
            <div className="row">
              <button className="btn primary" onClick={A.openMediaDialog}>
                {t('Open Video or Audio')}
              </button>
              <button className="btn" onClick={A.importSubtitlesDialog}>
                {t('Import Source Subtitles')}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className={`cue-head ${showWho ? 'with-voice' : ''}`}>
            <div>{t('No.')}</div>
            <div>{t('Start')}</div>
            {showWho && <div>{t('Speaker')}</div>}
            {fields.map((f) => (
              <div key={f}>{f === 'text' ? srcHead : trHead}</div>
            ))}
          </div>
          {rowMenu && <ContextMenu at={rowMenu} items={rowMenu_()} label={t('Line')} onClose={closeRowMenu} />}
          <div className="cue-scroll" ref={scrollRef}>
            <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
              {virtualizer.getVirtualItems().map((v) => {
                const c = cues[v.index];
                return (
                  <div
                    key={v.key}
                    data-index={v.index}
                    ref={virtualizer.measureElement}
                    className={`cue-row ${showWho ? 'with-voice' : ''} ${selected === v.index ? 'selected' : ''} ${c.flag && c.flag !== 'repeat' ? 'flagged' : ''} ${c.checked ? 'checked' : ''}`}
                    style={{ transform: `translateY(${v.start}px)` }}
                    onMouseDown={(e) => {
                      downSel.current = selected;
                      if (selected !== v.index) P.selectCue(v.index);
                      if (e.button === 2) downSel.current = -1;
                    }}
                    onContextMenu={(e) => {
                      if ((e.target as HTMLElement).closest('textarea, input')) return;
                      e.preventDefault();
                      if (selected !== v.index) P.selectCue(v.index);
                      setRowMenu({ x: Math.max(4, Math.min(e.clientX, window.innerWidth - 270)), y: Math.max(4, Math.min(e.clientY, window.innerHeight - 440)) });
                    }}
                  >
                    <div className="no" title={flagLabel(c.flag) ?? 'Double-click to play from here'} onDoubleClick={() => P.playCue(v.index)}>
                      <span className="marks">
                        {c.flag && c.flag !== 'repeat' && <span className="flag-dot">!</span>}
                        {c.checked && <span className="check-mark" title="Checked (F9 to check, Shift+F9 to uncheck)">✓</span>}
                        {c.note && (
                          <span className="note-mark" title={`Note: ${c.note}\n(Ctrl+Shift+N to edit, F7 for the next note)`}>
                            ✎
                          </span>
                        )}
                      </span>
                      {String(v.index + 1).padStart(3, '0')}
                    </div>
                    {editing?.index === v.index && editing.field === 'time' ? (
                      <TimeEditor cue={c} />
                    ) : (
                      <div
                        className="time"
                        title={`${formatShortTime(c.start)} → ${formatShortTime(c.end)} · Click a selected line to edit · Double-click to play`}
                        onClick={() => downSel.current === v.index && set({ editing: { index: v.index, field: 'time' } })}
                        onDoubleClick={() => P.playCue(v.index)}
                      >
                        {formatShortTime(c.start)}
                      </div>
                    )}
                    {showWho &&
                      (editing?.index === v.index && editing.field === 'speaker' ? (
                        <SpeakerEditor index={v.index} value={c.speaker} />
                      ) : (
                        <WhoCell cue={c} onClick={() => downSel.current === v.index && set({ editing: { index: v.index, field: 'speaker' } })} />
                      ))}
                    {fields.map((field) => {
                      const kind = lineKind(c, charMap, lineTypes);
                      return editing?.index === v.index && editing.field === field ? (
                        <CellEditor key={field} id={c.id} index={v.index} field={field} value={c[field]} />
                      ) : (
                        <div
                          key={field}
                          dir="auto"
                          className={`${field === 'text' ? 'src' : 'tr'} ${c[field].trim() ? '' : 'empty'} ${italicSet.has(kind) ? 'italic' : ''}`}
                          onClick={() => downSel.current === v.index && set({ editing: { index: v.index, field } })}
                        >
                          {c[field].trim() ? <Highlighted text={c[field]} marks={marks.get(`${v.index}:${field}`) ?? []} current={currentMatch} /> : '—'}
                          {field === 'text' && kind !== 'dialogue' && (
                            <span className={`read-badge kind ${c.kind ? '' : 'auto'}`} title={c.kind ? 'Line type (Edit → Line Type)' : 'Line type from the speaker or ♪ marks (Edit → Line Type)'}>
                              {t(LINE_KINDS.find((k) => k.value === kind)!.label)}
                            </span>
                          )}
                          {field === 'text' && c.srcReview && (
                            <span className="read-badge review" title={`Source review · ${c.srcReview.note}\nSuggested: ${c.srcReview.fix}`}>
                              {t('Check')}
                            </span>
                          )}
                          {field === 'text' && c.lang && (
                            <span className="read-badge lang" title={`Transcribed as ${whisperLanguageName(c.lang)} (differs from the main language)`}>
                              {whisperLanguageName(c.lang)}
                            </span>
                          )}
                          {field === 'tr' && c.tr.trim() && <CueBadges cue={c} rules={rules} lang={targetLanguage} glossary={glossary} only={checksFor(kind, lineTypes)} typos={missesFor(c.tr, spelling, targetLanguage, known)} />}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
