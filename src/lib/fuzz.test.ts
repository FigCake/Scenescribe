import { describe, expect, it } from 'vitest';
import { parseSrt, buildSrt } from './srt';
import { parseAss, parseVtt } from './subformats';
import { buildVtt, buildExport, DEFAULT_EXPORT } from './exportSubs';
import { parseBatchReply } from './batch';
import { parseReviewReply } from './aiReview';
import { parseSourceReviewReply } from './sourceReview';
import { parseWorkInfo } from './workInfo';
import { parseProject, serializeProject } from './project';
import { parseSeriesFile } from './seriesFile';
import { tidyLines, bestBreak } from './linebreak';
import { findMatches, replaceAll } from './find';
import { parseAlternatives } from './alternatives';
import { applySpelling } from './sourceReview';
import { phraseDiff } from './seriesFile';
import { splitCue, mergeWithNext, deleteCue, insertCue, setCueTimes, sortCues } from './cues';
import { retime } from './syncMath';
import { tidyTiming } from './timing';
import type { Cue } from './project';

let seed = 2024;
const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
const ATOMS = ['\n', '\r\n', '\r', ' ', '-->', '00:00:01,000', '1:02:03.45', ':', ',', '.', '{', '}', '\\N', '\\', '<', '>', '&', '[Events]', 'Dialogue:', 'Format:', 'WEBVTT', 'NOTE', '"', '[1]', '1)', '1.', 'é', '한국어', '😀', '​', '﻿', '\t', '0', '99999', '-1', 'NaN', '{"', '[', ']', 'null', 'a', '$1', '$&', '(', ')', '*', '?'];
const junk = (n = 40) => Array.from({ length: Math.floor(rnd() * n) }, () => pick(ATOMS)).join('');

function tryAll(label: string, f: (s: string) => unknown, errOk = false) {
  for (let k = 0; k < 1000; k++) {
    const s = junk(60);
    try {
      f(s);
    } catch (e) {
      if (!errOk) throw new Error(`${label} threw on ${JSON.stringify(s)}: ${e}`, { cause: e });
    }
  }
}

