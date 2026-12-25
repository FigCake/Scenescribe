import { describe, expect, it } from 'vitest';
import { buildAltMessage, parseAlternatives } from './alternatives';
import type { Cue } from './project';

const cues: Cue[] = [
  { id: 'a', start: 0, end: 1000, text: 'Where are you going?', tr: '어디 가?' },
  { id: 'b', start: 1000, end: 3000, text: 'To the Old Harbour.', tr: '옛 항구로.' },
  { id: 'c', start: 3000, end: 4000, text: 'With whom?', tr: '' },
];

describe('Alternative translations', () => {
  it('Sends context and the current translation, and asks for 3 options for that line only', () => {
    const m = buildAltMessage(cues, 1, []);
    expect(m).toContain('[2]');
    expect(m).toContain('line [2] only');
    expect(m).toContain('Current translation (give different ones): 옛 항구로.');
    expect(m).toContain('Where are you going?');
  });

  it('Strips numbers and quotes, turns " / " into line breaks, drops duplicates and the current translation', () => {
    const r = parseAlternatives('Here you go:\n1) "옛 항구 쪽으로."\n2) 옛 항구로.\n3) [2] 항구에 가 / 옛 항구 말이야\n4) 옛 항구 쪽으로.', '옛 항구로.');
    expect(r).toEqual(['옛 항구 쪽으로.', '항구에 가\n옛 항구 말이야']);
  });
});
