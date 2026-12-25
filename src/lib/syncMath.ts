import type { Cue } from './project';

export function retime(cues: Cue[], from: number, scale: number, offset: number): Cue[] {
  if (scale === 1 && offset === 0) return cues;
  const f = (t: number) => Math.max(0, Math.round(t * scale + offset));
  return cues.map((c, i) => (i < from ? c : { ...c, start: f(c.start), end: Math.max(f(c.start) + 1, f(c.end)) }));
}

export function twoPoint(aStart: number, ta: number, bStart: number, tb: number): { scale: number; offset: number } {
  if (aStart === bStart) return { scale: 1, offset: ta - aStart };
  const scale = (tb - ta) / (bStart - aStart);
  return { scale, offset: ta - aStart * scale };
}

export function syncWarnings(cues: Cue[], from: number, scale: number, offset: number): { clamped: number; overlap: boolean } {
  let clamped = 0;
  for (let i = from; i < cues.length; i++) if (cues[i].start * scale + offset < 0) clamped++;
  const prev = cues[from - 1];
  const first = cues[from];
  const overlap = !!(prev && first && Math.max(0, first.start * scale + offset) < prev.end);
  return { clamped, overlap };
}

export function nudgeCues(cues: Cue[], i: number, delta: number, scope: 'line' | 'after'): { cues: Cue[]; applied: number; hit: 'prev' | 'next' | 'zero' | null } {
  const c = cues[i];
  if (!c || !delta) return { cues, applied: 0, hit: null };
  const prev = cues[i - 1];
  const next = cues[i + 1];
  let d = Math.round(delta);
  let hit: 'prev' | 'next' | 'zero' | null = null;
  if (d < 0) {
    const floor = prev ? prev.end : 0;
    if (c.start + d < floor) {
      d = Math.min(0, floor - c.start);
      hit = prev ? 'prev' : 'zero';
    }
    const first = scope === 'after' ? cues.slice(i).reduce((m, x) => Math.min(m, x.start), c.start) : c.start;
    if (first + d < 0) {
      d = -first;
      hit = 'zero';
    }
  } else if (scope === 'line' && next && c.end + d > next.start) {
    d = Math.max(0, next.start - c.end);
    hit = 'next';
  }
  if (!d) return { cues, applied: 0, hit };
  const out = cues.map((x, k) => ((scope === 'line' ? k === i : k >= i) ? { ...x, start: x.start + d, end: x.end + d } : x));
  return { cues: out, applied: d, hit };
}

export function gapAround(cues: Cue[], at: number, total = 0): [number, number] {
  const sorted = [...cues].sort((a, b) => a.start - b.start);
  const inside = sorted.find((c) => c.start <= at && at < c.end);
  const from = inside ? inside.end : at;
  const prevEnd = sorted.filter((c) => c.end <= from).reduce((m, c) => Math.max(m, c.end), 0);
  const next = sorted.find((c) => c.start >= from);
  const start = inside ? inside.end : prevEnd;
  const end = next ? next.start : total > start ? total : start + 60_000;
  return [start, Math.max(start, end)];
}

export const FPS_PRESETS: { label: string; value: number }[] = [
  { label: '23.976', value: 24000 / 1001 },
  { label: '24', value: 24 },
  { label: '25', value: 25 },
  { label: '29.97', value: 30000 / 1001 },
  { label: '30', value: 30 },
  { label: '50', value: 50 },
  { label: '59.94', value: 60000 / 1001 },
  { label: '60', value: 60 },
];

export function snapFps(fps: number | null): number | null {
  if (fps === null) return null;
  const p = FPS_PRESETS.find((x) => Math.abs(x.value - fps) < 0.02);
  return p ? p.value : null;
}
