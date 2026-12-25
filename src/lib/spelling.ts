import type { Character, GlossaryEntry } from './project';
import { WORD_CHARS } from './regex';

export interface SpellMiss {
  word: string;
  suggestions: string[];
  repeated: boolean;
}

export interface SpellResults {
  lang: string;
  byText: Record<string, SpellMiss[]>;
}

const WORD = new RegExp(`[${WORD_CHARS}]+`, 'gu');

export function knownWords(glossary: GlossaryEntry[], characters: Character[]): Set<string> {
  const out = new Set<string>();
  for (const s of [...glossary.map((g) => g.target), ...characters.map((c) => c.name)]) for (const w of s.match(WORD) ?? []) out.add(w.toLowerCase());
  return out;
}

export function missesFor(tr: string, results: SpellResults | null, lang: string, known: Set<string>): SpellMiss[] {
  if (!results || results.lang !== lang || !tr.trim()) return [];
  return (results.byText[tr] ?? []).filter((m) => m.repeated || !known.has(m.word.toLowerCase()));
}

export function spellingNote(misses: SpellMiss[]): string {
  return misses.map((m) => (m.repeated ? `Repeated word: ${m.word}` : `Possible typo: ${m.word}${m.suggestions.length ? ` → ${m.suggestions.join(', ')}` : ''}`)).join('\n');
}
