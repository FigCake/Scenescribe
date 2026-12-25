import { useMemo } from 'react';
import { DEFAULT_FIND, findMatches, nearestMatch, replaceAll, replaceOne, type FindOptions, type Match } from '../lib/find';
import { editCues } from './edit';
import { selectCue } from './player';
import type { Cue } from '../lib/project';
import { get, set, setStatus, useStore } from './store';
import { uiLocale } from '../lib/format';

export interface FindState {
  replace: boolean;
  query: string;
  replacement: string;
  opts: FindOptions;
  current: number;
  focus: number;
}

const EMPTY: FindState = { replace: false, query: '', replacement: '', opts: DEFAULT_FIND, current: -1, focus: 0 };

export function openFind(replace: boolean) {
  const f = get().find ?? EMPTY;
  set({ find: { ...f, replace: replace || (f.replace && !!get().find), focus: f.focus + 1 }, editing: null });
}

export function closeFind() {
  set({ find: null });
}

export function patchFind(patch: Partial<FindState>) {
  const f = get().find;
  if (f) set({ find: { ...f, ...patch } });
}

let cache: { cues: Cue[]; query: string; opts: FindOptions; result: Match[] | string } | null = null;

function cachedMatches(cues: Cue[], query: string, opts: FindOptions): Match[] | string {
  if (cache && cache.cues === cues && cache.query === query && cache.opts === opts) return cache.result;
  const result = findMatches(cues, query, opts);
  cache = { cues, query, opts, result };
  return result;
}

function matchesNow(): Match[] {
  const f = get().find;
  if (!f) return [];
  const r = cachedMatches(get().project.cues, f.query, f.opts);
  return typeof r === 'string' ? [] : r;
}

export function step(dir: 1 | -1) {
  const f = get().find;
  if (!f) return;
  const ms = matchesNow();
  if (!ms.length) {
    if (f.query) setStatus('No matches.', 'warn');
    return;
  }
  const cur = f.current >= 0 && f.current < ms.length && ms[f.current].cue === get().selectedCue ? f.current : -1;
  const next = cur < 0 ? nearestMatch(ms, Math.max(0, get().selectedCue), dir) : (cur + dir + ms.length) % ms.length;
  set({ find: { ...f, current: next } });
  selectCue(ms[next].cue);
}

export function replaceCurrent() {
  const f = get().find;
  if (!f) return;
  const ms = matchesNow();
  const m = ms[f.current];
  if (!m || m.cue !== get().selectedCue) {
    step(1);
    return;
  }
  const before = get().project.cues[m.cue][m.field].length;
  editCues('Replace', (cues) => replaceOne(cues, m, f.query, f.replacement, f.opts));
  const newEnd = m.end + (get().project.cues[m.cue][m.field].length - before);
  const order = (x: Match) => [x.cue, x.field === 'text' ? 0 : 1, x.start];
  const key = [m.cue, m.field === 'text' ? 0 : 1, newEnd];
  const after = matchesNow();
  if (!after.length) {
    set({ find: { ...f, current: -1 } });
    setStatus('Replaced. No more matches.', 'ok');
    return;
  }
  let i = after.findIndex((x) => {
    const o = order(x);
    return o[0] > key[0] || (o[0] === key[0] && (o[1] > key[1] || (o[1] === key[1] && o[2] >= key[2])));
  });
  if (i < 0) i = 0;
  set({ find: { ...f, current: i } });
  selectCue(after[i].cue);
}

export function replaceEverywhere() {
  const f = get().find;
  if (!f || !f.query) return;
  const r = replaceAll(get().project.cues, f.query, f.replacement, f.opts);
  if (!r.count) {
    setStatus('Nothing to replace.', 'warn');
    return;
  }
  editCues(`Replace all (${r.count})`, () => r.cues);
  set({ find: { ...f, current: -1 } });
  setStatus(`Replaced ${r.count.toLocaleString(uiLocale())} matches. Undo with Ctrl+Z.`, 'ok');
}

export function useFindMatches(): { matches: Match[]; error: string } {
  const f = useStore((s) => s.find);
  const cues = useStore((s) => s.project.cues);
  return useMemo(() => {
    if (!f || !f.query) return { matches: [], error: '' };
    const r = cachedMatches(cues, f.query, f.opts);
    return typeof r === 'string' ? { matches: [], error: r } : { matches: r, error: '' };
  }, [f?.query, f?.opts, cues]); // eslint-disable-line react-hooks/exhaustive-deps
}
