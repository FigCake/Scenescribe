import { describe, expect, it } from 'vitest';
import { alignById, alignByTime, sameText, wordDiff } from './compare';
import type { Cue } from './project';

const c = (id: string, start: number, end: number, text: string, tr = ''): Cue => ({ id, start, end, text, tr }) as Cue;

describe('Comparing with another version', () => {
  it('Matches lines by time, joining split lines and listing lines only the other file has', () => {
    const mine = [c('a', 0, 2000, 'x', 'Hello there.'), c('b', 2000, 4000, 'y', 'How are you?'), c('d', 9000, 9500, 'z', 'Bye.')];
    const other = [c('1', 100, 1900, 'Hello there!'), c('2', 2000, 3000, 'How are'), c('3', 3000, 3900, 'you?'), c('4', 6000, 7000, 'Extra line.')];
    expect(alignByTime(mine, other, 'tr')).toEqual([
      { index: 0, start: 0, end: 2000, mine: 'Hello there.', other: 'Hello there!' },
      { index: 1, start: 2000, end: 4000, mine: 'How are you?', other: 'How are\nyou?' },
      { index: null, start: 6000, end: 7000, mine: '', other: 'Extra line.' },
      { index: 2, start: 9000, end: 9500, mine: 'Bye.', other: '' },
    ]);
  });

  it('Matches a backup by line, including deleted and new lines', () => {
    const mine = [c('a', 0, 1000, 's1', 'One'), c('n', 1000, 2000, 's2', 'New')];
    const backup = [c('a', 0, 1000, 's1', 'Uno'), c('gone', 3000, 4000, 's3', 'Deleted')];
    expect(alignById(mine, backup, 'tr')).toEqual([
      { index: 0, start: 0, end: 1000, mine: 'One', other: 'Uno' },
      { index: 1, start: 1000, end: 2000, mine: 'New', other: '' },
      { index: null, start: 3000, end: 4000, mine: '', other: 'Deleted' },
    ]);
  });

  it('Treats line breaks and extra spaces as the same text', () => {
    expect(sameText('How are\nyou?', 'How are  you?')).toBe(true);
    expect(sameText('How are you?', 'How are you!')).toBe(false);
  });

  it('Marks changed words only', () => {
    expect(wordDiff('I saw teh cat.', 'I saw the black cat.')).toEqual([
      { text: 'I saw ', kind: 'same' },
      { text: 'teh', kind: 'del' },
      { text: 'the', kind: 'add' },
      { text: ' ', kind: 'same' },
      { text: 'black ', kind: 'add' },
      { text: 'cat.', kind: 'same' },
    ]);
    expect(wordDiff('', 'New')).toEqual([{ text: 'New', kind: 'add' }]);
  });
});
