import type { Cue } from './project';
import { escapeRe } from './regex';

export type FindField = 'both' | 'text' | 'tr';

export interface FindOptions {
  field: FindField;
  caseSensitive: boolean;
  regex: boolean;
  wholeWord: boolean;
}

export const DEFAULT_FIND: FindOptions = { field: 'both', caseSensitive: false, regex: false, wholeWord: false };

export interface Match {
  cue: number;
  field: 'text' | 'tr';
  start: number;
  end: number;
}

export function buildPattern(query: string, o: FindOptions): RegExp | string {
  if (!query) return 'Enter text to find.';
  let src = o.regex ? query : escapeRe(query);
  if (o.wholeWord) src = `(?<![\\p{L}\\p{N}_])(?:${src})(?![\\p{L}\\p{N}_])`;
  try {
    return new RegExp(src, `gu${o.caseSensitive ? '' : 'i'}`);
  } catch (e) {
    return `Invalid regular expression: ${e instanceof Error ? e.message : String(e)}`;
  }
}

function fields(o: FindOptions): ('text' | 'tr')[] {
  return o.field === 'both' ? ['text', 'tr'] : [o.field];
}

export function findMatches(cues: Cue[], query: string, o: FindOptions, limit = 100_000): Match[] | string {
  const re = buildPattern(query, o);
  if (typeof re === 'string') return re;
  const out: Match[] = [];
  for (let i = 0; i < cues.length && out.length < limit; i++) {
    for (const f of fields(o)) {
      const s = cues[i][f];
      if (!s) continue;
      re.lastIndex = 0;
      for (let m = re.exec(s); m; m = re.exec(s)) {
        if (m[0].length === 0) {
          re.lastIndex++;
          continue;
        }
        out.push({ cue: i, field: f, start: m.index, end: m.index + m[0].length });
        if (out.length >= limit) break;
      }
    }
  }
  return out;
}

function expand(replacement: string, args: unknown[], o: FindOptions): string {
  const whole = args[0] as string;
  if (!o.regex) return replacement;
  const groups = args[args.length - 1];
  const hasNamed = !!groups && typeof groups === 'object';
  const caps = args.slice(1, hasNamed ? -3 : -2) as (string | undefined)[];
  return replacement.replace(/\$(\$|&|\d{1,2}|<([^>]+)>)/g, (tok, k: string, name?: string) => {
    if (k === '$') return '$';
    if (k === '&') return whole;
    if (name !== undefined) return (hasNamed && (groups as Record<string, string | undefined>)[name]) || '';
    const idx = Number(k);
    return idx >= 1 && idx <= caps.length ? (caps[idx - 1] ?? '') : tok;
  });
}

function offsetOf(args: unknown[]): number {
  const last = args[args.length - 1];
  return (typeof last === 'object' && last !== null ? args[args.length - 3] : args[args.length - 2]) as number;
}

export function replaceOne(cues: Cue[], m: Match, query: string, replacement: string, o: FindOptions): Cue[] {
  const c = cues[m.cue];
  const re = buildPattern(query, o);
  if (!c || typeof re === 'string') return cues;
  const s = c[m.field];
  const next = s.replace(re, (...args) => (offsetOf(args) === m.start && (args[0] as string).length === m.end - m.start ? expand(replacement, args, o) : (args[0] as string)));
  if (next === s) return cues;
  return cues.map((x, i) => (i === m.cue ? { ...x, [m.field]: next } : x));
}

export function replaceAll(cues: Cue[], query: string, replacement: string, o: FindOptions): { cues: Cue[]; count: number } {
  const re = buildPattern(query, o);
  if (typeof re === 'string') return { cues, count: 0 };
  let count = 0;
  const next = cues.map((c) => {
    let changed: Cue | null = null;
    for (const f of fields(o)) {
      const s = c[f];
      if (!s) continue;
      let n = 0;
      const t = s.replace(re, (...args) => {
        if (!(args[0] as string)) return '';
        n++;
        return expand(replacement, args, o);
      });
      if (n > 0 && t !== s) {
        count += n;
        changed = { ...(changed ?? c), [f]: t };
      }
    }
    return changed ?? c;
  });
  return { cues: count ? next : cues, count };
}

export function nearestMatch(matches: Match[], fromCue: number, dir: 1 | -1): number {
  if (!matches.length) return -1;
  if (dir === 1) {
    const i = matches.findIndex((m) => m.cue >= fromCue);
    return i < 0 ? 0 : i;
  }
  for (let i = matches.length - 1; i >= 0; i--) if (matches[i].cue <= fromCue) return i;
  return matches.length - 1;
}
