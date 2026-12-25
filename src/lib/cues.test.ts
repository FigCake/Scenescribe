import { describe, expect, it } from 'vitest';
import type { Cue } from './project';
import { bestSplitPoint, deleteCue, insertCue, mergeWithNext, setCueText, setCueTimes, splitCue } from './cues';
import { parseOffset, parseTime, signedSeconds } from './timecode';
import { nudgeCues, retime, snapFps, syncWarnings, twoPoint } from './syncMath';

const c = (id: string, start: number, end: number, text: string, tr = ''): Cue => ({ id, start, end, text, tr });

describe('cue editing', () => {
  it('splits at punctuation near the middle, keeping times proportional', () => {
    const cues = [c('a', 1000, 5000, 'Where are you going? I am going home.', '어디 가? 집에 가.')];
    const r = splitCue(cues, 0);
    expect(r.map((x) => x.text)).toEqual(['Where are you going?', 'I am going home.']);
    expect(r.map((x) => x.tr)).toEqual(['어디 가?', '집에 가.']);
    expect(r[0].end).toBe(r[1].start);
    expect(r[0].end).toBeGreaterThan(2500);
    expect(r[0].end).toBeLessThan(3500);
    expect(r[1].id).not.toBe('a');
    expect(bestSplitPoint('abcdef')).toBe(3);
  });

  it('splits at a given caret and never makes a too-short line', () => {
    const r = splitCue([c('a', 0, 1000, 'Hello world')], 0, 5);
    expect(r.map((x) => x.text)).toEqual(['Hello', 'world']);
    expect(r[0].end - r[0].start).toBeGreaterThanOrEqual(300);
    expect(r[1].end - r[1].start).toBeGreaterThanOrEqual(300);
  });

  it('merges, deletes and inserts', () => {
    const cues = [c('a', 0, 1000, 'One', '하나'), c('b', 1200, 2000, 'two', '둘'), c('c', 3000, 4000, 'three')];
    const m = mergeWithNext(cues, 0);
    expect(m.length).toBe(2);
    expect(m[0]).toMatchObject({ id: 'a', start: 0, end: 2000, text: 'One two', tr: '하나 둘' });
    expect(mergeWithNext(cues, 2)).toBe(cues);
    expect(deleteCue(cues, 1).map((x) => x.id)).toEqual(['a', 'c']);
    const ins = insertCue(cues, 1);
    expect(ins.index).toBe(2);
    expect(ins.cues[2].start).toBe(2100);
    const at = insertCue(cues, 0, 500);
    expect(at.cues[at.index].start).toBe(500);
  });

  it('changes times and keeps order', () => {
    const cues = [c('a', 0, 1000, 'A'), c('b', 2000, 3000, 'B')];
    const r = setCueTimes(cues, 0, 2500, 2400);
    expect(r.cues.map((x) => x.id)).toEqual(['b', 'a']);
    expect(r.index).toBe(1);
    expect(r.cues[1].end).toBe(2800);
  });

  it('clears the recognition flag when the source text is corrected', () => {
    const cues = [{ ...c('a', 0, 1000, 'helo'), flag: 'uncertain' }];
    const r = setCueText(cues, 0, 'text', 'hello');
    expect(r[0].text).toBe('hello');
    expect('flag' in r[0]).toBe(false);
    expect(setCueText(r, 0, 'text', 'hello')).toBe(r);
  });

  it('parses times', () => {
    expect(parseTime('1:02:03.456')).toBe(3_723_456);
    expect(parseTime('02:03.4')).toBe(123_400);
    expect(parseTime('63,5')).toBe(63_500);
    expect(parseTime('1:x')).toBeNull();
  });
});

describe('sync', () => {
  const cues = [c('a', 1000, 2000, 'A'), c('b', 10_000, 11_000, 'B'), c('c', 100_000, 101_000, 'C')];
  it('shifts from a line onward and never goes below zero', () => {
    const r = retime(cues, 1, 1, -10_500);
    expect(r[0]).toBe(cues[0]);
    expect(r[1]).toMatchObject({ start: 0, end: 500 });
    expect(r[2].start).toBe(89_500);
  });
  it('fixes frame rate drift with two points (25 → 23.976)', () => {
    const k = 25 / 23.976;
    const { scale, offset } = twoPoint(10_000, Math.round(10_000 * k), 100_000, Math.round(100_000 * k));
    const r = retime(cues, 0, scale, offset);
    expect(Math.abs(r[2].start - 100_000 * k)).toBeLessThan(2);
    expect(Math.abs(r[0].start - 1000 * k)).toBeLessThan(2);
    expect(twoPoint(5, 7, 5, 9)).toEqual({ scale: 1, offset: 2 });
  });

  it('Editing the source clears source and translation review suggestions; editing the translation clears only translation suggestions', () => {
    const c = { id: 'a', start: 0, end: 1, text: 'Hi Jon', tr: '안녕', review: { kind: 'meaning' as const, note: 'x', fix: 'y' }, srcReview: { kind: 'misheard' as const, note: 'x', fix: 'Hi John' } };
    const t = setCueText([c], 0, 'text', 'Hi John')[0];
    expect('review' in t || 'srcReview' in t).toBe(false);
    const r = setCueText([c], 0, 'tr', '안녕하세요')[0];
    expect('review' in r).toBe(false);
    expect(r.srcReview).toBeDefined();
  });
});

