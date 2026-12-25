import { textLength, type SubtitleRules } from './readability';

const DASH = /^\s*[-–—]\s*/;

function isDialogue(text: string): boolean {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  return lines.length >= 2 && lines.filter((l) => DASH.test(l)).length >= 2;
}

export function bestBreak(line: string, lang: string, perLine = Infinity): number {
  let best = -1;
  let bestKey: number[] = [];
  for (let i = 1; i < line.length - 1; i++) {
    if (line[i] !== ' ') continue;
    const a = textLength(line.slice(0, i).trim(), lang);
    const b = textLength(line.slice(i + 1).trim(), lang);
    if (!a || !b) continue;
    const prev = line.slice(0, i).trimEnd().slice(-1);
    const punct = /[.!?…。！？]/.test(prev) ? 0 : /[,;:，、]/.test(prev) ? 1 : 2;
    const overflow = Math.max(0, a - perLine) + Math.max(0, b - perLine);
    const key = [overflow, punct, Math.abs(a - b)];
    if (best < 0 || key[0] < bestKey[0] || (key[0] === bestKey[0] && (key[1] < bestKey[1] || (key[1] === bestKey[1] && key[2] < bestKey[2])))) {
      best = i;
      bestKey = key;
    }
  }
  return best;
}

export function tidyLines(tr: string, src: string, rules: SubtitleRules, lang: string): string {
  let text = tr.replace(/\r\n?/g, '\n').trim();
  if (!text) return tr;
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (isDialogue(src) && lines.length === 2) return lines.map((l) => `- ${l.replace(DASH, '')}`).join('\n');
  if (isDialogue(text)) return lines.map((l) => `- ${l.replace(DASH, '')}`).join('\n');

  const joined = lines.join(' ');
  if (lines.length > 1 && textLength(joined, lang) <= rules.perLine) return joined;

  if (rules.maxLines >= 2 && lines.some((l) => textLength(l, lang) > rules.perLine)) {
    const at = bestBreak(joined, lang, rules.perLine);
    if (at > 0) {
      const a = joined.slice(0, at).trim();
      const b = joined.slice(at + 1).trim();
      if (Math.max(textLength(a, lang), textLength(b, lang)) < textLength(joined, lang)) text = `${a}\n${b}`;
    }
    return text;
  }
  return lines.join('\n');
}
