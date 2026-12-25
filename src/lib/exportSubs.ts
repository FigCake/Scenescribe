import { buildAss } from './ass';
import { buildSrt, formatSrtTime } from './srt';
import { sortCues } from './cues';
import type { Character, Cue, Project } from './project';
import { italicKinds, lineKind, type LineTypeSettings } from './lineKinds';

export type ExportKind = 'tr' | 'src' | 'dual' | 'color' | 'ass' | 'vtt';

export interface ExportOptions {
  missing: 'source' | 'skip';
  dualTop: 'tr' | 'src';
  assText: 'tr' | 'src';
  assFont: string;
  bom: boolean;
  crlf: boolean;
  speakerNames: boolean;
}

export const DEFAULT_EXPORT: ExportOptions = { missing: 'source', dualTop: 'tr', assText: 'tr', assFont: 'Malgun Gothic', bom: true, crlf: true, speakerNames: false };

export const EXPORT_KINDS: { value: ExportKind; label: string; ext: 'srt' | 'ass' | 'vtt'; note: string }[] = [
  { value: 'tr', label: 'Translated .srt', ext: 'srt', note: 'The most widely supported format. Text only.' },
  { value: 'dual', label: 'Dual .srt', ext: 'srt', note: 'Translation and source together. Useful for language study and review.' },
  { value: 'src', label: 'Source .srt', ext: 'srt', note: 'Transcribed source text only.' },
  { value: 'color', label: 'Colored .srt', ext: 'srt', note: 'Character colors, bold, italic, and top position. Supported by some players.' },
  { value: 'ass', label: 'Styled .ass', ext: 'ass', note: 'Character styles and effects as in the preview. Requires a player that supports .ass.' },
  { value: 'vtt', label: 'Translated .vtt', ext: 'vtt', note: 'WebVTT for web video. Text only.' },
];

export function kindInfo(kind: ExportKind) {
  return EXPORT_KINDS.find((k) => k.value === kind)!;
}

function trText(c: Cue, o: ExportOptions): string | null {
  const t = c.tr.trim();
  if (t) return t;
  return o.missing === 'source' ? c.text.trim() || null : null;
}

function guardTags(s: string): string {
  return s.replace(/</g, '‹').replace(/>/g, '›');
}

export function italicLine(text: string): string {
  return `<i>${guardTags(text)}</i>`;
}

export function colorLine(text: string, ch: Character | undefined, italic = false): string {
  if (!ch) return italic ? italicLine(text) : text;
  let t = guardTags(text);
  if (ch.italic || italic) t = `<i>${t}</i>`;
  if (ch.bold) t = `<b>${t}</b>`;
  if (ch.color && ch.color.toUpperCase() !== '#FFFFFF') t = `<font color="${ch.color.toUpperCase()}">${t}</font>`;
  if (ch.position === 'top') t = `{\\an8}${t}`;
  return t;
}

export interface ExportResult {
  text: string;
  lines: number;
  filled: number;
  skipped: number;
}

