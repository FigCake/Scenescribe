import { describe, expect, it } from 'vitest';
import { buildSrt, formatSrtTime, parseSrt, parseSrtTime } from './srt';
import { createProject, parseProject, serializeProject } from './project';

describe('srt', () => {
  it('parses and formats times', () => {
    expect(parseSrtTime('01:02:03,456')).toBe(3723456);
    expect(parseSrtTime('00:00:01.5')).toBe(1500);
    expect(formatSrtTime(3723456)).toBe('01:02:03,456');
  });

  it('parses CRLF, BOM, missing numbers and multi-line text', () => {
    const src = '﻿1\r\n00:00:01,000 --> 00:00:02,500\r\nLine A\r\nLine B\r\n\r\n00:00:03.000 --> 00:00:04.000\r\nNext\r\n';
    const cues = parseSrt(src);
    expect(cues).toHaveLength(2);
    expect(cues[0]).toMatchObject({ start: 1000, end: 2500, text: 'Line A\nLine B' });
    expect(cues[1]).toMatchObject({ start: 3000, end: 4000, text: 'Next' });
  });

  it('round-trips', () => {
    const cues = parseSrt('1\n00:00:01,000 --> 00:00:02,000\nA\n\n2\n00:00:03,000 --> 00:00:04,000\nB\n');
    expect(parseSrt(buildSrt(cues)).map((c) => c.text)).toEqual(['A', 'B']);
  });
});

describe('project', () => {
  it('round-trips and fills missing fields', () => {
    const p = createProject('G');
    p.prompts.work = 'W';
    p.cues.push({ id: 'x', start: 1, end: 2, text: 't', tr: '' });
    const back = parseProject(serializeProject(p), 'fallback');
    expect(back.prompts).toEqual({ general: 'G', work: 'W', characters: '', notes: '' });
    expect(back.cues[0].id).toBe('x');
    expect(JSON.parse(serializeProject(p)).format).toBe('scenescribe-project');
    const partial = parseProject('{"format":"scenescribe-project","version":1}', 'F');
    expect(partial.prompts.general).toBe('F');
    expect(partial.cues).toEqual([]);
  });

  it('rejects other files with a helpful message', () => {
    expect(() => parseProject('not json', 'G')).toThrow(/project/);
    expect(() => parseProject('{"a":1}', 'G')).toThrow(/\.scenescribe/);
    expect(() => parseProject('{"format":"scenescribe-project","version":99}', 'G')).toThrow(/update/);
  });
});

describe('formatting tags', () => {
  it('drops styling but keeps other angle brackets', () => {
    const cue = (body: string) => parseSrt(`1\n00:00:01,000 --> 00:00:02,000\n${body}\n`)[0].text;
    expect(cue('<i>Hello</i> <font face="Arial" color="#fff">there</font>')).toBe('Hello there');
    expect(cue('{\\an8}<b>Up here</b>')).toBe('Up here');
    expect(cue('a < b and <unknown> {x}')).toBe('a < b and <unknown> {x}');
  });
});

import { formatDuration, parseClock } from './format';
describe('format', () => {
  it('formats and parses clock times', () => {
    expect(formatDuration(6_130_520)).toBe('1:42:11');
    expect(formatDuration(65_000)).toBe('1:05');
    expect(parseClock('1:02:03')).toBe(3_723_000);
    expect(parseClock('75')).toBe(75_000);
    expect(parseClock('1:x')).toBeNull();
  });
});

import { mediaTitle } from './paths';
describe('mediaTitle', () => {
  it('uses the parent folder for DVD', () => {
    expect(mediaTitle('C:\\Movies\\Film A\\VIDEO_TS', 'dvd')).toBe('Film A');
    expect(mediaTitle('/m/Film A/clip.mkv', 'video')).toBe('clip');
  });
});
