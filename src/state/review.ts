import { cueIssues } from '../lib/checks';
import { checksFor, lineKind } from '../lib/lineKinds';
import { readability, rulesFor } from '../lib/readability';
import type { Project } from '../lib/project';
import { get, setStatus } from './store';
import { selectCue } from './player';
import { perCueCache } from '../lib/cueCache';
import { knownWords, missesFor, type SpellResults } from '../lib/spelling';

const glossaryIds = new WeakMap<object, number>();
let nextGlossaryId = 1;
function glossaryId(g: object): number {
  let id = glossaryIds.get(g);
  if (id === undefined) glossaryIds.set(g, (id = nextGlossaryId++));
  return id;
}

const checkMemo = perCueCache<{ read: boolean; glossary: boolean; leftover: boolean }>();

export interface ReviewCounts {
  read: number[];
  glossary: number[];
  leftover: number[];
  ai: number[];
  spell: number[];
  src: number[];
  all: number[];
}

export function reviewCounts(p: Pick<Project, 'cues' | 'glossary' | 'subtitleRules' | 'targetLanguage' | 'translationStyle'> & Partial<Pick<Project, 'characters' | 'lineTypes'>>, spelling: SpellResults | null = null): ReviewCounts {
  const rules = rulesFor(p);
  const chars = new Map((p.characters ?? []).map((c) => [c.id, c]));
  const key = JSON.stringify([rules, p.targetLanguage, glossaryId(p.glossary), p.lineTypes, (p.characters ?? []).map((c) => c.kind)]);
  const known = spelling ? knownWords(p.glossary, p.characters ?? []) : new Set<string>();
  const out: ReviewCounts = { read: [], glossary: [], leftover: [], ai: [], spell: [], src: [], all: [] };
  p.cues.forEach((c, i) => {
    if (c.srcReview) out.src.push(i);
    if (!c.tr.trim()) {
      if (c.srcReview) out.all.push(i);
      return;
    }
    const k = checkMemo(c, key, () => {
      const r = readability(c.tr, c.end - c.start, rules, p.targetLanguage);
      const iss = cueIssues(c, p.glossary, p.targetLanguage, checksFor(lineKind(c, chars, p.lineTypes), p.lineTypes));
      return { read: r.fast || r.long, glossary: iss.glossary.length > 0, leftover: iss.leftover.length > 0 };
    });
    if (k.read) out.read.push(i);
    if (k.glossary) out.glossary.push(i);
    if (k.leftover) out.leftover.push(i);
    if (c.review) out.ai.push(i);
    const typo = missesFor(c.tr, spelling, p.targetLanguage, known).length > 0;
    if (typo) out.spell.push(i);
    if (k.read || k.glossary || k.leftover || c.review || typo || c.srcReview) out.all.push(i);
  });
  return out;
}

export function nextProblem(list?: number[]) {
  const all = list ?? reviewCounts(get().project, get().spelling).all;
  if (!all.length) {
    setStatus('No issues found.', 'ok');
    return;
  }
  const cur = get().selectedCue;
  const next = all.find((i) => i > cur) ?? all[0];
  selectCue(next);
}
