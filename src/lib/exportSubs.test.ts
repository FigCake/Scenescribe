import { describe, expect, it } from 'vitest';
import { buildExport, checkCues, colorLine, DEFAULT_EXPORT, encodeForFile, kindInfo, suggestName } from './exportSubs';
import { parseSrt } from './srt';
import type { Character, Cue } from './project';

const ch: Character = { id: 'c1', name: '앨리스', kind: 'dialogue', color: '#ff8800', bold: true, italic: false, position: 'top', effect: 'fade' };
const cues: Cue[] = [
  { id: 'b', start: 5000, end: 7000, text: 'Second <line>', tr: '', speaker: 'c1' },
  { id: 'a', start: 1000, end: 3000, text: 'First', tr: '첫째', speaker: 'c1' },
  { id: 'c', start: 8000, end: 9000, text: '', tr: '' },
];
const p = { cues, characters: [ch] };

describe('Export', () => {
  it('Translated .srt: in time order; lines without a translation are filled with the source or left out', () => {
    const r = buildExport(p, 'tr', DEFAULT_EXPORT);
    expect(r.lines).toBe(2);
    expect(r.filled).toBe(1);
    const back = parseSrt(r.text);
    expect(back.map((c) => [c.start, c.text])).toEqual([
      [1000, '첫째'],
      [5000, 'Second <line>'],
    ]);
    const s = buildExport(p, 'tr', { ...DEFAULT_EXPORT, missing: 'skip' });
    expect([s.lines, s.skipped]).toEqual([1, 1]);
  });

  it('Source and dual subtitles', () => {
    expect(parseSrt(buildExport(p, 'src', DEFAULT_EXPORT).text).map((c) => c.text)).toEqual(['First', 'Second <line>']);
    const d = parseSrt(buildExport(p, 'dual', DEFAULT_EXPORT).text);
    expect(d[0].text).toBe('첫째\nFirst');
    expect(d[1].text).toBe('Second <line>');
    expect(parseSrt(buildExport(p, 'dual', { ...DEFAULT_EXPORT, dualTop: 'src' }).text)[0].text).toBe('First\n첫째');
  });

  it('Color .srt adds character styles as tags and escapes < > in text', () => {
    expect(colorLine('a<b> & c', ch)).toBe('{\\an8}<font color="#FF8800"><b>a‹b› & c</b></font>');
    expect(colorLine('plain', undefined)).toBe('plain');
    expect(buildExport(p, 'color', DEFAULT_EXPORT).text).toContain('<font color="#FF8800"><b>첫째</b></font>');
  });

  it('.ass includes fonts and effects', () => {
    const a = buildExport(p, 'ass', DEFAULT_EXPORT);
    expect(a.text).toContain('Style: C1,Malgun Gothic');
    expect(a.text).toContain('\\fad(250,250)}첫째');
    expect(a.lines).toBe(2);
    expect(buildExport(p, 'ass', { ...DEFAULT_EXPORT, assText: 'src' }).text).toContain('}First');
  });

  it('BOM and CRLF', () => {
    expect(encodeForFile('a\nb\n', DEFAULT_EXPORT)).toBe('﻿a\r\nb\r\n');
    expect(encodeForFile('a\r\nb', { bom: false, crlf: false })).toBe('a\nb');
  });

  it('Pre-export checks and file names', () => {
    const r = checkCues([
      { id: '1', start: 0, end: 2000, text: 'a', tr: '가' },
      { id: '2', start: 1500, end: 1800, text: 'b', tr: '' },
      { id: '3', start: 3000, end: 3000, text: 'c', tr: '다' },
    ]);
    expect(r).toEqual({ overlaps: [1], badTimes: [3], tooShort: [2], untranslated: [2] });
    expect(suggestName('영화', 'dual', 'ko', 'en')).toBe('영화.ko-en.srt');
    expect(suggestName('영화', 'src', 'ko', null)).toBe('영화.orig.srt');
    expect(suggestName('영화', 'ass', 'ko', 'en')).toBe('영화.ko.ass');
  });
});

describe('.vtt export', () => {
  it('WEBVTT header, dot milliseconds, & < > escaping, blank-line separation', () => {
    const p = { characters: [], cues: [
      { id: 'b', start: 3_723_456, end: 3_725_000, text: 'b', tr: 'Tom & <Ann>' },
      { id: 'a', start: 1000, end: 2500, text: 'a', tr: '안녕\n하세요' },
    ] };
    const r = buildExport(p, 'vtt', DEFAULT_EXPORT);
    expect(r.text).toBe('WEBVTT\n\n00:00:01.000 --> 00:00:02.500\n안녕\n하세요\n\n01:02:03.456 --> 01:02:05.000\nTom &amp; &lt;Ann&gt;\n');
    expect(r.lines).toBe(2);
    expect(kindInfo('vtt').ext).toBe('vtt');
    const gap = buildExport({ characters: [], cues: [{ id: 'g', start: 0, end: 1000, text: 'g', tr: '하나\n\n둘' }] }, 'vtt', DEFAULT_EXPORT);
    expect(gap.text).toBe('WEBVTT\n\n00:00:00.000 --> 00:00:01.000\n하나\n둘\n');
  });
});

describe('Speaker names (SDH)', () => {
  it('Adds (Name) only when the speaker changes, and not for source subtitles or non-dialogue characters', () => {
    const chars: Character[] = [
      { ...ch, id: 'm', name: '파올로', kind: 'dialogue' },
      { ...ch, id: 's', name: '줄리아', kind: 'dialogue' },
      { ...ch, id: 'n', name: '해설', kind: 'narration' },
    ];
    const c = (id: string, start: number, speaker?: string): Cue => ({ id, start, end: start + 900, text: `src ${id}`, tr: `tr ${id}`, ...(speaker ? { speaker } : {}) });
    const p = { characters: chars, cues: [c('1', 0, 'm'), c('2', 1000, 'm'), c('3', 2000, 's'), c('4', 3000), c('5', 4000, 'n'), c('6', 5000, 'm')] };
    const o = { ...DEFAULT_EXPORT, speakerNames: true };
    const texts = parseSrt(buildExport(p, 'tr', o).text).map((x) => x.text);
    expect(texts).toEqual(['(파올로) tr 1', 'tr 2', '(줄리아) tr 3', 'tr 4', 'tr 5', '(파올로) tr 6']);
    expect(parseSrt(buildExport(p, 'src', o).text)[0].text).toBe('src 1');
    expect(parseSrt(buildExport(p, 'tr', DEFAULT_EXPORT).text)[0].text).toBe('tr 1');
  });
});
