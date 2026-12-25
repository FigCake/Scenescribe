import type { Character, Cue } from './project';
import type { LineTypeSettings } from './lineKinds';
import { contextParts, englishLanguageName, type PromptSource } from './prompts';
import { who } from './batch';
import { lengthUnit } from './readability';

export type ReviewKind = 'register' | 'name' | 'meaning' | 'omission' | 'awkward' | 'spelling' | 'untranslated';

export const REVIEW_KINDS: Record<ReviewKind, string> = {
  register: 'Register',
  name: 'Names',
  meaning: 'Meaning',
  omission: 'Omission',
  awkward: 'Awkward',
  spelling: 'Spelling',
  untranslated: 'Untranslated',
};

export interface CueReview {
  kind: ReviewKind;
  note: string;
  fix: string;
}

export const REVIEW_BATCH = 120;

function registerWords(lang: string): string {
  return lang === 'ko' ? '반말/존댓말 and 호칭' : lang === 'ja' ? '敬語/タメ口 and forms of address' : 'formality and forms of address';
}

export function buildReviewSystem(src: PromptSource, sourceLang: string | null): string {
  const lang = src.targetLanguage || 'ko';
  const L = englishLanguageName(lang);
  const from = sourceLang ? ` from ${englishLanguageName(sourceLang)}` : '';
  return [
    `You are a senior subtitle editor. You review a finished ${L} subtitle translation${from} and report only real problems. The translation guidelines below are what the translator followed.`,
    ...contextParts(src),
    `## What to check
- register: ${registerWords(lang)} between the same two characters changes without a story reason, or does not fit their relationship; or the tone toward the viewers changes without a reason.
- name: a name, title or form of address is rendered differently from elsewhere or from the glossary.
- meaning: mistranslation; the meaning, tone or joke of the source is lost or wrong.
- omission: important content is missing, or something is added that is not in the source.
- awkward: unnatural ${L} that a viewer would stumble over.
- spelling: spelling, spacing or grammar errors.
- untranslated: source text left untranslated.
Do not report matters of taste, or lines that are acceptable. Respect the translation style and the length limit (at most the number after "≤", counted in${lengthUnit(lang)}).

## Output format
- One line per problem: "[n] type | problem | corrected translation". type is one of: register, name, meaning, omission, awkward, spelling, untranslated. Write "problem" in English, briefly (the user reads it). Use " / " for a line break in the corrected translation.
- For each pair of speakers whose register you can tell, add one line "@ A → B: register" (e.g. "@ Marco → Anna: 반말"). Lines under [Decisions so far] were decided earlier: keep to them, and report lines that break them.
- If there is nothing to fix, output only "NONE".`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

const oneLine = (s: string) => s.replace(/\r?\n/g, ' / ').trim();

export function buildReviewMessage(cues: Cue[], indexes: number[], characters: Character[], decisions: string[], budget?: (c: Cue) => number, lt?: LineTypeSettings): string {
  const chars = new Map(characters.map((c) => [c.id, c]));
  const parts: string[] = [];
  if (decisions.length) parts.push('[Decisions so far]', ...decisions);
  parts.push('[Review]');
  for (const i of indexes) {
    const c = cues[i];
    parts.push(`[${i + 1}] ${budget ? `(≤${budget(c)}) ` : ''}${who(c, chars, lt)}${oneLine(c.text)} ⇒ ${oneLine(c.tr)}`);
  }
  return parts.join('\n');
}

export interface ReviewReply {
  issues: Map<number, CueReview>;
  decisions: string[];
}

const KINDS = new Set(Object.keys(REVIEW_KINDS));

export function parseReviewReply(text: string): ReviewReply {
  const issues = new Map<number, CueReview>();
  const decisions: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('@')) {
      const d = line.replace(/^@\s*/, '').trim();
      if (d.includes('→') || d.includes('->')) decisions.push(`@ ${d.replace('->', '→')}`);
      continue;
    }
    const m = /^\[(\d+)\]\s*([a-z]+)\s*\|\s*(.*?)\s*(?:\|\s*(.*))?$/i.exec(line);
    if (!m) continue;
    const kind = m[2].toLowerCase();
    if (!KINDS.has(kind)) continue;
    const fix = (m[4] ?? '')
      .replace(/^\(≤\d+[^)]*\)\s*/, '')
      .replace(/\s+\/\s+/g, '\n')
      .trim();
    issues.set(Number(m[1]), { kind: kind as ReviewKind, note: m[3].trim(), fix });
  }
  return { issues, decisions };
}

export function mergeDecisions(old: string[], add: string[]): string[] {
  const key = (d: string) => d.split(':')[0].replace(/\s+/g, '').toLowerCase();
  const map = new Map(old.map((d) => [key(d), d]));
  for (const d of add) map.set(key(d), d);
  return [...map.values()].slice(-60);
}

export function sanitizeReview(v: unknown): CueReview | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const r = v as Partial<CueReview>;
  if (typeof r.kind !== 'string' || !KINDS.has(r.kind) || typeof r.note !== 'string') return undefined;
  return { kind: r.kind as ReviewKind, note: r.note, fix: typeof r.fix === 'string' ? r.fix : '' };
}
