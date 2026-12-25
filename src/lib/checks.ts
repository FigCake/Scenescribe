import type { Cue, GlossaryEntry } from './project';
import { nameRe } from './regex';

const LATIN = /[A-Za-z][A-Za-z'’-]*/g;

export function glossaryMisses(c: Cue, glossary: GlossaryEntry[]): GlossaryEntry[] {
  if (!c.tr.trim() || !c.text.trim()) return [];
  const tr = c.tr.toLowerCase();
  return glossary.filter((g) => {
    const src = g.source.trim();
    const dst = g.target.trim();
    if (!src || !dst) return false;
    return nameRe(src, 'iu').test(c.text) && !tr.includes(dst.toLowerCase());
  });
}

export function leftoverWords(c: Cue, targetLang: string, glossary: GlossaryEntry[]): string[] {
  if (!['ko', 'ja', 'zh', 'yue', 'ru', 'uk', 'ar', 'he', 'th', 'hi', 'el'].includes(targetLang)) return [];
  if (!c.tr.trim()) return [];
  const src = new Set((c.text.match(LATIN) ?? []).map((w) => w.toLowerCase()));
  const allowed = new Set(glossary.flatMap((g) => (g.target.match(LATIN) ?? []).map((w) => w.toLowerCase())));
  const out: string[] = [];
  for (const w of c.tr.match(LATIN) ?? []) {
    const k = w.toLowerCase();
    if (w.length <= 2 || /^[A-Z]{2,5}$/.test(w) || allowed.has(k)) continue;
    if (src.has(k) && !out.includes(w)) out.push(w);
  }
  return out;
}

export interface CueIssues {
  glossary: GlossaryEntry[];
  leftover: string[];
}

export function cueIssues(c: Cue, glossary: GlossaryEntry[], targetLang: string, only: { leftover: boolean; glossary: boolean } = { leftover: true, glossary: true }): CueIssues {
  return { glossary: only.glossary ? glossaryMisses(c, glossary) : [], leftover: only.leftover ? leftoverWords(c, targetLang, glossary) : [] };
}

export function issuesNote(i: CueIssues): string {
  const parts: string[] = [];
  if (i.glossary.length) parts.push(`Glossary: ${i.glossary.map((g) => `${g.source} → ${g.target}`).join(', ')}`);
  if (i.leftover.length) parts.push(`Left untranslated: ${i.leftover.join(', ')}`);
  return parts.join(' · ');
}
