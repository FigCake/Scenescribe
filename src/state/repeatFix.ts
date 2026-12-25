import { applyFix, fixOf, linesWithFix, type Fix } from '../lib/repeatFix';
import { setCueText } from '../lib/cues';
import { uiLocale } from '../lib/format';
import { get, set, setStatus } from './store';
import { editCues } from './edit';

type Field = 'text' | 'tr';
const seen = new Map<string, number>();
const declined = new Set<string>();
const key = (field: Field, f: Fix) => `${field}\u0000${f.from}\u0000${f.to}`;
const linesFor = (field: Field, fix: Fix) => linesWithFix(get().project.cues.map((c) => c[field]), fix);

export function noteFix(field: Field, before: string, after: string) {
  const fix = fixOf(before, after);
  if (!fix) return;
  const k = key(field, fix);
  const n = (seen.get(k) ?? 0) + 1;
  seen.set(k, n);
  if (n < 2 || declined.has(k)) return;
  const count = linesFor(field, fix).length;
  set({ fixOffer: count ? { field, ...fix, count } : null });
}

export function acceptFix() {
  const o = get().fixOffer;
  if (!o) return;
  set({ fixOffer: null });
  const lines = linesFor(o.field, o);
  if (!lines.length) return;
  editCues(`Replace “${o.from}”`, (cues) => lines.reduce((cs, i) => setCueText(cs, i, o.field, applyFix(cs[i][o.field], o)), cues));
  setStatus(`Replaced “${o.from}” with “${o.to}” in ${lines.length.toLocaleString(uiLocale())} ${lines.length === 1 ? 'line' : 'lines'}. Ctrl+Z undoes it.`, 'ok');
}

export function declineFix() {
  const o = get().fixOffer;
  if (o) declined.add(key(o.field, o));
  set({ fixOffer: null });
}

export function resetFixes() {
  seen.clear();
  declined.clear();
  set({ fixOffer: null });
}
