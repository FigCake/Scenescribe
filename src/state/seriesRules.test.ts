import { describe, expect, it } from 'vitest';
import { createProject } from '../lib/project';
import { get, set } from './store';
import { resetHistory } from './edit';
import { applySeriesRulesAfterTranscribe } from './seriesRules';

const cues = [
  { id: 'a', start: 0, end: 1, text: 'Hey Jon', tr: '' },
  { id: 'b', start: 1, end: 2, text: 'the bear market', tr: '' },
];

describe('Series: right after transcription', () => {
  it('Applies spelling rules right away and suggests fixes from earlier episodes', () => {
    set({ project: { ...createProject(''), seriesPath: '/s/a.scenescribe-series', spellingRules: [{ from: 'Jon', to: 'John' }], mishearings: [{ from: 'bear', to: 'beer' }], cues } });
    resetHistory();
    const note = applySeriesRulesAfterTranscribe();
    expect(note).toContain('fixed 1 lines');
    expect(get().project.cues[0].text).toBe('Hey John');
    expect(get().project.cues[1].srcReview?.fix).toBe('the beer market');
  });

  it('With auto-apply off, fixes become suggestions in source review; outside a series, fixes always apply right away', () => {
    set({
      project: {
        ...createProject(''),
        seriesPath: '/s/a.scenescribe-series',
        autoApplyRules: false,
        spellingRules: [
          { from: 'Jon', to: 'John' },
          { from: 'Zed', to: 'Zad' },
        ],
        cues,
      },
    });
    applySeriesRulesAfterTranscribe();
    expect(get().project.cues[0].text).toBe('Hey Jon');
    expect(get().project.spellingSuggestions).toEqual([{ from: 'Jon', to: 'John' }]);
    set({ project: { ...createProject(''), spellingRules: [{ from: 'Jon', to: 'John' }], cues } });
    expect(applySeriesRulesAfterTranscribe()).toContain('your earlier fixes fixed 1 lines');
    expect(get().project.cues[0].text).toBe('Hey John');
    set({ project: { ...createProject(''), cues } });
    expect(applySeriesRulesAfterTranscribe()).toBeNull();
  });
});
