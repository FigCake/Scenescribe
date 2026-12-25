import { describe, expect, it } from 'vitest';
import { defaultLineTypes, italicKinds, lineKind, lyricLine, musicInfoText, sanitizeLineTypes, translatesKind } from './lineKinds';
import { buildBatchMessage } from './batch';
import { buildExport, DEFAULT_EXPORT } from './exportSubs';
import { buildAss } from './ass';
import { buildSystemPrompt } from './prompts';
import { createProject, parseProject, serializeProject, type Character, type Cue } from './project';
import { gapAround } from './syncMath';
import { parseRange } from './timecode';

const ch = (id: string, kind: Character['kind'], italic = false): Character => ({ id, name: id, kind, color: '#FFFFFF', bold: false, italic, position: 'bottom', effect: 'none' });
const cue = (id: string, text: string, extra: Partial<Cue> = {}): Cue => ({ id, start: 0, end: 1000, text, tr: '', ...extra });

describe('Line types', () => {
  it('Line setting → speaker type → ♪ lines are lyrics → dialogue', () => {
    const chars = [ch('N', 'narration'), ch('A', 'dialogue')];
    expect(lineKind(cue('1', 'Hi', { kind: 'thought', speaker: 'N' }), chars)).toBe('thought');
    expect(lineKind(cue('2', 'Once upon a time', { speaker: 'N' }), chars)).toBe('narration');
    expect(lineKind(cue('3', '♪ La la la la ♪', { speaker: 'A' }), chars)).toBe('song');
    expect(lineKind(cue('4', 'Hello', { speaker: 'A' }), chars)).toBe('dialogue');
    expect(lineKind(cue('5', '♪ hum ♪', { kind: 'dialogue' }), chars)).toBe('dialogue');
  });

  it('Sends the type after the speaker to the AI, and the prompt explains how to translate each type', () => {
    const cues = [cue('a', 'Why did I say that?', { kind: 'thought', speaker: 'A' }), cue('b', '♪ La la ♪'), cue('c', 'Artist - Title', { kind: 'music' }), cue('d', 'Hello')];
    const msg = buildBatchMessage(cues, [0, 1, 2, 3], [ch('A', 'dialogue')]);
    expect(msg).toContain('[1] 「A」 {thought} Why did I say that?');
    expect(msg).toContain('[2] {lyrics} ♪ La la ♪');
    expect(msg).toContain('[3] {music info} Artist - Title');
    expect(msg).toContain('[4] Hello');
    const sys = buildSystemPrompt(createProject('G'));
    for (const tag of ['{thought}', '{monologue}', '{narration}', '{commentary}', '{on-screen}', '{lyrics}', '{music info}']) expect(sys).toContain(tag);
  });

  it('Inner thoughts and monologue are italic on export (unless turned off)', () => {
    const p = { characters: [ch('A', 'dialogue')], cues: [cue('a', 'src', { tr: '왜 그랬지?', kind: 'thought', speaker: 'A' }), { ...cue('b', 'x', { tr: '안녕', start: 2000, end: 3000 }) }] };
    expect(buildExport(p, 'tr', DEFAULT_EXPORT).text).toContain('<i>왜 그랬지?</i>');
    expect(buildExport(p, 'tr', DEFAULT_EXPORT).text).not.toContain('<i>안녕');
    expect(buildExport(p, 'vtt', DEFAULT_EXPORT).text).toContain('<i>왜 그랬지?</i>');
    expect(buildExport(p, 'color', DEFAULT_EXPORT).text).toContain('<i>왜 그랬지?</i>');
    expect(buildExport(p, 'dual', DEFAULT_EXPORT).text).toContain('<i>왜 그랬지?</i>\n<i>src</i>');
    expect(buildAss(p, { text: 'tr' })).toContain('{\\i1}왜 그랬지?');
    expect(buildAss({ ...p, characters: [ch('A', 'dialogue', true)] }, { text: 'tr' })).not.toContain('{\\i1}');
  });

  it('Line type settings: disabled types become dialogue; italics, translation and AI instructions per type', () => {
    const lt = defaultLineTypes();
    lt.kinds.thought.use = false;
    lt.kinds.narration.italic = true;
    lt.kinds.song.translate = false;
    lt.kinds.commentary.guide = 'Shout like a sports caster.';
    lt.autoLyrics = false;
    const chars = [ch('N', 'narration')];
    expect(lineKind(cue('1', 'x', { kind: 'thought' }), chars, lt)).toBe('dialogue');
    expect(lineKind(cue('2', '♪ la ♪'), chars, lt)).toBe('dialogue');
    expect(lineKind(cue('3', 'x', { kind: 'song' }), chars, lt)).toBe('song');
    expect([...italicKinds(lt)].sort()).toEqual(['monologue', 'narration']);
    expect(translatesKind('song', lt)).toBe(false);
    const p = { characters: chars, lineTypes: lt, cues: [cue('a', 'src', { tr: '내레이션', speaker: 'N' }), cue('b', 'x', { tr: '생각', kind: 'thought', start: 2000, end: 3000 })] };
    const out = buildExport(p, 'tr', DEFAULT_EXPORT).text;
    expect(out).toContain('<i>내레이션</i>');
    expect(out).not.toContain('<i>생각');
    const sys = buildSystemPrompt({ ...createProject('G'), lineTypes: lt });
    expect(sys).toContain('{commentary}: Shout like a sports caster.');
    expect(sys).not.toContain('{thought}');
    expect(sys).not.toContain('{lyrics}');
    const proj = { ...createProject('G'), lineTypes: lt };
    expect(parseProject(serializeProject(proj), 'G').lineTypes).toEqual(lt);
    expect(sanitizeLineTypes({ kinds: { song: { use: 'yes' } } }).kinds.song.use).toBe(true);
  });

  it('Line types are saved and read back (unknown values are dropped)', () => {
    const p = createProject('G');
    p.cues = [cue('a', 'x', { kind: 'monologue' }), { ...cue('b', 'y'), kind: 'weird' as never }];
    const back = parseProject(serializeProject(p), 'G');
    expect(back.cues[0].kind).toBe('monologue');
    expect(back.cues[1].kind).toBeUndefined();
  });

  it('Lyric sections and music info text', () => {
    const cues = [cue('a', 'A', { start: 1000, end: 2000 }), cue('b', 'B', { start: 10_000, end: 11_000 })];
    expect(gapAround(cues, 5000)).toEqual([2000, 10_000]);
    expect(gapAround(cues, 1500)).toEqual([2000, 10_000]);
    expect(gapAround(cues, 12_000, 60_000)).toEqual([11_000, 60_000]);
    expect(parseRange('0:00:02.000 - 0:00:10.0')).toEqual([2000, 10_000]);
    expect(parseRange('10 - 2')).toBeNull();
    expect(lyricLine('♪ La la la la')).toBe('♪ La la la la ♪');
    expect(lyricLine('  ')).toBe('');
    expect(musicInfoText('Artist - Title')).toBe('♪ Artist - Title ♪');
    expect(musicInfoText('♪ Artist - X ♪')).toBe('♪ Artist - X ♪');
  });
});

import { checksFor } from './lineKinds';
import { cueIssues } from './checks';
describe('Line types and checks', () => {
  it('Types that are not translated skip the leftover and glossary checks, and music info skips the leftover check', () => {
    const lt = defaultLineTypes();
    lt.kinds.song.translate = false;
    const gl = [{ source: 'moon', target: '달' }];
    const song = cue('s', '♪ The bread is on the table ♪', { tr: '♪ The bread is on the table ♪' });
    expect(checksFor('song', lt)).toEqual({ leftover: false, glossary: false });
    expect(cueIssues(song, gl as never, 'ko', checksFor('song', lt))).toEqual({ glossary: [], leftover: [] });
    expect(cueIssues(song, gl as never, 'ko').leftover.length).toBeGreaterThan(0);
    const music = cue('m', '♪ Artist - Title ♪', { tr: '♪ 가수 - 제목 ♪', kind: 'music' });
    expect(cueIssues(music, [], 'ko', checksFor('music', lt)).leftover).toEqual([]);
    expect(checksFor('dialogue', lt)).toEqual({ leftover: true, glossary: true });
  });
});
