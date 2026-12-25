import { describe, expect, it } from 'vitest';
import { buildMemory, memoryKey, memoryMatches } from './memory';
import type { Cue } from './project';

const cue = (id: string, text: string, tr = ''): Cue => ({ id, start: 0, end: 1000, text, tr });

describe('Translation memory', () => {
  it('Key ignores case, spacing, quotes, dashes and a final period, but keeps question marks', () => {
    expect(memoryKey('  - "Thank  you." ')).toBe('thank you');
    expect(memoryKey('Thank you…')).toBe('thank you');
    expect(memoryKey('Thank you?')).toBe('thank you?');
  });

  it('Remembers the most used translation, and nothing on a tie', () => {
    const m = buildMemory([
      { text: 'Thank you.', tr: '고마워.' },
      { text: 'thank you', tr: '고마워.' },
      { text: 'Thank you.', tr: '감사합니다.' },
      { text: 'Yes.', tr: '네.' },
      { text: 'Yes.', tr: '응.' },
      { text: 'A', tr: '에이' },
    ]);
    expect(m.get('thank you')).toEqual({ tr: '고마워.', count: 2 });
    expect(m.has('yes')).toBe(false);
    expect(m.has('a')).toBe(false);
  });

  it('Fills only lines without a translation', () => {
    const m = buildMemory([{ text: 'Where are you going?', tr: '어디 가?' }]);
    const r = memoryMatches([cue('1', 'Where are you going?'), cue('2', 'where are you going?', '이미 번역'), cue('3', 'Where are you going')], m);
    expect([...r]).toEqual([['1', '어디 가?']]);
  });
});
