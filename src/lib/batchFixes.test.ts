import { describe, expect, it } from 'vitest';
import { applyFixes, fixHits, fixKey, learnFixes, looksLikeSpellingFix } from './batchFixes';
import { parseProject, serializeProject, createProject, type Cue } from './project';

const cue = (id: string, text: string, heard?: string, tr = ''): Cue => ({ id, start: 0, end: 1000, text, tr, ...(heard !== undefined ? { heard } : {}) });

describe('Learning corrections', () => {
  it('Collects short spans that differ from the transcribed source', () => {
    const cues = [cue('1', 'Hello Jaehyun.', 'Hello Jay Hyun.'), cue('2', 'Same text', 'Same text'), cue('3', 'No heard')];
    expect(learnFixes(cues, [], [])).toEqual([{ from: 'Jay Hyun', to: 'Jaehyun' }]);
  });

  it('Merges the same fix across lines and drops words fixed in different ways', () => {
    const cues = [
      cue('1', 'Hi Jaehyun', 'Hi Jay Hyun'),
      cue('2', 'Bye Jaehyun', 'Bye Jay Hyun'),
      cue('3', 'Go Minsoo now', 'Go Min Su now'),
      cue('4', 'Go Minsu now', 'Go Min Su now'),
    ];
    expect(learnFixes(cues, [], [])).toEqual([{ from: 'Jay Hyun', to: 'Jaehyun' }]);
  });

  it('Skips fixes already in the rules or already asked, and fixes that are too long', () => {
    const cues = [cue('1', 'Hi Jaehyun', 'Hi Jay Hyun'), cue('2', 'Go Minsoo', 'Go Min Su'), cue('3', 'これは新しい文です', 'これは古い文章でございますよねえ本当にそう思いますわたくしもそうですけれどもね')];
    expect(learnFixes(cues, [{ from: 'Jay Hyun', to: 'Jaehyun' }], [])).toEqual([{ from: 'Min Su', to: 'Minsoo' }]);
    expect(learnFixes(cues, [], [fixKey({ from: 'Min Su', to: 'Minsoo' })])).toEqual([{ from: 'Jay Hyun', to: 'Jaehyun' }]);
  });

  it('Picks up only further fixes on top of known rules', () => {
    const cues = [cue('1', 'Hi Jaehyun now', 'Hi Jay Hyun today')];
    expect(learnFixes(cues, [{ from: 'Jay Hyun', to: 'Jaehyun' }], [])).toEqual([{ from: 'today', to: 'now' }]);
    expect(learnFixes([cue('1', 'Hi Jaehyun', 'Hi Jay Hyun')], [{ from: 'Jay Hyun', to: 'Jaehyun' }], [])).toEqual([]);
  });

  it('Applies to other lines and counts lines that had a translation', () => {
    const cues = [cue('1', 'Jay Hyun is here', undefined, '재현이 왔다'), cue('2', 'Call Jay Hyun.'), cue('3', 'Nothing')];
    const fix = { from: 'Jay Hyun', to: 'Jaehyun' };
    expect(fixHits(cues, fix)).toBe(2);
    const r = applyFixes(cues, [fix]);
    expect(r.lines).toBe(2);
    expect(r.translated).toBe(1);
    expect(r.cues.map((c) => c.text)).toEqual(['Jaehyun is here', 'Call Jaehyun.', 'Nothing']);
    expect(r.cues[2]).toBe(cues[2]);
    expect(applyFixes(cues, []).cues).toBe(cues);
  });

  it('The transcribed source and asked list are kept in the project file', () => {
    const p = { ...createProject('x'), cues: [cue('1', 'Hi Jaehyun', 'Hi Jay Hyun')], fixesAsked: ['Jay Hyun→Jaehyun'] };
    const back = parseProject(serializeProject(p), 'x');
    expect(back.cues[0].heard).toBe('Hi Jay Hyun');
    expect(back.fixesAsked).toEqual(['Jay Hyun→Jaehyun']);
    expect(parseProject(JSON.stringify({ ...JSON.parse(serializeProject(p)), fixesAsked: 'bad' }), 'x').fixesAsked).toEqual([]);
  });

  it('Tells spelling fixes from rewording', () => {
    expect(looksLikeSpellingFix({ from: 'Jay Hyun', to: 'Jaehyun' })).toBe(true);
    expect(looksLikeSpellingFix({ from: 'Recognized', to: 'Recognised' })).toBe(true);
    expect(looksLikeSpellingFix({ from: 'their', to: 'there' })).toBe(true);
    expect(looksLikeSpellingFix({ from: 'ice cream', to: 'I scream' })).toBe(true);
    expect(looksLikeSpellingFix({ from: "don't know", to: 'have no idea' })).toBe(false);
    expect(looksLikeSpellingFix({ from: 'line', to: 'row' })).toBe(false);
  });
});

describe('Applying spelling rules (fast, same result)', () => {
  it('Applying the same rules twice gives the same result, and words with $ are inserted as is', () => {
    const fix = { from: 'Jay', to: 'J$&y' };
    const cues = [cue('1', 'Jay and Jay'), cue('2', 'Jayden'), cue('3', 'Hi Jay')];
    expect(fixHits(cues, fix)).toBe(2);
    expect(fixHits(cues, fix)).toBe(2);
    expect(applyFixes(cues, [fix]).cues.map((c) => c.text)).toEqual(['J$&y and J$&y', 'Jayden', 'Hi J$&y']);
  });
});
