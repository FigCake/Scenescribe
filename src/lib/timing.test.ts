import { describe, expect, it } from 'vitest';
import { DEFAULT_TIMING, parseFps, snapEnd, snapStart, tidyTiming } from './timing';
import type { Cue } from './project';

const cue = (id: string, start: number, end: number, extra: Partial<Cue> = {}): Cue => ({ id, start, end, text: id, tr: '', ...extra });

describe('Timing cleanup', () => {
  it('Overlapping lines or lines closer than 2 frames get their end pulled in (24 fps → 84 ms)', () => {
    const r = tidyTiming([cue('a', 0, 2000), cue('b', 1990, 4000)], DEFAULT_TIMING);
    expect(r.cues[0].end).toBe(1990 - 84);
    expect(r.changes[0].kinds).toContain('gap');
  });

  it('Joins near lines, extends short lines and caps long lines at 7 s', () => {
    const r = tidyTiming([cue('a', 0, 1500), cue('b', 1800, 2000), cue('c', 5000, 15000)], DEFAULT_TIMING);
    const [a, b, c] = r.cues;
    expect(a.end).toBe(1800 - 84);
    expect(b.end).toBe(1800 + 833);
    expect(c.end).toBe(12000);
    expect(r.changes.map((x) => x.id)).toEqual(['a', 'b', 'c']);
  });

  it('Extending never overlaps the next line', () => {
    const r = tidyTiming([cue('a', 0, 200), cue('b', 500, 3000)], { ...DEFAULT_TIMING, chainMs: 0 });
    expect(r.cues[0].end).toBe(500 - 84);
  });

  it('Padding only as much as the neighbors allow', () => {
    const r = tidyTiming([cue('a', 1000, 2000), cue('b', 2100, 3000)], { ...DEFAULT_TIMING, leadInMs: 200, leadOutMs: 500, chainMs: 0 });
    expect(r.cues[0].start).toBe(800);
    expect(r.cues[0].end).toBe(2016);
    expect(r.cues[1].end).toBe(3500);
  });

  it('Merges a very short line into the same speaker\'s next line (when on)', () => {
    const cues = [cue('a', 0, 400, { tr: '어' }), cue('b', 450, 2000, { tr: '그래' }), cue('c', 2100, 2300, { speaker: 'x' }), cue('d', 2350, 4000)];
    expect(tidyTiming(cues, DEFAULT_TIMING).cues).toHaveLength(4);
    const r = tidyTiming(cues, { ...DEFAULT_TIMING, mergeShortMs: 600 });
    expect(r.cues.map((c) => c.id)).toEqual(['b', 'c', 'd']);
    expect(r.cues[0]).toMatchObject({ start: 0, tr: '어 그래' });
  });

  it('Nothing changes when nothing needs to; reading fps', () => {
    expect(tidyTiming([cue('a', 0, 2000), cue('b', 3000, 5000)], DEFAULT_TIMING).changes).toEqual([]);
    expect(parseFps('h264 1920x1080 23.98fps')).toBeCloseTo(23.98);
    expect(parseFps('오디오만')).toBeNull();
  });
});

describe('Snapping to shot changes (24 fps: 1 frame ≈ 41.7 ms)', () => {
  const shots = [10_000, 20_000];
  it('Start: from 7 frames before to 11 after snaps to the shot change; 8 to 11 before goes to 12 before', () => {
    expect(snapStart(9_800, shots, 24)).toBe(10_000);
    expect(snapStart(10_400, shots, 24)).toBe(10_000);
    expect(snapStart(9_600, shots, 24)).toBe(9_500);
    expect(snapStart(9_000, shots, 24)).toBe(9_000);
  });

  it('End: from 12 frames before to 7 after goes 2 frames before the shot change; 8 to 11 after goes to 12 after', () => {
    expect(snapEnd(19_700, shots, 24)).toBe(19_917);
    expect(snapEnd(20_200, shots, 24)).toBe(19_917);
    expect(snapEnd(20_400, shots, 24)).toBe(20_500);
    expect(snapEnd(21_000, shots, 24)).toBe(21_000);
  });

  it('Inside cleanup it snaps while keeping gaps to the neighbors', () => {
    const r = tidyTiming([cue('a', 9_800, 12_000), cue('b', 13_000, 19_700)], { ...DEFAULT_TIMING, chainMs: 0 }, shots);
    expect(r.cues.map((c) => [c.start, c.end])).toEqual([
      [10_000, 12_000],
      [13_000, 19_917],
    ]);
    expect(r.changes.every((c) => c.kinds.includes('shot'))).toBe(true);
    expect(tidyTiming([cue('a', 9_800, 12_000)], { ...DEFAULT_TIMING, snapShots: false }, shots).changes).toEqual([]);
  });
});

describe('lines that start together', () => {
  it('keep their length', () => {
    const at = (id: string, start: number, end: number): Cue => ({ id, start, end, text: id, tr: '' });
    const out = tidyTiming([at('a', 1000, 3000), at('b', 1000, 3000), at('c', 1100, 3000)], DEFAULT_TIMING).cues;
    for (const c of out) expect(c.end - c.start).toBeGreaterThanOrEqual(833);
  });

  it('merging short lines keeps notes from both', () => {
    const out = tidyTiming([{ id: 'a', start: 0, end: 300, text: 'a', tr: '', note: 'x' }, { id: 'b', start: 320, end: 2000, text: 'b', tr: '' }], { ...DEFAULT_TIMING, minDurationMs: 0, mergeShortMs: 600 }).cues;
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: 'b', start: 0, end: 2000, text: 'a b', note: 'x' });
  });
});
