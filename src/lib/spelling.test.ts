import { describe, expect, it } from 'vitest';
import { knownWords, missesFor, spellingNote, type SpellResults } from './spelling';

const results: SpellResults = {
  lang: 'en',
  byText: {
    'Teh Mason house.': [
      { word: 'Teh', suggestions: ['The', 'Tea'], repeated: false },
      { word: 'Mason', suggestions: ['Mast'], repeated: false },
    ],
    'It is is fine.': [{ word: 'is', suggestions: [], repeated: true }],
  },
};

describe('Spelling marks', () => {
  it('Skips names from the glossary and character list but keeps repeated words', () => {
    const known = knownWords([{ source: 'Mason', target: 'Mr. Mason', note: '' } as never], [{ name: 'Is' } as never]);
    expect(missesFor('Teh Mason house.', results, 'en', known).map((m) => m.word)).toEqual(['Teh']);
    expect(missesFor('It is is fine.', results, 'en', known)).toHaveLength(1);
  });

  it('Shows nothing for another language, unchecked text or no results', () => {
    expect(missesFor('Teh Mason house.', results, 'fr', new Set())).toEqual([]);
    expect(missesFor('New line.', results, 'en', new Set())).toEqual([]);
    expect(missesFor('Teh Mason house.', null, 'en', new Set())).toEqual([]);
  });

  it('Explains each mark with suggestions', () => {
    expect(spellingNote(results.byText['Teh Mason house.'].slice(0, 1))).toBe('Possible typo: Teh → The, Tea');
    expect(spellingNote(results.byText['It is is fine.'])).toBe('Repeated word: is');
  });
});
