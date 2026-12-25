import { describe, expect, it } from 'vitest';
import { assTime } from './ass';
import { setCueTimes, MIN_CUE_MS } from './cues';
import { parseTime } from './timecode';
import { buildExport, buildVtt, checkCues, DEFAULT_EXPORT, formatVttTime } from './exportSubs';
import { parseProject, serializeProject, createProject, type Cue } from './project';
import { sanitizeRules } from './readability';
import { buildSrt, formatShortTime, formatSrtTime, parseSrt, parseSrtTime } from './srt';
import { parseSubtitles } from './subformats';

const cue = (start: number, end: number, text = 'a', tr = ''): Cue => ({ id: `${start}-${end}-${text}`, start, end, text, tr });
const H = 3_600_000;

describe('Time format edge cases', () => {
  it('0, 59.999 s, 59:59.999, 9:59:59.999, over 10 hours, over 100 hours', () => {
    expect(formatSrtTime(0)).toBe('00:00:00,000');
    expect(formatSrtTime(59_999)).toBe('00:00:59,999');
    expect(formatSrtTime(H - 1)).toBe('00:59:59,999');
    expect(formatSrtTime(10 * H - 1)).toBe('09:59:59,999');
    expect(formatSrtTime(10 * H)).toBe('10:00:00,000');
    expect(formatSrtTime(100 * H + 1)).toBe('100:00:00,001');
    expect(formatVttTime(H - 1)).toBe('00:59:59.999');
    expect(assTime(H - 10)).toBe('0:59:59.99');
    expect(assTime(H - 1)).toBe('1:00:00.00');
    expect(formatShortTime(H - 1)).toBe('59:59.9');
    expect(formatShortTime(H)).toBe('1:00:00.0');
  });

  it('Rounding never shows 60', () => {
    expect(formatSrtTime(59_999.6)).toBe('00:01:00,000');
    expect(formatSrtTime(H - 0.4)).toBe('01:00:00,000');
  });

  it('Negative or non-numeric becomes 0', () => {
    expect(formatSrtTime(-1)).toBe('00:00:00,000');
    expect(formatSrtTime(Number.NaN)).toBe('00:00:00,000');
    expect(formatShortTime(Number.POSITIVE_INFINITY)).toBe('00:00.0');
    expect(assTime(Number.NaN)).toBe('0:00:00.00');
  });

  it('Formatted times read back the same (0, edges, 100 hours)', () => {
    for (const ms of [0, 1, 999, 59_999, H - 1, 10 * H - 1, 100 * H + 1]) expect(parseSrtTime(formatSrtTime(ms))).toBe(ms);
  });
});

describe('Times typed by the user', () => {
  it('Accepted forms', () => {
    expect(parseTime('0')).toBe(0);
    expect(parseTime('63.5')).toBe(63_500);
    expect(parseTime('1:02:03.456')).toBe(H + 123_456);
    expect(parseTime('59:59.999')).toBe(H - 1);
    expect(parseTime(' 0:05 ')).toBe(5000);
    expect(parseTime('0:05,25')).toBe(5250);
  });

  it('Rejects minute or second fields of 60 or more (the first field may be large)', () => {
    expect(parseTime('0:60')).toBeNull();
    expect(parseTime('1:60:00')).toBeNull();
    expect(parseTime('0:59')).toBe(59_000);
    expect(parseTime('90')).toBe(90_000);
    expect(parseTime('90:00')).toBe(90 * 60_000);
  });

  it('Invalid forms give null', () => {
    for (const s of ['', ' ', 'abc', '-1', '1:2:3:4', '1.', '.5', '1.2345', '1::2', '１:００']) expect(parseTime(s)).toBeNull();
  });
});

describe('Line timing edits at the edges', () => {
  const cues = [cue(1000, 2000), cue(5000, 6000)];
  it('Negative start becomes 0; an end before the start gets the minimum length', () => {
    const r = setCueTimes(cues, 0, -500, -100);
    expect(r.cues[r.index]).toMatchObject({ start: 0, end: MIN_CUE_MS });
  });
  it('End = start + minimum length is accepted as is', () => {
    const r = setCueTimes(cues, 0, 1000, 1000 + MIN_CUE_MS);
    expect(r.cues[r.index]).toMatchObject({ start: 1000, end: 1000 + MIN_CUE_MS });
  });
  it('A missing line number changes nothing', () => {
    expect(setCueTimes(cues, 2, 0, 1).cues).toBe(cues);
    expect(setCueTimes(cues, -1, 0, 1).cues).toBe(cues);
  });
});

