import { replaceUnlessDone, WORD_CHARS, wholeWord } from './regex';

export interface Fix {
  from: string;
  to: string;
}

const TOKEN = new RegExp(`[${WORD_CHARS}]+|[^${WORD_CHARS}]+`, 'gu');
const WORD = new RegExp(`[${WORD_CHARS}]+`, 'gu');
const words = (s: string) => s.match(WORD)?.length ?? 0;

export function fixOf(before: string, after: string): Fix | null {
  const a = before.match(TOKEN) ?? [];
  const b = after.match(TOKEN) ?? [];
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const from = a.slice(head, a.length - tail).join('').trim();
  const to = b.slice(head, b.length - tail).join('').trim();
  if (!from || !to || from === to || !/\p{L}/u.test(from)) return null;
  if (words(from) > 3 || words(to) > 3 || from.length > 40 || to.length > 40) return null;
  return { from, to };
}

export function linesWithFix(texts: string[], fix: Fix): number[] {
  return texts.flatMap((t, i) => (applyFix(t, fix) !== t ? [i] : []));
}

export function applyFix(text: string, fix: Fix): string {
  return text.includes(fix.from) ? replaceUnlessDone(text, new RegExp(wholeWord(fix.from), 'gu'), fix.from, fix.to) : text;
}
