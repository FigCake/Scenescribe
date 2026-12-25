import type { Character, Cue } from './project';
import { KIND_TAGS, lineKind, type LineTypeSettings } from './lineKinds';

export const BEFORE = 8;
export const AFTER = 4;

function oneLine(s: string): string {
  return s.replace(/\r?\n/g, ' / ').trim();
}

export function who(c: Cue, chars: Map<string, Character>, lt?: LineTypeSettings): string {
  const ch = c.speaker ? chars.get(c.speaker) : undefined;
  const name = ch?.name.trim() ? `「${ch.name.trim()}」 ` : '';
  const tag = KIND_TAGS[lineKind(c, chars, lt)];
  return `${name}${tag ? `${tag} ` : ''}`;
}

export function buildBatchMessage(cues: Cue[], indexes: number[], characters: Character[], budget?: (c: Cue) => number, lt?: LineTypeSettings): string {
  const chars = new Map(characters.map((c) => [c.id, c]));
  const first = indexes[0];
  const last = indexes[indexes.length - 1];
  const want = new Set(indexes);
  const parts: string[] = [];
  const before = cues.slice(Math.max(0, first - BEFORE), first);
  if (before.length) {
    parts.push('[Before]');
    for (const c of before) parts.push(`- ${who(c, chars, lt)}${oneLine(c.text)}${c.tr.trim() ? ` → ${oneLine(c.tr)}` : ''}`);
  }
  parts.push('[Translate]');
  for (let i = first; i <= last; i++) {
    const c = cues[i];
    if (want.has(i)) parts.push(`[${i + 1}] ${budget ? `(≤${budget(c)}) ` : ''}${who(c, chars, lt)}${oneLine(c.text)}`);
    else parts.push(`- ${who(c, chars, lt)}${oneLine(c.text)}${c.tr.trim() ? ` → ${oneLine(c.tr)}` : ''}`);
  }
  const after = cues.slice(last + 1, last + 1 + AFTER);
  if (after.length) {
    parts.push('[After]');
    for (const c of after) parts.push(`- ${who(c, chars, lt)}${oneLine(c.text)}`);
  }
  return parts.join('\n');
}

export function wholeLines(text: string): string {
  return text.slice(0, text.lastIndexOf('\n') + 1);
}

const TAG_PREFIX = new RegExp(`^(?:${Object.values(KIND_TAGS).filter(Boolean).join('|')})\\s*`);

export function parseBatchReply(text: string, names: Iterable<string> = []): Map<number, string> {
  const known = new Set([...names].map((n) => n.trim()).filter(Boolean));
  const out = new Map<number, string>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*\[(\d+)\]\s?(.*)$/.exec(line);
    if (!m) continue;
    let t = m[2].trim().replace(/^\(≤\d+[^)]*\)\s*/, '').replace(/^「([^」]*)」\s*/, (all, name) => (known.has(name.trim()) ? '' : all)).replace(TAG_PREFIX, '');
    t = t.replace(/\s+\/\s+/g, '\n').trim();
    if (t) out.set(Number(m[1]), t);
  }
  return out;
}

export function planBatches(cues: Cue[], indexes: number[], size: number): number[][] {
  const todo = indexes.filter((i) => cues[i] && cues[i].text.trim());
  const out: number[][] = [];
  for (let k = 0; k < todo.length; k += size) out.push(todo.slice(k, k + size));
  return out;
}

export function estimateCost(model: string, input: number, output: number, cacheRead: number, cacheWrite = 0): number | null {
  const price: Record<string, [number, number, number]> = {
    'claude-opus-5-6': [4, 20, 0.2],
    'claude-sonnet-5-6': [2, 10, 0.1],
    'claude-opus-5-5': [4, 20, 0.2],
    'claude-sonnet-5-5': [2, 10, 0.1],
    'claude-haiku-5-5': [0.1, 0.5, 0.01],
    'claude-fable-5-2': [8, 40, 0.2],
    'claude-fable-5-1': [10, 50, 0.25],
    'claude-fable-5': [10, 50, 1],
    'claude-opus-5': [5, 25, 0.5],
    'claude-opus-4-8': [5, 25, 0.5],
    'claude-opus-4-7': [5, 25, 0.5],
    'claude-opus-4-6': [5, 25, 0.5],
    'claude-sonnet-5': [2, 10, 0.2],
    'claude-sonnet-4-6': [3, 15, 0.3],
    'gemini-4-hydrogen': [1.5, 7.5, 0.075],
  };
  const p = price[model.replace(/^models\//, '')];
  if (!p) return null;
  const plain = Math.max(0, input - cacheRead - cacheWrite);
  return (plain * p[0] + cacheWrite * p[0] * 1.25 + output * p[1] + cacheRead * p[2]) / 1e6;
}

export function condenseRules(lang: string): string {
  const register = lang === 'ko' ? '반말/존댓말, 호칭' : lang === 'ja' ? '敬語/タメ口, forms of address' : 'register, forms of address';
  return `## This task: shorten translations that are too long
- For each "[n] (≤N) source ⇒ current translation" line, write a new translation of at most N.
- Keep the meaning and the speech register (${register}); drop less important words or use shorter expressions.
- Output one line "[n] shortened translation" per input line. No explanations.`;
}

export function buildCondenseMessage(cues: Cue[], items: { index: number; budget: number }[]): string {
  return items.map(({ index, budget }) => `[${index + 1}] (≤${budget}) ${oneLine(cues[index].text)} ⇒ ${oneLine(cues[index].tr)}`).join('\n');
}
