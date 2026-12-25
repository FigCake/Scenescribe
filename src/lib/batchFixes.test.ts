import { describe, expect, it } from 'vitest';
import { applyFixes, fixHits, fixKey, learnFixes, looksLikeSpellingFix } from './batchFixes';
import { parseProject, serializeProject, createProject, type Cue } from './project';

const cue = (id: string, text: string, heard?: string, tr = ''): Cue => ({ id, start: 0, end: 1000, text, tr, ...(heard !== undefined ? { heard } : {}) });

describe('Learning corrections', () => {
  it('Collects short spans that differ from the transcribed source', () => {
    const cues = [cue('1', 'Hello Joanna.', 'Hello Jo Anna.'), cue('2', 'Same text', 'Same text'), cue('3', 'No heard')];
    expect(learnFixes(cues, [], [])).toEqual([{ from: 'Jo Anna', to: 'Joanna' }]);
  });

  it('Merges the same fix across lines and drops words fixed in different ways', () => {
    const cues = [
      cue('1', 'Hi Joanna', 'Hi Jo Anna'),
      cue('2', 'Bye Joanna', 'Bye Jo Anna'),
      cue('3', 'Go Marianne now', 'Go Mary Ann now'),
      cue('4', 'Go Maryann now', 'Go Mary Ann now'),
    ];
    expect(learnFixes(cues, [], [])).toEqual([{ from: 'Jo Anna', to: 'Joanna' }]);
  });

  it('Skips fixes already in the rules or already asked, and fixes that are too long', () => {
    const cues = [cue('1', 'Hi Joanna', 'Hi Jo Anna'), cue('2', 'Go Marianne', 'Go Mary Ann'), cue('3', 'これは新しい文です', 'これは古い文章でございますよねえ本当にそう思いますわたくしもそうですけれどもね')];
    expect(learnFixes(cues, [{ from: 'Jo Anna', to: 'Joanna' }], [])).toEqual([{ from: 'Mary Ann', to: 'Marianne' }]);
    expect(learnFixes(cues, [], [fixKey({ from: 'Mary Ann', to: 'Marianne' })])).toEqual([{ from: 'Jo Anna', to: 'Joanna' }]);
  });

  it('Picks up only further fixes on top of known rules', () => {
    const cues = [cue('1', 'Hi Joanna now', 'Hi Jo Anna today')];
    expect(learnFixes(cues, [{ from: 'Jo Anna', to: 'Joanna' }], [])).toEqual([{ from: 'today', to: 'now' }]);
    expect(learnFixes([cue('1', 'Hi Joanna', 'Hi Jo Anna')], [{ from: 'Jo Anna', to: 'Joanna' }], [])).toEqual([]);
  });

  it('Applies to other lines and counts lines that had a translation', () => {
    const cues = [cue('1', 'Jo Anna is here', undefined, '조안나가 왔다'), cue('2', 'Call Jo Anna.'), cue('3', 'Nothing')];
    const fix = { from: 'Jo Anna', to: 'Joanna' };
    expect(fixHits(cues, fix)).toBe(2);
    const r = applyFixes(cues, [fix]);
    expect(r.lines).toBe(2);
    expect(r.translated).toBe(1);
    expect(r.cues.map((c) => c.text)).toEqual(['Joanna is here', 'Call Joanna.', 'Nothing']);
    expect(r.cues[2]).toBe(cues[2]);
    expect(applyFixes(cues, []).cues).toBe(cues);
  });

  it('The transcribed source and asked list are kept in the project file', () => {
    const p = { ...createProject('x'), cues: [cue('1', 'Hi Joanna', 'Hi Jo Anna')], fixesAsked: ['Jo Anna→Joanna'] };
    const back = parseProject(serializeProject(p), 'x');
    expect(back.cues[0].heard).toBe('Hi Jo Anna');
    expect(back.fixesAsked).toEqual(['Jo Anna→Joanna']);
    expect(parseProject(JSON.stringify({ ...JSON.parse(serializeProject(p)), fixesAsked: 'bad' }), 'x').fixesAsked).toEqual([]);
  });

  it('Tells spelling fixes from rewording', () => {
    expect(looksLikeSpellingFix({ from: 'Jo Anna', to: 'Joanna' })).toBe(true);
    expect(looksLikeSpellingFix({ from: 'Recognized', to: 'Recognised' })).toBe(true);
    expect(looksLikeSpellingFix({ from: 'their', to: 'there' })).toBe(true);
    expect(looksLikeSpellingFix({ from: 'ice cream', to: 'I scream' })).toBe(true);
    expect(looksLikeSpellingFix({ from: "don't know", to: 'have no idea' })).toBe(false);
    expect(looksLikeSpellingFix({ from: 'line', to: 'row' })).toBe(false);
  });
});

describe('Applying spelling rules (fast, same result)', () => {
  it('Applying the same rules twice gives the same result, and words with $ are inserted as is', () => {
    const fix = { from: 'Jon', to: 'J$&n' };
    const cues = [cue('1', 'Jon and Jon'), cue('2', 'Jonathan'), cue('3', 'Hi Jon')];
    expect(fixHits(cues, fix)).toBe(2);
    expect(fixHits(cues, fix)).toBe(2);
    expect(applyFixes(cues, [fix]).cues.map((c) => c.text)).toEqual(['J$&n and J$&n', 'Jonathan', 'Hi J$&n']);
  });
});