describe('sync input and warnings', () => {
  it('reads signed seconds, unicode minus, comma and time formats', () => {
    expect(parseOffset('1.5')).toBe(1500);
    expect(parseOffset('-1,5')).toBe(-1500);
    expect(parseOffset('−1.5')).toBe(-1500);
    expect(parseOffset('+0:01.200')).toBe(1200);
    expect(parseOffset('-1:02.5')).toBe(-62_500);
    expect(parseOffset('')).toBe(0);
    expect(parseOffset('abc')).toBeNull();
    expect(parseOffset('--1')).toBeNull();
    expect(signedSeconds(-250, 3, '')).toBe('−0.250');
    expect(signedSeconds(1500, 3, '')).toBe('+1.500');
    expect(signedSeconds(-300)).toBe('−0.3s');
    expect(parseOffset(signedSeconds(-62_500, 3, ''))).toBe(-62_500);
  });
  it('warns about lines pushed before zero and overlap with the line before', () => {
    const cues = [c('a', 1000, 5000, 'A'), c('b', 6000, 7000, 'B'), c('c', 8000, 9000, 'C')];
    expect(syncWarnings(cues, 0, 1, -1500)).toEqual({ clamped: 1, overlap: false });
    expect(syncWarnings(cues, 1, 1, -2000)).toEqual({ clamped: 0, overlap: true });
    expect(syncWarnings(cues, 1, 1, 2000)).toEqual({ clamped: 0, overlap: false });
  });
  it('snaps rounded frame rates', () => {
    expect(snapFps(23.98)).toBeCloseTo(24000 / 1001, 9);
    expect(snapFps(29.97)).toBeCloseTo(30000 / 1001, 9);
    expect(snapFps(25)).toBe(25);
    expect(snapFps(12)).toBeNull();
    expect(snapFps(null)).toBeNull();
  });
});

describe('nudge (0.1 s buttons and waveform drag)', () => {
  const cues = [c('a', 1000, 2000, 'A'), c('b', 2500, 3500, 'B'), c('c', 4000, 5000, 'C')];
  it('moves one line and stops at the neighbours', () => {
    expect(nudgeCues(cues, 1, -100, 'line')).toMatchObject({ applied: -100, hit: null });
    expect(nudgeCues(cues, 1, -100, 'line').cues[1]).toMatchObject({ start: 2400, end: 3400 });
    expect(nudgeCues(cues, 1, -900, 'line')).toMatchObject({ applied: -500, hit: 'prev' });
    expect(nudgeCues(cues, 1, 900, 'line')).toMatchObject({ applied: 500, hit: 'next' });
    expect(nudgeCues(cues, 0, -1500, 'line')).toMatchObject({ applied: -1000, hit: 'zero' });
    expect(nudgeCues(cues, 1, -100, 'line').cues[2]).toBe(cues[2]);
  });
  it('moves a line and everything after it; only pulling earlier is limited', () => {
    const r = nudgeCues(cues, 1, 2000, 'after');
    expect(r.applied).toBe(2000);
    expect(r.cues.map((x) => x.start)).toEqual([1000, 4500, 6000]);
    expect(nudgeCues(cues, 1, -700, 'after')).toMatchObject({ applied: -500, hit: 'prev' });
    expect(nudgeCues(cues, 1, -700, 'after').cues.map((x) => x.start)).toEqual([1000, 2000, 3500]);
  });
  it('does nothing when already touching', () => {
    const touching = [c('a', 0, 1000, 'A'), c('b', 1000, 2000, 'B')];
    expect(nudgeCues(touching, 1, -100, 'line')).toMatchObject({ applied: 0, hit: 'prev' });
    expect(nudgeCues(touching, 1, -100, 'line').cues).toBe(touching);
  });
});

describe('marks when lines are joined or split', () => {
  const review = { kind: 'spelling' as const, note: 'n', fix: 'first half' };
  const a: Cue = { id: 'a', start: 0, end: 1000, text: 'one', tr: 'eins', review, checked: true, note: 'left' };
  const b: Cue = { id: 'b', start: 1000, end: 2000, text: 'two', tr: 'zwei', note: 'right' };

  it('drops the AI suggestion, keeps both notes and only stays checked when both were', () => {
    const [m] = mergeWithNext([a, b], 0);
    expect(m).toMatchObject({ text: 'one two', tr: 'eins zwei', note: 'left right' });
    expect(m.review).toBeUndefined();
    expect(m.checked).toBeUndefined();
    expect(mergeWithNext([a, { ...b, checked: true }], 0)[0].checked).toBe(true);
  });

  it('drops the AI suggestion when split', () => {
    expect(splitCue([a], 0).map((c) => c.review)).toEqual([undefined, undefined]);
  });
});
