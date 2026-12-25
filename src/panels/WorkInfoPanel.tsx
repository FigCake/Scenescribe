import { t } from '../lib/i18n';
import * as Ch from '../state/characters';
import { JobProgress } from '../components/JobProgress';
import { CHARACTER_KINDS, EFFECTS, type CharacterKind, type EffectId } from '../lib/project';
import * as A from '../state/actions';
import { set, useStore } from '../state/store';
import { type Prompts } from '../lib/project';
import { PROMPT_PLACEHOLDERS } from '../lib/prompts';
import { Help } from '../components/common';
import { editProject } from '../state/edit';

import { importSeriesDialog } from '../state/series';

const PROMPT_FIELDS: { key: keyof Prompts; no: number; label: string; rows: number; help: string }[] = [
  {
    key: 'general',
    no: 1,
    label: 'Guidelines',
    rows: 9,
    help: `Translation rules sent to the AI for every project.
Language-specific rules (register, line length) and the translation style are added automatically.
Save as Default to use these for new projects.`,
  },
  {
    key: 'work',
    no: 2,
    label: 'Overview',
    rows: 4,
    help: 'Year, genre, setting (time and place), tone, and social context. Guides word choice and register.',
  },
  {
    key: 'characters',
    no: 3,
    label: 'Characters & Relationships',
    rows: 6,
    help: `Who speaks to whom formally or casually, forms of address, and speech habits.
Arrows are easy to read, e.g. "Mother → Son: casual".`,
  },
  {
    key: 'notes',
    no: 4,
    label: 'Notes',
    rows: 4,
    help: 'Name spellings, profanity level, expressions to avoid.',
  },
];

export function WorkInfoPanel() {
  const prompts = useStore((s) => s.project.prompts);
  const setPrompt = (key: keyof Prompts, value: string) => editProject('Edit prompt', (p) => ({ ...p, prompts: { ...p.prompts, [key]: value } }), `prompt:${key}`);
  return (
    <>
      {PROMPT_FIELDS.map((f) => (
        <div className="section" key={f.key}>
          <div className="section-head">
            <span className="label">
              <span className="no">{f.no}</span>
              {t(f.label)}
            </span>
            {f.key === 'general' && (
              <>
                <button className="btn small" onClick={A.saveGeneralAsGlobal} title="Use these guidelines for new projects">
                  {t('Save as Default')}
                </button>
                <button className="btn small" onClick={A.resetGeneral}>
                  {t('Reset')}
                </button>
              </>
            )}
            <Help title={f.label}>{f.help}</Help>
          </div>
          <textarea
            rows={f.rows}
            value={prompts[f.key]}
            placeholder={f.key === 'general' ? '' : PROMPT_PLACEHOLDERS[f.key]}
            onChange={(e) => setPrompt(f.key, e.target.value)}
            spellCheck={false}
          />
        </div>
      ))}
      <CharactersSection />
      <div className="section">
        <div className="row">
          <button className="btn primary" onClick={A.showPromptPreview}>
            {t('Preview Prompt')}
          </button>
          <button className="btn" onClick={() => set({ modal: 'workinfo' })}>
            {t('Find Reference Info')}
          </button>
          <button className="btn" title="Import prompts, characters, and glossary from another episode" onClick={() => void importSeriesDialog()}>
            {t('Import from Episode')}
          </button>
          <Help title="Find Reference Info">{`Enter a title (and year or country). The AI searches the web and drafts fields 2–4, characters, and a glossary.
Only the title and details you enter are sent. Review the draft and insert what you need.`}</Help>
        </div>
      </div>
    </>
  );
}