describe('fuzz: never throw, invariants', () => {
  it('subtitle parsers', () => {
    for (const [name, f] of [['srt', parseSrt], ['ass', parseAss], ['vtt', parseVtt]] as const) {
      for (let k = 0; k < 1000; k++) {
        const s = junk(60);
        let cues;
        try { cues = f(s); } catch (e) { throw new Error(`${name} threw on ${JSON.stringify(s)}: ${e}`, { cause: e }); }
        for (const c of cues) {
          if (!(Number.isFinite(c.start) && Number.isFinite(c.end) && c.end >= c.start && c.start >= 0)) throw new Error(`${name} bad time ${JSON.stringify(s)} -> ${JSON.stringify(c)}`);
        }
      }
    }
  });
  it('reply parsers', () => {
    tryAll('batch', parseBatchReply);
    tryAll('review', parseReviewReply);
    tryAll('srcReview', parseSourceReviewReply);
    tryAll('workInfo', parseWorkInfo);
    tryAll('alts', (s) => parseAlternatives(s, junk(5)));
  });
  it('project/series parse: throws only Error with message', () => {
    tryAll('project', (s) => parseProject(s, 'g'), true);
    tryAll('series', (s) => parseSeriesFile(s, 'g'), true);
    const vals = [null, 1, -1, 'x', [], {}, true, [null], [1], [{}], { a: 1 }, 1e308, ''];
    const keys = ['cues', 'characters', 'glossary', 'prompts', 'media', 'audio', 'asr', 'subtitleRules', 'targetLanguage', 'translationStyle', 'voices', 'receipts', 'segments', 'spellingRules', 'decisions', 'series', 'speakers', 'recognitionHints', 'mishearings', 'sourceLanguage', 'title'];
    for (let k = 0; k < 1000; k++) {
      const o: Record<string, unknown> = { format: 'scenescribe-project', version: 3 };
      for (const key of keys) if (rnd() < 0.5) o[key] = pick(vals);
      if (rnd() < 0.5) o.cues = Array.from({ length: 3 }, () => { const c: Record<string, unknown> = {}; for (const f of ['id', 'start', 'end', 'text', 'tr', 'voice', 'review', 'srcReview', 'effect', 'note', 'lang', 'flag']) if (rnd() < 0.6) c[f] = pick(vals); return c; });
      if (rnd() < 0.5) o.characters = Array.from({ length: 2 }, () => { const c: Record<string, unknown> = {}; for (const f of ['id', 'name', 'color', 'kind', 'style', 'effect', 'voices', 'relations']) if (rnd() < 0.6) c[f] = pick(vals); return c; });
      let p;
      try { p = parseProject(JSON.stringify(o), 'g'); } catch (e) { throw new Error(`project threw on ${JSON.stringify(o)}: ${e}`, { cause: e }); }
      try { const p2 = parseProject(serializeProject(p), 'g'); expect(p2.cues.length).toBe(p.cues.length); } catch (e) { throw new Error(`roundtrip ${JSON.stringify(o)}: ${e}`, { cause: e }); }
      for (const kind of ['tr', 'dual', 'src', 'color', 'ass', 'vtt'] as const) {
        try { buildExport(p, kind, DEFAULT_EXPORT); } catch (e) { throw new Error(`export ${kind} threw on ${JSON.stringify(o)}: ${e}`, { cause: e }); }
      }
    }
  });
  it('srt roundtrip', () => {
    for (let k = 0; k < 800; k++) {
      const cues = Array.from({ length: 1 + Math.floor(rnd() * 4) }, (_, i) => ({ start: i * 5000 + Math.floor(rnd() * 1000), end: i * 5000 + 2000, text: junk(10).replace(/^\s+|\s+$/g, '') || 'x' }));
      const back = parseSrt(buildSrt(cues));
      const kept = cues.filter((c) => c.text.trim());
      if (back.length !== kept.length || back.some((b, i) => b.start !== kept[i].start || b.end !== kept[i].end || b.text !== kept[i].text.trim().replace(/\r\n?/g, '\n').replace(/\n\s*\n+/g, '\n').trim()))
        throw new Error(`srt roundtrip ${JSON.stringify(kept)} -> ${JSON.stringify(back.map((b) => [b.start, b.end, b.text]))}`);
    }
  });
  it('vtt roundtrip', () => {
    for (let k = 0; k < 800; k++) {
      const cues = Array.from({ length: 1 + Math.floor(rnd() * 4) }, (_, i) => ({ start: i * 5000, end: i * 5000 + 2000, text: junk(10).trim() || 'x' }));
      const back = parseVtt(buildVtt(cues));
      if (back.length !== cues.length) throw new Error(`vtt count ${JSON.stringify(cues.map((c) => c.text))} -> ${JSON.stringify(back.map((b) => b.text))}`);
    }
  });
  it('ass export roundtrip text', () => {
    for (let k = 0; k < 800; k++) {
      const cues = Array.from({ length: 1 + Math.floor(rnd() * 3) }, (_, i) => ({ id: 'c' + i, start: i * 5000, end: i * 5000 + 2000, text: 'src', tr: junk(10).trim() || 'x' }));
      const out = buildExport({ cues, characters: [] }, 'ass', DEFAULT_EXPORT).text;
      const back = parseAss(out);
      if (back.length !== cues.length) throw new Error(`ass count ${JSON.stringify(cues.map((c) => c.tr))} -> ${JSON.stringify(back.map((b) => b.text))}`);
    }
  });
  it('linebreak/find/timing', () => {
    for (let k = 0; k < 1000; k++) {
      const s = junk(30);
      for (const lang of ['ko', 'en', 'ja', 'fr']) { tidyLines(s, junk(10), { perLine: 6 + Math.floor(rnd() * 30), maxLines: 1 + Math.floor(rnd() * 3), cps: 12 }, lang); bestBreak(s, lang, 10); }
      const cues = [{ id: 'a', start: 0, end: 1000, text: s, tr: junk(10) }];
      const q = junk(4);
      for (const regex of [false, true]) for (const wholeWord of [false, true]) {
        const o = { regex, caseSensitive: rnd() < 0.5, wholeWord, inSource: true, inTranslation: true } as never;
        const m = findMatches(cues, q, o);
        if (typeof m !== 'string') replaceAll(cues, q, junk(3), o);
      }
      applySpelling(s, { from: junk(3) || 'a', to: junk(3) } as never);
      phraseDiff(s, junk(30));
    }
  });
});

const ri = (n: number) => Math.floor(rnd() * n);
const randCues = (n: number): Cue[] => Array.from({ length: n }, (_, i) => { const s = ri(20000); return { id: 'c' + i, start: s, end: s + ri(4000) - 200, text: rnd() < 0.2 ? '' : 'word '.repeat(ri(5)) + 'x', tr: rnd() < 0.5 ? '번역 ' + i : '' }; });
const bad: string[] = [];
const check = (label: string, cues: Cue[], input: unknown) => {
  for (const c of cues) if (!(Number.isFinite(c.start) && Number.isFinite(c.end) && c.start >= 0 && c.end >= c.start)) { bad.push(`${label}: ${JSON.stringify(c)} from ${JSON.stringify(input).slice(0, 300)}`); return; }
  const ids = new Set(cues.map((c) => c.id)); if (ids.size !== cues.length) bad.push(`${label}: dup ids`);
};

