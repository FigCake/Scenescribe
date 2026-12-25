import { describe, expect, it } from 'vitest';
import { cueIssues, glossaryMisses, issuesNote, leftoverWords } from './checks';
import type { Cue } from './project';

const cue = (text: string, tr: string): Cue => ({ id: 'x', start: 0, end: 1000, text, tr });
const glossary = [
  { source: 'Mason', target: '메이슨' },
  { source: 'Ann', target: '앤' },
  { source: 'FBI', target: 'FBI' },
];

describe('Translation checks', () => {
  it('Flags a glossary term in the source whose agreed spelling is missing in the translation', () => {
    expect(glossaryMisses(cue('Mr. Mason is here', '다시 씨가 왔어요'), glossary).map((g) => g.target)).toEqual(['메이슨']);
    expect(glossaryMisses(cue('Mr. mason is here', '메이슨 씨가 왔어요'), glossary)).toEqual([]);
    expect(glossaryMisses(cue('Anna came', '안나가 왔어'), glossary)).toEqual([]);
    expect(glossaryMisses(cue('Mason', ''), glossary)).toEqual([]);
  });

  it('Finds source words left untranslated (except abbreviations, short words and glossary spellings)', () => {
    expect(leftoverWords(cue('Where is the station?', '역은 station 어디야?'), 'ko', glossary)).toEqual(['station']);
    expect(leftoverWords(cue('Call the FBI, OK?', 'FBI 불러, OK?'), 'ko', glossary)).toEqual([]);
    expect(leftoverWords(cue('Where is it?', 'Where is it?'), 'en', glossary)).toEqual([]);
    const i = cueIssues(cue('Mason, the station', 'station으로'), glossary, 'ko');
    expect(issuesNote(i)).toBe('Glossary: Mason → 메이슨 · Left untranslated: station');
  });
});

describe('glossary terms in Japanese text', () => {
  it('are checked although words are not separated by spaces', () => {
    const cue = { id: 'a', start: 0, end: 1, text: '東京へ行く', tr: '도시로 간다' };
    expect(glossaryMisses(cue, [{ source: '東京', target: '도쿄' }])).toHaveLength(1);
    expect(glossaryMisses({ ...cue, tr: '도쿄로 간다' }, [{ source: '東京', target: '도쿄' }])).toHaveLength(0);
  });
});
