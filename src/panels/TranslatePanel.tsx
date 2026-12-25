import { t } from '../lib/i18n';
import * as Tr from '../state/translate';
import { useMemo, useState } from 'react';
import { JobProgress } from '../components/JobProgress';
import { BATCH_SIZES, currentModel, engineLabel, providerInfo, recommendBatchSize } from '../lib/engines';
import { whisperLanguageName } from '../lib/languages';
import { set, updateSettings, useStore } from '../state/store';
import { Help } from '../components/common';
import { fillFromMemory } from '../state/memory';
import { editProject } from '../state/edit';
import { defaultRules, rulesFor, sanitizeRules, TRANSLATION_STYLES, type SubtitleRules } from '../lib/readability';
import { uiLocale } from '../lib/format';

const TARGET_LANGUAGES = ['ko', 'en', 'ja', 'zh', 'es', 'fr', 'de', 'it', 'pt', 'vi', 'th', 'id'];

export function TranslatePanel() {
  const engine = useStore((s) => s.settings.engine);
  const cues = useStore((s) => s.project.cues);
  const glossary = useStore((s) => s.project.glossary);
  const job = useStore((s) => s.job);
  const selected = useStore((s) => s.selectedCue);
  const [scope, setScope] = useState<Tr.Scope>('empty');
  const batchSetting = useStore((s) => s.settings.batchSize);
  const targetLanguage = useStore((s) => s.project.targetLanguage);
  const style = useStore((s) => s.project.translationStyle);
  const recommended = recommendBatchSize(currentModel(engine));
  const batchSize = batchSetting ?? recommended;
  const p = providerInfo(engine.provider);
  const model = currentModel(engine);
  const translated = cues.filter((c) => c.tr.trim()).length;
  const count = Tr.targetIndexes(cues, scope, selected).length;
  const running = job?.kind === 'translate' && job.label === 'Translation';
  return (
    <>
      <div className="section">
        <div className="section-head">
          <span className="label">{t('Translation Engine')}</span>
          <button className="btn small" onClick={() => set({ modal: 'engine' })}>
            {t('Settings')}
          </button>
          <Help title="Translation Engine">{`Translate with Claude, OpenAI (GPT), Gemini, or any OpenAI-compatible endpoint (Ollama, LM Studio, etc.).
API keys are stored only in this computer's secure storage. Before first use, you'll see what is sent and the provider's training and retention policy.`}</Help>
        </div>
        {p ? (
          <p className="note">
            <b>{engineLabel(engine)}</b> · {p.company}
            {!model && ' · Choose a model'}
          </p>
        ) : (
          <p className="note">No engine selected. Open Settings to choose an engine and enter an API key.</p>
        )}
      </div>
      <div className="section">
        <div className="section-head">
          <span className="label">{t('Translation')}</span>
          <Help title="Translation">{`Sends the four prompt fields, glossary, and characters. Lines are sent in batches with surrounding context to keep tone consistent.
Missing lines are requested once more; if still missing, they stay empty.
Run again to fill only empty lines. Undo the whole run with Ctrl+Z.`}</Help>
        </div>
        <label className="field">
          <span>{t('Target Language')}</span>
          <select value={targetLanguage} disabled={!!job} onChange={(e) => Tr.setTranslationTarget({ targetLanguage: e.target.value })} aria-label={t('Target Language')}>
            {(TARGET_LANGUAGES.includes(targetLanguage) ? TARGET_LANGUAGES : [targetLanguage, ...TARGET_LANGUAGES]).map((code) => (
              <option key={code} value={code}>
                {whisperLanguageName(code)}
              </option>
            ))}
          </select>
        </label>
        <div className="field">
          <span>{t('Style')}</span>
          <div className="style-choices" role="radiogroup" aria-label={t('Style')}>
            {TRANSLATION_STYLES.map((s) => {
              const r = defaultRules(targetLanguage, s.value);
              return (
                <label className={`style-choice ${style === s.value ? 'on' : ''}`} key={s.value}>
                  <input type="radio" name="translation-style" checked={style === s.value} disabled={!!job} onChange={() => Tr.setTranslationTarget({ translationStyle: s.value })} />
                  <span className="name">{t(s.label)}</span>
                  <span className="len">{r.perLine}/line</span>
                  <span className="desc">{s.note}</span>
                </label>
              );
            })}
          </div>
        </div>
        <label className="field">
          <span>{t('Range')}</span>
          <select value={scope} disabled={!!job} onChange={(e) => setScope(e.target.value as Tr.Scope)}>
            <option value="empty">{t('Untranslated Only')}</option>
            <option value="fromSelected">{`${t('From Selected')} (#${selected + 1})`}</option>
            <option value="all">{t('All')}</option>
          </select>
        </label>
        <label className="field">
          <span>{t('Batch Size')}</span>
          <select
            value={batchSetting ?? 0}
            disabled={!!job}
            onChange={(e) => updateSettings((s) => ({ ...s, batchSize: Number(e.target.value) || null }))}
            aria-label={t('Batch Size')}
          >
            <option value={0}>{`${t('Auto')} (${recommended})`}</option>
            {BATCH_SIZES.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <p className="note">Each line is sent with a length limit based on its on-screen time (see Line Length).</p>
      </div>
      <MemorySection />
      <LengthSection />
      <div className="side-foot">
        <p className="note">
          {cues.length.toLocaleString(uiLocale())} lines · {translated.toLocaleString(uiLocale())} translated · {count.toLocaleString(uiLocale())} to send · {glossary.length} terms
        </p>
        {running ? (
          <JobProgress />
        ) : (
          <div className="row">
            <button className="btn primary wide" disabled={!!job || count === 0} onClick={() => void Tr.startTranslate({ scope, batchSize })}>
              {t('Translate')}
            </button>
            <button className="btn" onClick={() => set({ modal: 'glossary' })}>
              {t('Glossary')}
            </button>
          </div>
        )}
      </div>
    </>
  );
}

function LengthSection() {
  const project = useStore((s) => s.project);
  const job = useStore((s) => s.job);
  const rules = rulesFor(project);
  const custom = !!project.subtitleRules;
  const over = useMemo(() => Tr.longIndexes(project), [project]);
  const untidy = useMemo(() => Tr.untidyCount(project), [project]);
  const autoBreak = useStore((s) => s.settings.autoLineBreak);
  const running = job?.label === 'Shorten';
  const setRule = (patch: Partial<SubtitleRules>) =>
    editProject('Line length', (p) => ({ ...p, subtitleRules: sanitizeRules({ ...rulesFor(p), ...patch }, defaultRules(p.targetLanguage, p.translationStyle)) }), 'subtitleRules');
  const num = (key: keyof SubtitleRules, label: string, step: number) => (
    <label className="field">
      <span>{t(label)}</span>
      <input type="number" min={1} step={step} value={rules[key]} disabled={!!job} onChange={(e) => e.target.value && setRule({ [key]: Number(e.target.value) })} />
    </label>
  );
  return (
    <div className="section">
      <div className="section-head">
        <span className="label">{t('Line Length')}</span>
        {custom && (
          <button className="btn small" disabled={!!job} onClick={() => editProject('Line length', (p) => ({ ...p, subtitleRules: null }))}>
            {t('Default')}
          </button>
        )}
        <Help title="Line Length">{`Subtitles must be readable while on screen. Defaults depend on the target language and style.
· Korean, Readable: 16 characters per line, 2 lines, 12 CPS (9 for children's content)
· Balanced: 24 per line · Faithful: 32 per line (2 lines each)
For Korean, Hangul and Hanja count as 1; Latin letters, digits, spaces, and punctuation count as 0.5. Lines over the limit are marked Fast or Long.`}</Help>
      </div>
      {num('perLine', 'Characters per Line', 1)}
      {num('maxLines', 'Max Lines', 1)}
      {num('cps', 'Characters per Second', 0.5)}
      <label className="check">
        <input type="checkbox" checked={autoBreak} onChange={(e) => updateSettings((s) => ({ ...s, autoLineBreak: e.target.checked }))} />
        {t('Auto Line Breaks')}
      </label>
      <p className="note">{over.length ? `${over.length.toLocaleString(uiLocale())} lines over the limit` : 'All lines are within the limit.'}</p>
      {running ? (
        <JobProgress />
      ) : (
        <div className="row">
          <button className="btn" disabled={!!job || over.length === 0} onClick={() => void Tr.condenseLong()}>
            {t('Shorten with AI')}{over.length ? ` (${over.length})` : ''}
          </button>
          <button className="btn" disabled={!!job || untidy === 0} onClick={Tr.tidyAll}>
            {t('Fix Line Breaks')}{untidy ? ` (${untidy})` : ''}
          </button>
        </div>
      )}
    </div>
  );
}

function MemorySection() {
  const job = useStore((s) => s.job);
  const series = useStore((s) => s.series);
  const empty = useStore((s) => s.project.cues.some((c) => c.text.trim() && !c.tr.trim()));
  return (
    <div className="section">
      <div className="section-head">
        <span className="label">{t('Translation Memory')}</span>
        <Help title="Translation Memory">{`Fills untranslated lines that repeat a line already translated in this project or, in a series, in other episodes. Free: nothing is sent to the AI.
Case, spaces, quotes, dashes and a final period are ignored; question and exclamation marks are not. If a line was translated in different ways, the most frequent is used (ties are skipped).
Filled lines are marked Memory. Check them in context, since speaker and tone can differ.`}</Help>
      </div>
      <p className="note">{series ? `Uses this project and the other ${series.episodes.length - 1 > 0 ? series.episodes.length - 1 : 0} episodes of "${series.title}".` : 'Uses this project. In a series, other episodes are used too.'}</p>
      <div className="row">
        <button className="btn" disabled={!!job || !empty} onClick={() => void fillFromMemory()}>
          {t('Fill from Memory')}
        </button>
      </div>
    </div>
  );
}
