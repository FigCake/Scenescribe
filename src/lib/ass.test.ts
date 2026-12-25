import { describe, expect, it } from 'vitest';
import { applyEffect, assColor, assEscape, assTime, buildAss } from './ass';
import type { Character } from './project';

describe('ass', () => {
  it('converts colors, times and escapes', () => {
    expect(assColor('#009246')).toBe('&H00469200');
    expect(assTime(3_723_456)).toBe('1:02:03.46');
    expect(assEscape('a{b}\nc')).toBe('a｛b｝\\Nc');
    expect(assEscape('C:\\new')).toBe('C:\\\u200Bnew');
  });

  it('builds styles per character and picks effects', () => {
    const anna: Character = { id: 'a', name: 'Anna, Jr', kind: 'dialogue', color: '#CE2B37', bold: true, italic: false, position: 'top', effect: 'fade' };
    const ass = buildAss(
      {
        characters: [anna],
        cues: [
          { id: '1', start: 1000, end: 3000, text: 'Hello', tr: '안녕', speaker: 'a' },
          { id: '2', start: 4000, end: 5000, text: 'Bye', tr: '', effect: 'glow' },
          { id: '3', start: 6000, end: 7000, text: '  ', tr: '' },
        ],
      },
      { text: 'tr' },
    );
    expect(ass).toContain('Style: C1,Pretendard,64,&H00372BCE,&H00372BCE,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,3,1,8,');
    expect(ass).toContain('Dialogue: 0,0:00:01.00,0:00:03.00,C1,Anna  Jr,0,0,0,,{\\fad(250,250)}안녕');
    expect(ass).toMatch(/Dialogue: 0,0:00:04.00,0:00:05.00,Default,,0,0,0,,\{\\blur8/);
    expect(ass.match(/^Dialogue:/gm)?.length).toBe(2);
  });

  it('makes per-character effects', () => {
    const tw = applyEffect('typewriter', 'abc', 2000, false, '#FFFFFF');
    expect(tw.match(/\\alpha&HFF&/g)?.length).toBe(3);
    const sc = applyEffect('scatter', 'ab', 1000, false, '#FFFFFF');
    expect(sc).toContain('\\t(600,1000,');
  });
});
