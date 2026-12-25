import { describe, expect, it } from 'vitest';
import {
  addEpisode,
  applyRules,
  buildAsrHints,
  mishearingSuggestions,
  parseSeriesFile,
  phraseDiff,
  relativeTo,
  removeEpisode,
  resolveFrom,
  serializeSeriesFile,
  sharedChanged,
  withShared,
} from './seriesFile';
import { createProject, type Cue } from './project';
import { serializeSeries } from './series';

describe('Series file', () => {
  it('Writes and reads shared items and the episode list, and reads version 1 (project settings export)', () => {
    const p = {
      ...createProject('G'),
      recognitionHints: 'John',
      spellingRules: [{ from: 'Jon', to: 'John' }],
      registerNotes: ['@ A → B: 반말'],
      translationStyle: 'faithful' as const,
      cues: [{ id: 'x', start: 0, end: 1, text: 'secret', tr: '' }],
    };
    const text = serializeSeriesFile('드라마', p, [{ file: 'ep1.scenescribe', title: '1화' }]);
    expect(text).not.toContain('secret');
    const s = parseSeriesFile(text, 'fallback');
    expect(s).toMatchObject({
      title: '드라마',
      recognitionHints: 'John',
      spellingRules: [{ from: 'Jon', to: 'John' }],
      registerNotes: ['@ A → B: 반말'],
      translationStyle: 'faithful',
      episodes: [{ file: 'ep1.scenescribe', title: '1화' }],
    });
    const v1 = parseSeriesFile(serializeSeries(p, '옛 시리즈'), 'fallback');
    expect(v1.title).toBe('옛 시리즈');
    expect(v1.episodes).toEqual([]);
    expect(() => parseSeriesFile('{"format":"x"}', '')).toThrow();
  });

  it('Applying to a project and detecting changes', () => {
    const a = createProject('G');
    const b = withShared(a, { ...a, recognitionHints: 'Marco' });
    expect(b.recognitionHints).toBe('Marco');
    expect(sharedChanged(a, b)).toBe(true);
    expect(sharedChanged(a, { ...a, cues: [] })).toBe(false);
  });

  it('Episode paths: relative under the same folder, on Windows and Mac', () => {
    expect(relativeTo('C:\\드라마\\시리즈.scenescribe-series', 'C:\\드라마\\1화\\ep1.scenescribe')).toBe('1화\\ep1.scenescribe');
    expect(resolveFrom('C:\\드라마\\시리즈.scenescribe-series', '1화\\ep1.scenescribe')).toBe('C:\\드라마\\1화\\ep1.scenescribe');
    expect(relativeTo('/v/s.scenescribe-series', '/other/ep.scenescribe')).toBe('/other/ep.scenescribe');
    expect(resolveFrom('/v/s.scenescribe-series', 'a/ep.scenescribe')).toBe('/v/a/ep.scenescribe');
    let list = addEpisode([], '/v/s.scenescribe-series', '/v/ep1.scenescribe', '1화');
    list = addEpisode(list, '/v/s.scenescribe-series', '/v/ep1.scenescribe', '1화');
    expect(list).toEqual([{ file: 'ep1.scenescribe', title: '1화' }]);
    expect(removeEpisode(list, '/v/s.scenescribe-series', '/v/ep1.scenescribe')).toEqual([]);
  });

  it('Transcription hints: recognition hints + spelling rules + glossary sources, without duplicates, within the length limit', () => {
    const p = {
      recognitionHints: 'Marco, john',
      spellingRules: [
        { from: 'Jon', to: 'John' },
        { from: 'Ana', to: 'Anna' },
      ],
      glossary: [{ source: 'Trastevere', target: '트라스테베레' }],
    };
    expect(buildAsrHints(p)).toBe('Marco, john, Anna, Trastevere');
    expect(buildAsrHints(p, 15)).toBe('Marco, john');
  });

  it('Applies spelling rules (keeping check marks) and suggests fixes from earlier episodes', () => {
    const cues: Cue[] = [
      { id: 'a', start: 0, end: 1, text: 'Hi Jon', tr: '', flag: 'uncertain' },
      { id: 'b', start: 1, end: 2, text: 'the bear market', tr: '' },
      { id: 'c', start: 2, end: 3, text: 'Jonathan', tr: '' },
    ];
    const r = applyRules(cues, [{ from: 'Jon', to: 'John' }]);
    expect(r.lines).toBe(1);
    expect(r.cues[0]).toMatchObject({ text: 'Hi John', flag: 'uncertain' });
    expect(r.cues[2].text).toBe('Jonathan');
    const m = mishearingSuggestions(cues, [{ from: 'bear market', to: 'beer market' }]);
    expect(m.get('b')).toMatchObject({ kind: 'misheard', fix: 'the beer market' });
    expect(m.has('a')).toBe(false);
  });

  it('Finding corrections: only the short changed parts', () => {
    expect(phraseDiff('the bear market is up', 'the beer market is up')).toEqual({ from: 'bear', to: 'beer' });
    expect(phraseDiff('Ciao Marko!', 'Ciao Marco!')).toEqual({ from: 'Marko', to: 'Marco' });
    expect(phraseDiff('a b c d e f', 'x y z w v u')).toBeNull();
    expect(phraseDiff('same', 'same')).toBeNull();
  });
});
