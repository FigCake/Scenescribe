import type { Character, Cue, GlossaryEntry, Prompts } from './project';
import { englishLanguageName } from './prompts';
import { nameRe, replaceUnlessDone } from './regex';

export type SourceReviewKind = 'misheard' | 'name';

export const SOURCE_REVIEW_KINDS: Record<SourceReviewKind, string> = { misheard: 'Misheard', name: 'Name' };

export interface SourceReview {
  kind: SourceReviewKind;
  note: string;
  fix: string;
}

export interface Spelling {
  from: string;
  to: string;
}

export const SOURCE_REVIEW_BATCH = 200;

export interface SourceReviewInput {
  prompts: Prompts;
  characters: Character[];
  glossary: GlossaryEntry[];
  recognitionHints: string;
}

export function buildSourceReviewSystem(p: SourceReviewInput, sourceLang: string | null): string {
  const L = sourceLang ? englishLanguageName(sourceLang) : 'the original language';
  const known = [...p.glossary.map((g) => g.source.trim()), ...p.recognitionHints.split(/[,\n;]/).map((s) => s.trim())].filter(Boolean);
  const parts = [
    `You are a transcript editor. The lines below are ${L} speech transcribed by speech recognition, which sometimes mishears words and spells the same name in different ways. You cannot hear the audio: judge only from context, and report only clear problems.`,
  ];
  const add = (title: string, body: string) => body.trim() && parts.push(`## ${title}\n${body.trim()}`);
  add('Overview', p.prompts.work);
  add('Characters and relationships', p.prompts.characters);
  if (p.characters.length)
    add(
      'Character names (may be written in the translation language)',
      p.characters
        .map((c) => c.name.trim())
        .filter(Boolean)
        .join(', '),
    );
  if (known.length) add('Known spellings (correct original spellings)', [...new Set(known)].join(', '));
  parts.push(`## What to report
- name: a person, place or other proper noun spelled differently from its other occurrences or from the known spellings. Report it once as a spelling rule (below), not line by line.
- misheard: a word or phrase that makes no sense in context and was most likely misheard (e.g. a similar-sounding word). Give the corrected line.
Do not fix grammar, style, filler words or punctuation that a speaker could really have said. Do not translate.

## Output format
- Spelling rule for the whole transcript: "= wrong → right" (e.g. "= Jon → John"). Only for proper nouns, only when you are confident. Lines under [Spellings so far] were already decided: follow them.
- Misheard line: "[n] misheard | problem | corrected line". Write "problem" in English, briefly (the user reads it). Keep the corrected line in ${L}; use " / " for a line break.
- If there is nothing to report, output only "NONE".`);
  return parts.join('\n\n');
}

const oneLine = (s: string) => s.replace(/\r?\n/g, ' / ').trim();

export function buildSourceReviewMessage(cues: Cue[], indexes: number[], spellings: Spelling[]): string {
  const parts: string[] = [];
  if (spellings.length) parts.push('[Spellings so far]', ...spellings.map((s) => `= ${s.from} → ${s.to}`));
  parts.push('[Transcript]');
  for (const i of indexes) parts.push(`[${i + 1}] ${oneLine(cues[i].text)}`);
  return parts.join('\n');
}

export interface SourceReviewReply {
  issues: Map<number, SourceReview>;
  spellings: Spelling[];
}

export function parseSourceReviewReply(text: string): SourceReviewReply {
  const issues = new Map<number, SourceReview>();
  const spellings: Spelling[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const sp = /^=\s*(.+?)\s*(?:→|->)\s*(.+?)\s*$/.exec(line);
    if (sp) {
      const from = sp[1].replace(/^["']|["']$/g, '').trim();
      const to = sp[2].replace(/^["']|["']$/g, '').trim();
      if (from && to && from !== to) spellings.push({ from, to });
      continue;
    }
    const m = /^\[(\d+)\]\s*misheard\s*\|\s*(.*?)\s*\|\s*(.+)$/i.exec(line);
    if (!m) continue;
    const fix = m[3].replace(/\s+\/\s+/g, '\n').trim();
    if (fix) issues.set(Number(m[1]), { kind: 'misheard', note: m[2].trim(), fix });
  }
  return { issues, spellings };
}

export function mergeSpellings(old: Spelling[], add: Spelling[]): Spelling[] {
  const map = new Map(old.map((s) => [s.from.toLowerCase(), s]));
  for (const s of add) map.set(s.from.toLowerCase(), s);
  return [...map.values()];
}

export function spellingCount(cues: Cue[], s: Spelling): number {
  return cues.filter((c) => applySpelling(c.text, s) !== c.text).length;
}

export function applySpelling(text: string, s: Spelling): string {
  if (!text.includes(s.from)) return text;
  return replaceUnlessDone(text, nameRe(s.from, 'gu'), s.from, s.to);
}

export function addHints(hints: string, names: string[]): string {
  const have = new Set(
    hints
      .split(/[,\n;]/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
  const extra = [...new Set(names.map((n) => n.trim()).filter((n) => n && !have.has(n.toLowerCase())))];
  if (!extra.length) return hints;
  return hints.trim() ? `${hints.trim()}, ${extra.join(', ')}` : extra.join(', ');
}

export function sanitizeSpellings(v: unknown): Spelling[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((s) => s && typeof s === 'object' && typeof s.from === 'string' && typeof s.to === 'string' && s.from.trim() && s.to.trim())
    .map((s) => ({ from: s.from as string, to: s.to as string }))
    .slice(0, 200);
}

export function sanitizeSourceReview(v: unknown): SourceReview | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const r = v as Partial<SourceReview>;
  if ((r.kind !== 'misheard' && r.kind !== 'name') || typeof r.note !== 'string' || typeof r.fix !== 'string') return undefined;
  return { kind: r.kind, note: r.note, fix: r.fix };
}