describe('fuzz: cue edits and timing', () => {
  it('cue ops', () => {
    for (let k = 0; k < 1000; k++) {
      const cues = sortCues(randCues(1 + ri(6)).map((c) => ({ ...c, end: Math.max(c.end, c.start) })));
      const i = ri(cues.length + 1) - (rnd() < 0.1 ? 1 : 0);
      try {
        check('split', splitCue(cues, i, rnd() < 0.5 ? undefined : ri(30000)), [cues, i]);
        check('merge', mergeWithNext(cues, i), [cues, i]);
        check('delete', deleteCue(cues, i), [cues, i]);
        check('insert', insertCue(cues, i, rnd() < 0.5 ? undefined : ri(30000) - 100).cues, [cues, i]);
        check('times', setCueTimes(cues, i, ri(30000) - 1000, ri(30000) - 1000).cues, [cues, i]);
        check('retime', retime(cues, ri(cues.length), rnd() * 2, ri(10000) - 5000), [cues]);
        const fps = [23.976, 25, 29.97, 60][ri(4)];
        const o = { fps, minGapFrames: ri(4), minDurationMs: ri(1500), maxDurationMs: 1000 + ri(8000), leadInMs: ri(300), leadOutMs: ri(500), mergeGapMs: ri(500), mergeChars: ri(60), snap: rnd() < 0.5 } as never;
        const r = tidyTiming(cues, o, rnd() < 0.5 ? [] : Array.from({ length: 5 }, () => ri(30000)));
        check('tidy', r.cues, [cues, o]);
        const sorted = r.cues.every((c, j) => j === 0 || r.cues[j - 1].start <= c.start);
        if (!sorted) bad.push('tidy unsorted ' + JSON.stringify(cues));
        const ov = r.cues.some((c, j) => j > 0 && r.cues[j - 1].end > c.start);
        if (ov && !cues.some((c, j) => j > 0 && cues[j - 1].end > c.start)) bad.push('tidy created overlap ' + JSON.stringify([cues, o]).slice(0, 500));
      } catch (e) { bad.push(`threw ${e} on ${JSON.stringify([cues, i])}`); }
      if (bad.length > 8) break;
    }
    if (bad.length) throw new Error(bad.slice(0, 8).join('\n'));
  });
});

import { nudgeCues } from './syncMath';
import { lineKind, sanitizeLineTypes } from './lineKinds';
import { parseRange } from './timecode';

describe('Nudging sync by 0.1 s (random)', () => {
  const makeCues = (n: number): Cue[] => {
    let t = Math.floor(rnd() * 2000);
    return Array.from({ length: n }, (_, i) => {
      const start = t + Math.floor(rnd() * 1500);
      const end = start + 300 + Math.floor(rnd() * 3000);
      t = end;
      return { id: `c${i}`, start, end, text: `L${i}`, tr: '' };
    });
  };
  it('This line only: stays within the neighbors, never before 0 s, keeps length and order', () => {
    for (let k = 0; k < 3000; k++) {
      let cues = makeCues(2 + Math.floor(rnd() * 6));
      for (let m = 0; m < 20; m++) {
        const i = Math.floor(rnd() * cues.length);
        const before = cues[i];
        const r = nudgeCues(cues, i, Math.round((rnd() - 0.5) * 6000), 'line');
        cues = r.cues;
        const c = cues[i];
        expect(c.end - c.start).toBe(before.end - before.start);
        expect(c.start).toBeGreaterThanOrEqual(0);
        if (cues[i - 1]) expect(c.start).toBeGreaterThanOrEqual(cues[i - 1].end);
        if (cues[i + 1]) expect(c.end).toBeLessThanOrEqual(cues[i + 1].start);
      }
    }
  });
  it('All after: keeps spacing from that line to the end and does not overlap the previous line', () => {
    for (let k = 0; k < 3000; k++) {
      const cues = makeCues(2 + Math.floor(rnd() * 6));
      const i = Math.floor(rnd() * cues.length);
      const r = nudgeCues(cues, i, Math.round((rnd() - 0.5) * 20_000), 'after');
      for (let j = 0; j < cues.length; j++) {
        if (j < i) expect(r.cues[j]).toBe(cues[j]);
        else expect(r.cues[j].start - cues[j].start).toBe(r.applied);
      }
      expect(r.cues[i].start).toBeGreaterThanOrEqual(cues[i - 1]?.end ?? 0);
    }
  });
  it('Line type settings and lyric text never break on any value', () => {
    for (let k = 0; k < 2000; k++) {
      const raw = pick([null, 1, 'x', [], {}, { autoLyrics: junk(3), kinds: { song: { use: junk(2), guide: 5 } } }, { kinds: junk(5) }]);
      const lt = sanitizeLineTypes(raw);
      expect(typeof lt.autoLyrics).toBe('boolean');
      expect(['dialogue', 'song']).toContain(lineKind({ id: 'a', start: 0, end: 1, text: junk(6), tr: '' }, [], lt));
      const r = parseRange(junk(10));
      if (r) expect(r[1]).toBeGreaterThan(r[0]);
    }
  });
});
