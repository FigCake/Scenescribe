import { applyRules, mishearingSuggestions } from '../lib/seriesFile';
import { spellingCount } from '../lib/sourceReview';
import { get, updateProject } from './store';
import { editCues } from './edit';
import { uiLocale } from '../lib/format';

export function applySeriesRulesAfterTranscribe(): string | null {
  const p = get().project;
  const notes: string[] = [];
  if (p.spellingRules.length) {
    if (!p.seriesPath || p.autoApplyRules) {
      let lines = 0;
      editCues('Series spelling rules', (cues) => {
        const r = applyRules(cues, p.spellingRules);
        lines = r.lines;
        return r.cues;
      });
      if (lines) notes.push(`${p.seriesPath ? 'series spelling rules' : 'your earlier fixes'} fixed ${lines.toLocaleString(uiLocale())} lines`);
    } else {
      const hit = p.spellingRules.filter((s) => spellingCount(get().project.cues, s) > 0);
      if (hit.length) {
        updateProject((cur) => ({ ...cur, spellingSuggestions: hit }));
        notes.push(`${hit.length} series spelling rules added to Source Review`);
      }
    }
  }
  if (p.mishearings.length) {
    const got = mishearingSuggestions(get().project.cues, p.mishearings);
    if (got.size) {
      updateProject((cur) => ({ ...cur, cues: cur.cues.map((c) => (got.has(c.id) ? { ...c, srcReview: got.get(c.id) } : c)) }));
      notes.push(`${got.size} lines match earlier fixes (see Source Review)`);
    }
  }
  return notes.length ? notes.join(' · ') : null;
}