function CharactersSection() {
  const characters = useStore((s) => s.project.characters);
  const cues = useStore((s) => s.project.cues);
  const job = useStore((s) => s.job);
  const counts = new Map<string, number>();
  for (const c of cues) if (c.speaker) counts.set(c.speaker, (counts.get(c.speaker) ?? 0) + 1);
  return (
    <div className="section">
      <div className="section-head">
        <span className="label">{t('Characters')}</span>
        <button className="btn small" onClick={() => Ch.addCharacter()}>
          + {t('Character')}
        </button>
        <Help title="Characters">{`Speakers for subtitle lines. Select a line and press 1–9 to assign (0 clears).
Color, bold, italic, and position apply to .ass exports and the video preview. Use On-screen Text for signs and letters, Song for lyrics.
Field 3 (Characters & Relationships) is for the AI; this list fills the Speaker column.`}</Help>
      </div>
      {characters.length > 0 && cues.length > 0 && (
        <div className="row wrap" style={{ marginBottom: 6 }}>
          <button className="btn small" disabled={!!job} title="The engine suggests speakers from dialogue, relationships, and voices. Confirm with a number key or the Speaker cell." onClick={() => void Ch.aiSpeakers('suggest')}>
            {t('Suggest Speakers')}
          </button>
          <button className="btn small" disabled={!!job} title="The engine assigns and confirms speakers (can be undone)" onClick={() => void Ch.aiSpeakers('auto')}>
            {t('Auto-assign Speakers')}
          </button>
        </div>
      )}
      {job?.label === 'AI Speakers' && <JobProgress />}
      {characters.length === 0 ? (
        <p className="note">No characters yet. You can also create them from voice detection results.</p>
      ) : (
        <div className="char-list">
          {characters.map((c, i) => (
            <div key={c.id} className="char-row">
              <span className="char-no mono">{i < 9 ? i + 1 : ''}</span>
              <input
                type="color"
                value={c.color}
                aria-label={`${Ch.characterName(c)} ${t('Color')}`}
                onChange={(e) => Ch.updateCharacter(c.id, { color: e.target.value.toUpperCase() })}
              />
              <input className="char-name" value={c.name} placeholder={t('Name')} aria-label={t('Name')} onChange={(e) => Ch.updateCharacter(c.id, { name: e.target.value })} />
              <select value={c.kind} aria-label={t('Type')} onChange={(e) => Ch.updateCharacter(c.id, { kind: e.target.value as CharacterKind })}>
                {CHARACTER_KINDS.map((k) => (
                  <option key={k.value} value={k.value}>
                    {t(k.label)}
                  </option>
                ))}
              </select>
              <select className="char-effect" value={c.effect} aria-label={t('Default Effect')} title="Default effect for this character's lines" onChange={(e) => Ch.updateCharacter(c.id, { effect: e.target.value as EffectId })}>
                {EFFECTS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {`${t('Effect')}: ${t(f.label)}`}
                  </option>
                ))}
              </select>
              <span className="char-tools">
                <button className={`icon-btn ${c.bold ? 'on' : ''}`} title={t('Bold')} aria-pressed={c.bold} onClick={() => Ch.updateCharacter(c.id, { bold: !c.bold })}>
                  <b>B</b>
                </button>
                <button className={`icon-btn ${c.italic ? 'on' : ''}`} title={t('Italic')} aria-pressed={c.italic} onClick={() => Ch.updateCharacter(c.id, { italic: !c.italic })}>
                  <i>I</i>
                </button>
                <button
                  className={`icon-btn ${c.position === 'top' ? 'on' : ''}`}
                  title={c.position === 'top' ? 'Top of screen (click for bottom)' : 'Bottom of screen (click for top)'}
                  onClick={() => Ch.updateCharacter(c.id, { position: c.position === 'top' ? 'bottom' : 'top' })}
                >
                  {c.position === 'top' ? '↑' : '↓'}
                </button>
                <button className="icon-btn" title={t('Move Up')} disabled={i === 0} onClick={() => Ch.moveCharacter(c.id, -1)}>
                  ▴
                </button>
                <button className="icon-btn" title={t('Move Down')} disabled={i === characters.length - 1} onClick={() => Ch.moveCharacter(c.id, 1)}>
                  ▾
                </button>
                <button className="icon-btn" title={`Delete (${counts.get(c.id) ?? 0} lines lose their speaker)`} onClick={() => Ch.removeCharacter(c.id)}>
                  ✕
                </button>
              </span>
              <span className="char-count mono muted">{counts.get(c.id) ?? 0}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
