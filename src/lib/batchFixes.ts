import type { Cue } from './project';
import { isUnspaced } from './regex';
import { phraseDiff } from './seriesFile';
import { applySpelling, spellingCount, type Spelling } from './sourceReview';

export interface BatchFixAnswer {
  fixes: Spelling[];
  here: boolean;
  done: boolean;
  waiting: boolean;
}

export interface BatchFixRequest {
  fixes: Spelling[];
  hereHits: number[];
  donePaths: string[];
  waiting: number;
  resolve: (a: BatchFixAnswer | null) => void;
}

export const fixKey = (s: Spelling) => `${s.from}→${s.to}`;

export function learnFixes(cues: Cue[], known: Spelling[], asked: string[]): Spelling[] {
  const skip = new Set([...known.map(fixKey), ...asked]);
  const byFrom = new Map<string, Spelling | null>();
  for (const c of cues) {
    if (!c.heard || c.heard === c.text) continue;
    const base = known.reduce((t, s) => applySpelling(t, s), c.heard);
    if (base === c.text) continue;
    const d = phraseDiff(base, c.text);
    if (!d || d.from.length > 40 || isUnspaced(d.from) || skip.has(fixKey(d))) continue;
    const had = byFrom.get(d.from);
    if (had === undefined) byFrom.set(d.from, d);
    else if (had && had.to !== d.to) byFrom.set(d.from, null);
  }
  return [...byFrom.values()].filter((x): x is Spelling => !!x);
}

export function applyFixes(cues: Cue[], fixes: Spelling[]): { cues: Cue[]; lines: number; translated: number } {
  let lines = 0;
  let translated = 0;
  const next = cues.map((c) => {
    const text = fixes.reduce((t, s) => applySpelling(t, s), c.text);
    if (text === c.text) return c;
    lines++;
    if (c.tr.trim()) translated++;
    return { ...c, text, ...(c.srcReview ? { srcReview: { ...c.srcReview, fix: fixes.reduce((t, s) => applySpelling(t, s), c.srcReview.fix) } } : {}) };
  });
  return { cues: lines ? next : cues, lines, translated };
}

export function fixHits(cues: Cue[], fix: Spelling): number {
  return spellingCount(cues, fix);
}

export function looksLikeSpellingFix(f: Spelling): boolean {
  const a = f.from.toLowerCase().replace(/\s+/g, '');
  const b = f.to.toLowerCase().replace(/\s+/g, '');
  if (a === b) return true;
  return editDistance(a, b) <= Math.max(a.length, b.length) / 2;
}

function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
