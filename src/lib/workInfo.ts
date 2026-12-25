import type { GlossaryEntry } from './project';

export interface WorkQuery {
  title: string;
  extra: string;
  sourceLanguage: string;
  targetLanguage: string;
  sourceEnglish?: string;
  targetEnglish?: string;
  targetCode?: string;
}

export interface WorkPerson {
  name: string;
  original: string;
  note: string;
}

export interface WorkDraft {
  found: boolean;
  identified: string;
  caution: string;
  work: string;
  characters: string;
  notes: string;
  people: WorkPerson[];
  glossary: GlossaryEntry[];
  sources: string[];
}

export function buildWorkInfoSystem(q: WorkQuery): string {
  const target = q.targetEnglish || q.targetLanguage || 'Korean';
  const register = q.targetCode === 'ko' ? '반말/존댓말 and 호칭, e.g. "A → B: 반말, calls him \'형\'"' : q.targetCode === 'ja' ? '敬語/タメ口 and forms of address' : 'formality and forms of address';
  return `You prepare reference notes for subtitle translators. Use web search to identify the title exactly, then write notes that help translate it into ${target}.

## Tasks
1. Find and confirm the title. If several share it, choose by year, country and the notes given; if still unsure, say so in "caution".
2. Fill in the fields below. Write only facts confirmed by search; never make things up. Do not reveal the ending (no spoilers).
   Write "caution", "work", "characters", "notes" and people[].note in concise English (the user reads and edits them); keep target-language terms such as forms of address as they are.
   - work: year, country, genre, setting (era and place), mood, speech traits of the dialogue (dialect, archaic speech, level of profanity). 3–6 lines.
   - characters: one line per main character: who relates to whom, and how they should address each other in ${target} (${register}). Use arrows: "A → B: ...".
   - notes: things to watch when translating: consistent spelling of names and places, recurring proper nouns or wordplay, level of profanity. Empty string if none.
   - people: main characters (max 15). name = ${target} rendering (the widely used one if there is one), original = original spelling, note = role in one line.
   - glossary: besides character names, places, organizations and other proper nouns: original → ${target} rendering (max 30). Use the widely known ${target} rendering when there is one.
   - sources: URLs of pages you used (max 5).

## Output format
Output one JSON object only, with no explanation and no code fences (\`\`\`).
{"found": true, "identified": "title (original title, year, country)", "caution": "", "work": "...", "characters": "...", "notes": "...", "people": [{"name": "...", "original": "...", "note": "..."}], "glossary": [{"source": "...", "target": "..."}], "sources": ["https://..."]}
If you cannot find it, output only {"found": false, "caution": "why not found, and what extra information would help (in English)"}.`;
}

export function buildWorkInfoUser(q: WorkQuery): string {
  return [
    `Title: ${q.title.trim()}`,
    q.extra.trim() ? `Notes from the user: ${q.extra.trim()}` : null,
    q.sourceEnglish || q.sourceLanguage ? `Source language: ${q.sourceEnglish || q.sourceLanguage}` : null,
    `Translate into: ${q.targetEnglish || q.targetLanguage || 'Korean'}`,
  ]
    .filter(Boolean)
    .join('\n');
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export function parseWorkInfo(text: string): WorkDraft | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const arr = (v: unknown) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []) as Record<string, unknown>[];
  const people = arr(raw.people)
    .map((p) => ({ name: str(p.name), original: str(p.original), note: str(p.note) }))
    .filter((p) => p.name || p.original)
    .slice(0, 30);
  const glossary = arr(raw.glossary)
    .map((g) => ({ source: str(g.source), target: str(g.target) }))
    .filter((g) => g.source && g.target)
    .slice(0, 60);
  const sources = (Array.isArray(raw.sources) ? raw.sources : []).filter((u): u is string => typeof u === 'string' && /^https?:\/\//.test(u)).slice(0, 8);
  return {
    found: raw.found !== false,
    identified: str(raw.identified),
    caution: str(raw.caution),
    work: str(raw.work),
    characters: str(raw.characters),
    notes: str(raw.notes),
    people,
    glossary,
    sources,
  };
}

export function mergeText(current: string, add: string): string {
  const a = add.trim();
  if (!a) return current;
  const c = current.trim();
  if (!c) return a;
  if (c.includes(a)) return current;
  return `${c}\n\n${a}`;
}

export function mergeGlossary(current: GlossaryEntry[], add: GlossaryEntry[]): { list: GlossaryEntry[]; added: number } {
  const have = new Set(current.map((g) => g.source.trim().toLowerCase()).filter(Boolean));
  const extra: GlossaryEntry[] = [];
  for (const g of add) {
    const k = g.source.trim().toLowerCase();
    if (!k || have.has(k)) continue;
    have.add(k);
    extra.push({ source: g.source.trim(), target: g.target.trim() });
  }
  return { list: [...current.filter((g) => g.source.trim() || g.target.trim()), ...extra], added: extra.length };
}

export function searchCostPer1000(provider: string, model: string): number | null {
  if (provider === 'anthropic' || (provider === 'vertex' && model.startsWith('claude'))) return 10;
  return null;
}
