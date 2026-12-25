import { describe, expect, it } from 'vitest';
import { DEFAULT_FIND, findMatches, nearestMatch, replaceAll, replaceOne, type Match } from './find';
import type { Cue } from './project';

const cue = (text: string, tr = ''): Cue => ({ id: text, start: 0, end: 1000, text, tr });
const cues = [cue('Mr. Mason is here.', '메이슨 씨가 왔어요.'), cue('mason? MASON!', ''), cue('No one', '아무도 메이슨를')];

describe('Find', () => {
  it('Finds in source and translation, ignoring case', () => {
    const m = findMatches(cues, 'mason', DEFAULT_FIND) as Match[];
    expect(m.map((x) => [x.cue, x.field, x.start])).toEqual([
      [0, 'text', 4],
      [1, 'text', 0],
      [1, 'text', 7],
    ]);
    expect((findMatches(cues, 'mason', { ...DEFAULT_FIND, caseSensitive: true }) as Match[]).length).toBe(1);
    expect((findMatches(cues, '메이슨', { ...DEFAULT_FIND, field: 'tr' }) as Match[]).map((x) => x.cue)).toEqual([0, 2]);
  });

  it('Whole words, regex, invalid regex', () => {
    expect((findMatches([cue('one none one')], 'one', { ...DEFAULT_FIND, wholeWord: true }) as Match[]).map((x) => x.start)).toEqual([0, 9]);
    expect((findMatches([cue('메이슨은 메이슨')], '메이슨', { ...DEFAULT_FIND, wholeWord: true }) as Match[]).map((x) => x.start)).toEqual([5]);
    expect((findMatches(cues, 'm\\w+n', { ...DEFAULT_FIND, regex: true }) as Match[]).length).toBe(3);
    expect(findMatches(cues, '(', { ...DEFAULT_FIND, regex: true })).toMatch(/regular expression/);
    expect(findMatches(cues, '', DEFAULT_FIND)).toMatch(/Enter text/);
    expect(findMatches(cues, '.', DEFAULT_FIND)).toHaveLength(3);
  });

  it('Replace changes only that match', () => {
    const m = (findMatches(cues, 'mason', DEFAULT_FIND) as Match[])[2];
    const r = replaceOne(cues, m, 'mason', 'Parker', DEFAULT_FIND);
    expect(r[1].text).toBe('mason? Parker!');
    expect(r[0]).toBe(cues[0]);
  });

  it('Replace all, regex group references', () => {
    const r = replaceAll(cues, 'mason', 'Parker', DEFAULT_FIND);
    expect(r.count).toBe(3);
    expect(r.cues[1].text).toBe('Parker? Parker!');
    const g = replaceAll([cue('10:20 and 3:4')], '(\\d+):(\\d+)', '$2-$1 ($&) $$', { ...DEFAULT_FIND, regex: true });
    expect(g.cues[0].text).toBe('20-10 (10:20) $ and 4-3 (3:4) $');
    const named = replaceAll([cue('a=1')], '(?<k>\\w)=(?<v>\\d)', '$<v>=$<k>', { ...DEFAULT_FIND, regex: true });
    expect(named.cues[0].text).toBe('1=a');
    expect(replaceAll(cues, 'zzz', 'y', DEFAULT_FIND).cues).toBe(cues);
    expect(replaceAll([cue('ab')], 'a', '$1', DEFAULT_FIND).cues[0].text).toBe('$1b');
  });

  it('Nearest match from the selected line', () => {
    const m = findMatches(cues, 'mason', DEFAULT_FIND) as Match[];
    expect(nearestMatch(m, 1, 1)).toBe(1);
    expect(nearestMatch(m, 2, 1)).toBe(0);
    expect(nearestMatch(m, 0, -1)).toBe(0);
    expect(nearestMatch([], 0, 1)).toBe(-1);
  });
});
