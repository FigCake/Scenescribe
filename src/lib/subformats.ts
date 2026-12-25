import { sortCues } from './cues';
import { newId, type Cue } from './project';
import { parseSrt } from './srt';

export function parseSubtitles(text: string, ext: string): Cue[] {
  const e = ext.toLowerCase();
  const cues = e === 'ass' || e === 'ssa' ? parseAss(text) : e === 'vtt' ? parseVtt(text) : parseSrt(text);
  return sortCues(cues);
}

function assTime(t: string): number | null {
  const m = /^(\d+):(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/.exec(t.trim());
  if (!m) return null;
  const frac = m[4] ? Number(m[4].padEnd(3, '0').slice(0, 3)) : 0;
  return Number(m[1]) * 3600000 + Number(m[2]) * 60000 + Number(m[3]) * 1000 + frac;
}

export function assText(raw: string): string {
  return raw
    .replace(/\{[^}]*\\p[1-9][^}]*\}[^{]*/g, '')
    .replace(/\{[^}]*\}/g, '')
    .replace(/\\[Nn]/g, '\n')
    .replace(/\\h/g, ' ')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n');
}

export function parseAss(input: string): Cue[] {
  const lines = input.replace(/^\uFEFF/, '').split(/\r\n?|\n/);
  let inEvents = false;
  let fields: string[] = [];
  const out: Cue[] = [];
  for (const line of lines) {
    const t = line.trim();
    if (/^\[.+\]$/.test(t)) {
      inEvents = t.toLowerCase() === '[events]';
      continue;
    }
    if (!inEvents) continue;
    if (/^format\s*:/i.test(t)) {
      fields = t.slice(t.indexOf(':') + 1).split(',').map((f) => f.trim().toLowerCase());
      continue;
    }
    if (!/^dialogue\s*:/i.test(t)) continue;
    if (!fields.length) fields = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
    const body = t.slice(t.indexOf(':') + 1).replace(/^\s/, '');
    const parts: string[] = [];
    let rest = body;
    for (let k = 0; k < fields.length - 1; k++) {
      const i = rest.indexOf(',');
      if (i < 0) break;
      parts.push(rest.slice(0, i));
      rest = rest.slice(i + 1);
    }
    parts.push(rest);
    const get = (name: string) => parts[fields.indexOf(name)] ?? '';
    const start = assTime(get('start'));
    const end = assTime(get('end'));
    const text = assText(get('text'));
    if (start === null || end === null || !text) continue;
    out.push({ id: newId(), start, end: Math.max(start, end), text, tr: '' });
  }
  return out;
}

function vttTime(t: string): number | null {
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})$/.exec(t.trim());
  if (!m) return null;
  return Number(m[1] ?? 0) * 3600000 + Number(m[2]) * 60000 + Number(m[3]) * 1000 + Number(m[4].padEnd(3, '0'));
}

export function vttText(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n');
}

export function parseVtt(input: string): Cue[] {
  const blocks = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/);
  const out: Cue[] = [];
  for (const block of blocks) {
    const lines = block.split('\n');
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) continue;
    const [a, b] = lines[at].split('-->');
    const start = vttTime(a);
    const end = vttTime(b.trim().split(/\s+/)[0]);
    const text = vttText(lines.slice(at + 1).join('\n'));
    if (start === null || end === null || !text) continue;
    out.push({ id: newId(), start, end: Math.max(start, end), text, tr: '' });
  }
  return out;
}
