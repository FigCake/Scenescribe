import type { Cue } from './project';
import { WORD_CHARS } from './regex';

export interface CompareRow {
  index: number | null;
  start: number;
  end: number;
  mine: string;
  other: string;
}

export interface DiffPart {
  text: string;
  kind: 'same' | 'del' | 'add';
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

export function sameText(a: string, b: string): boolean {
  return norm(a) === norm(b);
}

export function alignById(mine: Cue[], other: Cue[], field: 'text' | 'tr'): CompareRow[] {
  const byId = new Map(other.map((c) => [c.id, c]));
  const ids = new Set(mine.map((c) => c.id));
  const rows: CompareRow[] = mine.map((c, i) => ({ index: i, start: c.start, end: c.end, mine: c[field], other: byId.get(c.id)?.[field] ?? '' }));
  for (const c of other) if (!ids.has(c.id)) rows.push({ index: null, start: c.start, end: c.end, mine: '', other: c[field] });
  return rows.sort((a, b) => a.start - b.start);
}

export function alignByTime(mine: Cue[], other: Cue[], field: 'text' | 'tr'): CompareRow[] {
  const owner = other.map((o) => {
    let best = -1;
    let most = 0;
    mine.forEach((m, i) => {
      const overlap = Math.min(m.end, o.end) - Math.max(m.start, o.start);
      if (overlap > most) {
        most = overlap;
        best = i;
      }
    });
    return best;
  });
  const rows: CompareRow[] = mine.map((c, i) => ({
    index: i,
    start: c.start,
    end: c.end,
    mine: c[field],
    other: other
      .filter((_, k) => owner[k] === i)
      .map((o) => o.text)
      .join('\n'),
  }));
  other.forEach((o, k) => {
    if (owner[k] < 0) rows.push({ index: null, start: o.start, end: o.end, mine: '', other: o.text });
  });
  return rows.sort((a, b) => a.start - b.start);
}

const TOKEN = new RegExp(`\\s+|[${WORD_CHARS}]+|[^\\s${WORD_CHARS}]`, 'gu');

export function wordDiff(a: string, b: string): DiffPart[] {
  const x = a.match(TOKEN) ?? [];
  const y = b.match(TOKEN) ?? [];
  if (x.length * y.length > 40_000) return [...(a ? [{ text: a, kind: 'del' as const }] : []), ...(b ? [{ text: b, kind: 'add' as const }] : [])];
  const lcs = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) lcs[i][j] = x[i] === y[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const out: DiffPart[] = [];
  const push = (text: string, kind: DiffPart['kind']) => {
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.text += text;
    else out.push({ text, kind });
  };
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) {
      push(x[i++], 'same');
      j++;
    } else if (j < y.length && (i === x.length || lcs[i][j + 1] > lcs[i + 1][j])) push(y[j++], 'add');
    else push(x[i++], 'del');
  }
  return out;
}
