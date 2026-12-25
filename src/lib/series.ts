import { defaultRules, isTranslationStyle, sanitizeRules, type SubtitleRules, type TranslationStyle } from './readability';
import { mergeGlossary, mergeText } from './workInfo';
import { newId, parseProject, PROJECT_FORMAT, PROJECT_VERSION, type Character, type GlossaryEntry, type Project, type Prompts } from './project';

export const SERIES_EXT = 'scenescribe-series';
export const SERIES_EXTS = [SERIES_EXT];
export const SERIES_FORMAT = 'scenescribe-series';

export function isSeriesFormat(v: unknown): boolean {
  return v === SERIES_FORMAT;
}

export interface SeriesSettings {
  prompts: Prompts;
  characters: Character[];
  glossary: GlossaryEntry[];
  recognitionHints: string;
  subtitleRules: SubtitleRules | null;
  targetLanguage: string;
  translationStyle?: TranslationStyle;
}

export type SeriesPart = 'general' | 'prompts' | 'characters' | 'glossary' | 'hints' | 'rules';

export const SERIES_PARTS: { value: SeriesPart; label: string }[] = [
  { value: 'prompts', label: 'Prompts 2–4' },
  { value: 'general', label: 'Guidelines' },
  { value: 'characters', label: 'Characters' },
  { value: 'glossary', label: 'Glossary' },
  { value: 'hints', label: 'Recognition Hints' },
  { value: 'rules', label: 'Style & Line Length' },
];

export function seriesFrom(p: Project): SeriesSettings {
  return {
    prompts: p.prompts,
    characters: p.characters,
    glossary: p.glossary,
    recognitionHints: p.recognitionHints,
    subtitleRules: p.subtitleRules,
    targetLanguage: p.targetLanguage,
    translationStyle: p.translationStyle,
  };
}

export function serializeSeries(p: Project, title: string): string {
  return JSON.stringify({ format: SERIES_FORMAT, version: 1, title, savedAt: new Date().toISOString(), ...seriesFrom(p) }, null, 2);
}

export function parseSeries(text: string, fallbackGeneral: string): SeriesSettings & { title: string } {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("Couldn't read project settings. Check that this is a Scenescribe series or project file.");
  }
  if (raw && isSeriesFormat(raw.format)) {
    const p = parseProject(JSON.stringify({ ...raw, format: PROJECT_FORMAT, version: PROJECT_VERSION, cues: [], voices: [] }), fallbackGeneral);
    return { ...seriesFrom(p), title: typeof raw.title === 'string' ? raw.title : '' };
  }
  const p = parseProject(text, fallbackGeneral);
  return { ...seriesFrom(p), title: '' };
}

function mergeHints(a: string, b: string): string {
  const items = (s: string) =>
    s
      .split(/[,\n;]/)
      .map((x) => x.trim())
      .filter(Boolean);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of [...items(a), ...items(b)]) {
    const k = x.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(x);
  }
  return out.join(', ');
}

export interface SeriesApplyResult {
  project: Project;
  characters: number;
  terms: number;
}

export function applySeries(p: Project, s: SeriesSettings, parts: SeriesPart[]): SeriesApplyResult {
  const want = new Set(parts);
  const prompts: Prompts = { ...p.prompts };
  if (want.has('general') && s.prompts.general.trim()) prompts.general = s.prompts.general;
  if (want.has('prompts')) {
    prompts.work = mergeText(prompts.work, s.prompts.work);
    prompts.characters = mergeText(prompts.characters, s.prompts.characters);
    prompts.notes = mergeText(prompts.notes, s.prompts.notes);
  }
  let characters = p.characters;
  let addedCharacters = 0;
  if (want.has('characters')) {
    const have = new Set(p.characters.map((c) => c.name.trim().toLowerCase()));
    const extra = s.characters.filter((c) => c.name.trim() && !have.has(c.name.trim().toLowerCase())).map((c) => ({ ...c, id: newId() }));
    characters = [...p.characters, ...extra];
    addedCharacters = extra.length;
  }
  let glossary = p.glossary;
  let terms = 0;
  if (want.has('glossary')) {
    const g = mergeGlossary(p.glossary, s.glossary);
    glossary = g.list;
    terms = g.added;
  }
  const recognitionHints = want.has('hints') ? mergeHints(p.recognitionHints, s.recognitionHints) : p.recognitionHints;
  const subtitleRules = want.has('rules') ? (s.subtitleRules ? sanitizeRules(s.subtitleRules, defaultRules(p.targetLanguage)) : null) : p.subtitleRules;
  const translationStyle = want.has('rules') && isTranslationStyle(s.translationStyle) ? s.translationStyle : p.translationStyle;
  return { project: { ...p, prompts, characters, glossary, recognitionHints, subtitleRules, translationStyle }, characters: addedCharacters, terms };
}
