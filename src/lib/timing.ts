import { joinCues, MIN_CUE_MS, sortCues } from './cues';
import type { Cue } from './project';

export interface TimingOptions {
  fps: number;
  minGapFrames: number;
  minDurationMs: number;
  maxDurationMs: number;
  leadInMs: number;
  leadOutMs: number;
  chainMs: number;
  mergeShortMs: number;
  snapShots: boolean;
}

export const DEFAULT_TIMING: TimingOptions = {
  fps: 24,
  minGapFrames: 2,
  minDurationMs: 833,
  maxDurationMs: 7000,
  leadInMs: 0,
  leadOutMs: 0,
  chainMs: 500,
  mergeShortMs: 0,
  snapShots: true,
};

export type ChangeKind = 'lead' | 'chain' | 'min' | 'gap' | 'max' | 'merge' | 'shot';

export const CHANGE_LABEL: Record<ChangeKind, string> = {
  lead: 'Lead-in/out',
  chain: 'Chained',
  min: 'Extended',
  gap: 'Gap',
  max: 'Shortened',
  merge: 'Merged',
  shot: 'Shot change',
};

export interface TimingChange {
  id: string;
  kinds: ChangeKind[];
  before: { start: number; end: number };
  after: { start: number; end: number };
}

export function parseFps(video: string | null | undefined): number | null {
  const m = /([\d.]+)\s*fps/i.exec(video ?? '');
  const v = m ? Number(m[1]) : NaN;
  return Number.isFinite(v) && v > 5 && v < 200 ? v : null;
}

function nearest(sorted: number[], t: number): number | null {
  if (!sorted.length) return null;
  let lo = 0;
  let hi = sorted.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < t) lo = mid + 1;
    else hi = mid;
  }
  const a = sorted[lo];
  const b = lo > 0 ? sorted[lo - 1] : a;
  return Math.abs(b - t) <= Math.abs(a - t) ? b : a;
}

export function snapStart(t: number, shots: number[], fps: number): number {
  const s = nearest(shots, t);
  if (s === null) return t;
  const f = 1000 / fps;
  const d = t - s;
  if (d >= -7 * f && d <= 11 * f) return s;
  if (d >= -11.5 * f && d < -7 * f) return Math.round(s - 12 * f);
  return t;
}

export function snapEnd(t: number, shots: number[], fps: number): number {
  const s = nearest(shots, t);
  if (s === null) return t;
  const f = 1000 / fps;
  const d = t - s;
  if (d > -12 * f && d <= 7 * f) return Math.round(s - 2 * f);
  if (d > 7 * f && d < 12 * f) return Math.round(s + 12 * f);
  return t;
}

export function tidyTiming(input: Cue[], o: TimingOptions, shots: number[] = []): { cues: Cue[]; changes: TimingChange[] } {
  const gap = Math.ceil((o.minGapFrames * 1000) / o.fps);
  const cues = sortCues(input).map((c) => ({ ...c }));
  const kinds = new Map<string, Set<ChangeKind>>();
  const before = new Map(cues.map((c) => [c.id, { start: c.start, end: c.end }]));
  const mark = (c: Cue, k: ChangeKind) => {
    const s = kinds.get(c.id) ?? new Set<ChangeKind>();
    s.add(k);
    kinds.set(c.id, s);
  };
  const set = (c: Cue, k: ChangeKind, start: number, end: number) => {
    start = Math.max(0, Math.round(start));
    end = Math.round(end);
    if (start === c.start && end === c.end) return;
    c.start = start;
    c.end = end;
    mark(c, k);
  };

  if (o.leadInMs || o.leadOutMs) {
    for (let i = 0; i < cues.length; i++) {
      const c = cues[i];
      const prevEnd = i > 0 ? cues[i - 1].end : -Infinity;
      const nextStart = i + 1 < cues.length ? cues[i + 1].start : Infinity;
      const s = Math.min(c.start, Math.max(c.start - o.leadInMs, prevEnd + gap));
      const e = Math.max(c.end, Math.min(c.end + o.leadOutMs, nextStart - gap));
      set(c, 'lead', s, e);
    }
  }
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i];
    const next = cues[i + 1];
    if (next && next.start - c.end > gap && next.start - c.end < o.chainMs) set(c, 'chain', c.start, next.start - gap);
    if (c.end - c.start < o.minDurationMs) set(c, 'min', c.start, Math.max(c.end, Math.min(c.start + o.minDurationMs, next ? next.start - gap : Infinity)));
    if (next && next.start - c.end < gap && next.start - c.start >= MIN_CUE_MS) set(c, 'gap', c.start, Math.max(c.start + Math.min(o.minDurationMs / 2, next.start - c.start), next.start - gap));
    if (c.end - c.start > o.maxDurationMs) set(c, 'max', c.start, c.start + o.maxDurationMs);
  }

  if (o.snapShots && shots.length) {
    for (let i = 0; i < cues.length; i++) {
      const c = cues[i];
      const prevEnd = i > 0 ? cues[i - 1].end : -Infinity;
      const nextStart = i + 1 < cues.length ? cues[i + 1].start : Infinity;
      let s = snapStart(c.start, shots, o.fps);
      let e = snapEnd(c.end, shots, o.fps);
      if (s < prevEnd + gap) s = c.start;
      if (e > nextStart - gap) e = c.end;
      if (e - s < o.minDurationMs / 2) {
        e = c.end;
        if (e - s < o.minDurationMs / 2) s = c.start;
      }
      set(c, 'shot', s, e);
    }
  }

  let out = cues;
  if (o.mergeShortMs > 0) {
    out = [];
    for (let i = 0; i < cues.length; i++) {
      const c = cues[i];
      const next = cues[i + 1];
      if (next && c.end - c.start < o.mergeShortMs && next.start - c.end <= Math.max(gap, o.chainMs) && (c.speaker ?? '') === (next.speaker ?? '')) {
        cues[i + 1] = { ...joinCues(c, next), id: next.id };
        mark(cues[i + 1], 'merge');
        kinds.delete(c.id);
        before.set(cues[i + 1].id, { start: before.get(c.id)!.start, end: before.get(next.id)!.end });
        continue;
      }
      out.push(c);
    }
  }

  const changes: TimingChange[] = [];
  for (const c of out) {
    const k = kinds.get(c.id);
    if (k?.size) changes.push({ id: c.id, kinds: [...k], before: before.get(c.id)!, after: { start: c.start, end: c.end } });
  }
  return { cues: out, changes };
}