export function buildExport(p: Pick<Project, 'cues' | 'characters'> & { lineTypes?: LineTypeSettings }, kind: ExportKind, o: ExportOptions): ExportResult {
  const italicSet = italicKinds(p.lineTypes);
  const cues = sortCues(p.cues).filter((c) => c.text.trim() || c.tr.trim());
  const usesTr = kind === 'tr' || kind === 'vtt' || kind === 'dual' || kind === 'color' || (kind === 'ass' && o.assText === 'tr');
  const noTr = usesTr ? cues.filter((c) => !c.tr.trim()).length : 0;
  const filled = o.missing === 'source' ? noTr : 0;
  const skipped = o.missing === 'skip' ? noTr : 0;
  let body: string;
  let lines: number;
  if (kind === 'ass') {
    const list = o.assText === 'tr' ? cues.filter((c) => trText(c, o) !== null).map((c) => ({ ...c, tr: trText(c, o)! })) : cues.filter((c) => c.text.trim());
    body = buildAss({ characters: p.characters, cues: list, lineTypes: p.lineTypes }, { text: o.assText, font: o.assFont || DEFAULT_EXPORT.assFont });
    lines = list.length;
  } else {
    const chars = new Map(p.characters.map((c) => [c.id, c]));
    let lastSpeaker: string | undefined;
    const named = (c: Cue, text: string): string => {
      if (!o.speakerNames || kind === 'src') return text;
      const ch = c.speaker ? chars.get(c.speaker) : undefined;
      const changed = c.speaker !== lastSpeaker;
      lastSpeaker = c.speaker;
      return ch && changed && ch.name.trim() && ch.kind === 'dialogue' ? `(${ch.name.trim()}) ${text}` : text;
    };
    const italicOf = (c: Cue) => italicSet.has(lineKind(c, chars, p.lineTypes));
    const it = (c: Cue, text: string) => (kind !== 'vtt' && italicOf(c) ? italicLine(text) : text);
    const rows = cues
      .map((c) => {
        if (kind === 'src') return { ...c, text: it(c, c.text.trim()) };
        const tr0 = trText(c, o);
        if (tr0 === null) return null;
        const tr = named(c, tr0);
        if (kind === 'dual') {
          const src = c.text.trim();
          const both = !c.tr.trim() || !src ? [tr] : o.dualTop === 'tr' ? [tr, src] : [src, tr];
          return { ...c, text: both.map((x) => it(c, x)).join('\n') };
        }
        if (kind === 'color') return { ...c, text: colorLine(tr, c.speaker ? chars.get(c.speaker) : undefined, italicOf(c)) };
        return { ...c, text: it(c, tr) };
      })
      .filter((c): c is Cue => c !== null && c.text.trim() !== '');
    body = kind === 'vtt' ? buildVtt(rows.map((c) => ({ ...c, italic: italicOf(c) }))) : buildSrt(rows);
    lines = rows.length;
  }
  return { text: body, lines, filled, skipped };
}

export function formatVttTime(ms: number): string {
  return formatSrtTime(ms).replace(',', '.');
}

export function buildVtt(cues: { start: number; end: number; text: string; italic?: boolean }[]): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const body = (t: string) => esc(t.trim()).replace(/\n\s*\n+/g, '\n');
  const ital = (t: string) => t.split('\n').map((l) => `<i>${l}</i>`).join('\n');
  const blocks = cues.filter((c) => c.text.trim()).map((c) => `${formatVttTime(c.start)} --> ${formatVttTime(c.end)}\n${c.italic ? ital(body(c.text)) : body(c.text)}`);
  return `WEBVTT\n\n${blocks.join('\n\n')}\n`;
}

export function encodeForFile(text: string, o: Pick<ExportOptions, 'bom' | 'crlf'>): string {
  const t = text.replace(/\r\n?/g, '\n');
  return (o.bom ? '﻿' : '') + (o.crlf ? t.replace(/\n/g, '\r\n') : t);
}

export interface CueCheck {
  overlaps: number[];
  badTimes: number[];
  tooShort: number[];
  untranslated: number[];
}

export function checkCues(cues: Cue[]): CueCheck {
  const r: CueCheck = { overlaps: [], badTimes: [], tooShort: [], untranslated: [] };
  cues.forEach((c, i) => {
    const n = i + 1;
    if (c.end <= c.start) r.badTimes.push(n);
    else if (c.end - c.start < 500) r.tooShort.push(n);
    const next = cues[i + 1];
    if (next && next.start < c.end && c.end > c.start) r.overlaps.push(n);
    if (c.text.trim() && !c.tr.trim()) r.untranslated.push(n);
  });
  return r;
}

export function suggestName(base: string, kind: ExportKind, targetLang: string, sourceLang: string | null): string {
  const tl = targetLang || 'ko';
  const sl = sourceLang && sourceLang !== 'auto' ? sourceLang : 'orig';
  const tag = kind === 'src' ? sl : kind === 'dual' ? `${tl}-${sl}` : kind === 'color' ? `${tl}.color` : tl;
  return `${base}.${tag}.${kindInfo(kind).ext}`;
}