describe('Character rule edge cases', () => {
  const fb = { perLine: 16, maxLines: 2, cps: 12 };
  it('Edge values in range are kept; values outside are clamped', () => {
    expect(sanitizeRules({ perLine: 6, maxLines: 1, cps: 2 }, fb)).toEqual({ perLine: 6, maxLines: 1, cps: 2 });
    expect(sanitizeRules({ perLine: 80, maxLines: 3, cps: 40 }, fb)).toEqual({ perLine: 80, maxLines: 3, cps: 40 });
    expect(sanitizeRules({ perLine: 5, maxLines: 0, cps: 1.9 }, fb)).toEqual({ perLine: 6, maxLines: 1, cps: 2 });
    expect(sanitizeRules({ perLine: 81, maxLines: 4, cps: 41 }, fb)).toEqual({ perLine: 80, maxLines: 3, cps: 40 });
  });
  it('Non-numbers keep the old value', () => {
    expect(sanitizeRules({ perLine: '20', maxLines: null, cps: Number.NaN }, fb)).toEqual(fb);
    expect(sanitizeRules(null, fb)).toEqual(fb);
  });
});

describe('Empty or single-line subtitles', () => {
  it('Exporting an empty table still makes a valid file', () => {
    expect(buildSrt([])).toBe('\n');
    expect(buildVtt([])).toBe('WEBVTT\n\n\n');
    for (const k of ['tr', 'dual', 'src', 'color', 'ass', 'vtt'] as const) {
      const r = buildExport({ cues: [], characters: [] }, k, DEFAULT_EXPORT);
      expect(typeof r.text).toBe('string');
    }
    expect(checkCues([])).toEqual({ overlaps: [], badTimes: [], tooShort: [], untranslated: [] });
  });

  it('One-line file, empty file, BOM-only file', () => {
    expect(parseSrt('1\n00:00:00,000 --> 00:00:01,000\nhi')).toHaveLength(1);
    expect(parseSrt('')).toEqual([]);
    expect(parseSrt('﻿')).toEqual([]);
    expect(parseSubtitles('WEBVTT\n', 'vtt')).toEqual([]);
    expect(parseSubtitles('[Events]\n', 'ass')).toEqual([]);
  });

  it('Lines starting at 0 s, 0.5 s boundary', () => {
    const r = checkCues([cue(0, 499, 'a', 'x'), cue(1000, 1500, 'b', 'y')]);
    expect(r.tooShort).toEqual([1]);
    expect(r.badTimes).toEqual([]);
  });
});

describe('Edge values in the project file', () => {
  const base = createProject('general');
  const load = (cues: unknown[]) => parseProject(JSON.stringify({ ...JSON.parse(serializeProject(base)), cues }), 'general');

  it('Negative times become 0; an end before the start is moved to the start', () => {
    const p = load([{ id: 'a', start: -100, end: -50, text: 'x', tr: '' }, { id: 'b', start: 2000, end: 1000, text: 'y', tr: '' }]);
    expect(p.cues.map((c) => [c.start, c.end])).toEqual([[0, 0], [2000, 2000]]);
  });

  it('Duplicate line ids get new ids (so edits and undo do not hit the wrong line)', () => {
    const p = load([{ id: 'a', start: 0, end: 1, text: 'x', tr: '' }, { id: 'a', start: 5, end: 6, text: 'y', tr: '' }]);
    expect(new Set(p.cues.map((c) => c.id)).size).toBe(2);
    expect(p.cues[0].id).toBe('a');
  });

  it('Notes are limited to 2000 characters', () => {
    const p = load([{ id: 'a', start: 0, end: 1, text: 'x', tr: '', note: 'n'.repeat(2001) }]);
    expect(p.cues[0].note).toHaveLength(2000);
  });
});

describe('Special lines inside .srt text', () => {
  it('"-->" inside text stays as text', () => {
    const back = parseSrt(buildSrt([{ start: 0, end: 1000, text: '--> 이쪽으로\n가자' }]));
    expect(back.map((c) => c.text)).toEqual(['--> 이쪽으로\n가자']);
  });
  it('Blank lines inside text collapse so a subtitle is not cut in half', () => {
    const out = buildSrt([{ start: 0, end: 1000, text: '첫 줄\n\n\n둘째 줄' }, { start: 2000, end: 3000, text: '다음' }]);
    expect(parseSrt(out).map((c) => c.text)).toEqual(['첫 줄\n둘째 줄', '다음']);
  });
});
