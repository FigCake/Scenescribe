import { newId, type Cue } from './project';

export function safeMs(ms: number): number {
  return Number.isFinite(ms) ? Math.max(0, Math.round(ms)) : 0;
}

export function formatSrtTime(ms: number): string {
  const v = safeMs(ms);
  const h = Math.floor(v / 3600000);
  const m = Math.floor((v % 3600000) / 60000);
  const s = Math.floor((v % 60000) / 1000);
  const r = v % 1000;
  return `${pad(h, 2)}:${pad(m, 2)}:${pad(s, 2)},${pad(r, 3)}`;
}

export function formatShortTime(ms: number): string {
  const v = safeMs(ms);
  const h = Math.floor(v / 3600000);
  const m = Math.floor((v % 3600000) / 60000);
  const s = Math.floor((v % 60000) / 1000);
  const t = Math.floor((v % 1000) / 100);
  return h > 0 ? `${h}:${pad(m, 2)}:${pad(s, 2)}.${t}` : `${pad(m, 2)}:${pad(s, 2)}.${t}`;
}

function pad(n: number, w: number): string {
  return String(n).padStart(w, '0');
}

const TIME_RE = /(\d{1,3}):(\d{1,2}):(\d{1,2})(?:[,.:](\d{1,3}))?/;

export function parseSrtTime(t: string): number | null {
  const m = TIME_RE.exec(t.trim());
  if (!m) return null;
  const frac = m[4] ? Number(m[4].padEnd(3, '0')) : 0;
  return Number(m[1]) * 3600000 + Number(m[2]) * 60000 + Number(m[3]) * 1000 + frac;
}

function timeLine(line: string): [number, number] | null {
  const arrow = line.indexOf('-->');
  if (arrow < 0) return null;
  const start = parseSrtTime(line.slice(0, arrow));
  const end = parseSrtTime(line.slice(arrow + 3));
  return start === null || end === null ? null : [start, end];
}

export function plainText(raw: string): string {
  return raw.replace(/<\/?(?:i|b|u|s|font)(?:\s[^<>]*)?>/gi, '').replace(/\{\\[^{}]*\}/g, '');
}

export function parseSrt(input: string): Cue[] {
  const text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  const cues: Cue[] = [];
  let i = 0;
  while (i < lines.length) {
    const times = timeLine(lines[i]);
    i++;
    if (!times) continue;
    const body: string[] = [];
    while (i < lines.length && lines[i].trim() !== '') {
      if (timeLine(lines[i])) {
        if (body.length > 0 && /^\d+$/.test(body[body.length - 1].trim())) body.pop();
        break;
      }
      body.push(lines[i]);
      i++;
    }
    const [start, end] = times;
    cues.push({ id: newId(), start, end: Math.max(end, start), text: plainText(body.join('\n')).trim(), tr: '' });
  }
  return cues;
}

export function buildSrt(cues: { start: number; end: number; text: string }[]): string {
  return (
    cues
      .filter((c) => c.text.trim() !== '')
      .map((c, i) => `${i + 1}\n${formatSrtTime(c.start)} --> ${formatSrtTime(c.end)}\n${srtBody(c.text)}\n`)
      .join('\n') + '\n'
  );
}

function srtBody(text: string): string {
  return text.trim().replace(/\r\n?/g, '\n').replace(/\n\s*\n+/g, '\n');
}
