import { newId, type Cue } from './project';

export const MIN_CUE_MS = 300;

export function sortCues(cues: Cue[]): Cue[] {
  return cues
    .map((c, i) => [c, i] as const)
    .sort((a, b) => a[0].start - b[0].start || a[1] - b[1])
    .map(([c]) => c);
}

function splitTime(c: Cue, ratio: number): number {
  const len = c.end - c.start;
  if (len < MIN_CUE_MS * 2) return c.start + Math.round(len / 2);
  return Math.min(c.end - MIN_CUE_MS, Math.max(c.start + MIN_CUE_MS, c.start + Math.round(len * ratio)));
}

export function bestSplitPoint(text: string): number {
  const mid = text.length / 2;
  let best = -1;
  let bestScore = Infinity;
  for (let i = 1; i < text.length; i++) {
    const prev = text[i - 1];
    const weight = /[.!?。！？…]/.test(prev) ? 0 : /[,;:，、]/.test(prev) ? 0.15 : prev === ' ' || prev === '\n' ? 0.3 : null;
    if (weight === null) continue;
    const score = Math.abs(i - mid) / text.length + weight;
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best > 0 ? best : Math.round(mid);
}

export function splitCue(cues: Cue[], i: number, at?: number): Cue[] {
  const c = cues[i];
  if (!c) return cues;
  const pos = Math.max(0, Math.min(c.text.length, at ?? bestSplitPoint(c.text)));
  const ratio = c.text.length ? pos / c.text.length : 0.5;
  const t = splitTime(c, ratio);
  const trPos = c.tr ? (at === undefined ? bestSplitPoint(c.tr) : Math.round(c.tr.length * ratio)) : 0;
  const { heard: _h, review: _r, srcReview: _s, ...base } = c;
  const a: Cue = { ...base, end: t, text: c.text.slice(0, pos).trim(), tr: c.tr.slice(0, trPos).trim() };
  const b: Cue = { ...base, id: newId(), start: t, text: c.text.slice(pos).trim(), tr: c.tr.slice(trPos).trim() };
  return [...cues.slice(0, i), a, b, ...cues.slice(i + 1)];
}

export function joinCues(a: Cue, b: Cue): Cue {
  const join = (x: string, y: string) => [x.trim(), y.trim()].filter(Boolean).join(' ');
  const { heard: _h, review: _r, srcReview: _s, checked: _c, note: _n, ...aBase } = a;
  const note = join(a.note ?? '', b.note ?? '');
  return {
    ...aBase,
    end: Math.max(a.end, b.end),
    text: join(a.text, b.text),
    tr: join(a.tr, b.tr),
    ...(a.flag || b.flag ? { flag: a.flag || b.flag } : {}),
    ...(a.voice !== b.voice ? { voiceFlag: 'mixed' as const } : {}),
    ...(a.checked && b.checked ? { checked: true as const } : {}),
    ...(note ? { note } : {}),
  };
}

export function mergeWithNext(cues: Cue[], i: number): Cue[] {
  const a = cues[i];
  const b = cues[i + 1];
  if (!a || !b) return cues;
  return [...cues.slice(0, i), joinCues(a, b), ...cues.slice(i + 2)];
}

export function deleteCue(cues: Cue[], i: number): Cue[] {
  if (!cues[i]) return cues;
  return [...cues.slice(0, i), ...cues.slice(i + 1)];
}

export function insertCue(cues: Cue[], i: number, at?: number): { cues: Cue[]; index: number } {
  const prev = cues[i];
  const start = Math.max(at ?? (prev ? prev.end + 100 : 0), 0);
  const c: Cue = { id: newId(), start, end: start + 2000, text: '', tr: '' };
  const next = sortCues([...cues, c]);
  return { cues: next, index: next.indexOf(c) };
}

export function setCueTimes(cues: Cue[], i: number, start: number, end: number): { cues: Cue[]; index: number } {
  const c = cues[i];
  if (!c) return { cues, index: i };
  const s = Math.max(0, Math.round(start));
  const e = Math.max(s + MIN_CUE_MS, Math.round(end));
  const changed: Cue = { ...c, start: s, end: e };
  const next = sortCues(cues.map((x, k) => (k === i ? changed : x)));
  return { cues: next, index: next.indexOf(changed) };
}

export function setCueText(cues: Cue[], i: number, field: 'text' | 'tr', value: string): Cue[] {
  const c = cues[i];
  if (!c || c[field] === value) return cues;
  const changed: Cue = field === 'text' ? { ...c, text: value, flag: undefined, srcReview: undefined, review: undefined } : { ...c, tr: value, review: undefined, memory: undefined };
  if (changed.memory === undefined) delete changed.memory;
  if (changed.flag === undefined) delete changed.flag;
  if (changed.srcReview === undefined) delete changed.srcReview;
  if (changed.review === undefined) delete changed.review;
  return cues.map((x, k) => (k === i ? changed : x));
}

export function changedSince(now: Cue, sent: Cue | undefined): boolean {
  return !sent || now.text !== sent.text || now.tr !== sent.tr;
}
