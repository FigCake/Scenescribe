import { buildBatchMessage } from './batch';
import type { Character, Cue } from './project';
import type { LineTypeSettings } from './lineKinds';

export const ALT_COUNT = 3;

export function buildAltMessage(cues: Cue[], index: number, characters: Character[], budget?: (c: Cue) => number, lineTypes?: LineTypeSettings): string {
  const c = cues[index];
  const base = buildBatchMessage(cues, [index], characters, budget, lineTypes);
  const current = c.tr.trim() ? `\nCurrent translation (give different ones): ${c.tr.replace(/\n/g, ' / ')}` : '';
  return `${base}

[Alternatives]
Instead of a single translation, give ${ALT_COUNT} different translations of line [${index + 1}] only.
Make them meaningfully different (wording, tone, or length), all natural and within the length limit.${current}
Reply with exactly ${ALT_COUNT} lines, nothing else:
1) …
2) …
3) …`;
}

export function parseAlternatives(text: string, current = ''): string[] {
  const seen = new Set<string>([norm(current)]);
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:\d+[).:]|[-•*])\s*(.+)$/.exec(line);
    if (!m) continue;
    const t = m[1]
      .trim()
      .replace(/^\[\d+\]\s*/, '')
      .replace(/^["“「]([^"“”「」]*)["”」]$/, '$1')
      .replace(/\s+\/\s+/g, '\n')
      .trim();
    if (!t || seen.has(norm(t))) continue;
    seen.add(norm(t));
    out.push(t);
  }
  return out.slice(0, ALT_COUNT);
}

function norm(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}
