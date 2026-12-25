import type { Character, Cue, Prompts, Voice } from './project';
import { CHARACTER_KINDS } from './project';

export function buildSpeakerSystem(prompts: Prompts, characters: Character[]): string {
  const kind = (k: Character['kind']) => CHARACTER_KINDS.find((x) => x.value === k)?.label ?? k;
  const list = characters.map((c, i) => `${i + 1}. ${c.name.trim() || `Character ${i + 1}`} (${kind(c.kind)})`).join('\n');
  const parts = ['You are a subtitle editor. For each subtitle line, pick who is speaking from the character list below.', `## Characters\n${list}`];
  if (prompts.characters.trim()) parts.push(`## Characters and relationships\n${prompts.characters.trim()}`);
  if (prompts.work.trim()) parts.push(`## Overview\n${prompts.work.trim()}`);
  parts.push(`## How to decide
- Use what is said, names being called, speech style and the flow of the scene.
- A tag like (Voice A) before a line is an automatic voice grouping. The same tag is usually the same person, but it can be wrong.
- If unsure, or the speaker is not in the list, answer "?". Do not guess.

## Output format
- For each "[n]" line, output one line "[n] character number", e.g. "[12] 2" or "[13] ?".
- No explanations or other text.`);
  return parts.join('\n\n');
}

export function buildSpeakerMessage(cues: Cue[], indexes: number[], characters: Character[], voices: Voice[]): string {
  const want = new Set(indexes);
  const first = Math.max(0, indexes[0] - 5);
  const last = Math.min(cues.length - 1, indexes[indexes.length - 1] + 3);
  const vLabel = new Map(voices.map((v) => [v.id, v.label]));
  const cNo = new Map(characters.map((c, i) => [c.id, i + 1]));
  const lines: string[] = [];
  for (let i = first; i <= last; i++) {
    const c = cues[i];
    const voice = c.voice && !c.voiceFlag && vLabel.has(c.voice) ? `(Voice ${vLabel.get(c.voice)}) ` : '';
    const text = c.text.replace(/\r?\n/g, ' / ').trim();
    if (want.has(i)) lines.push(`[${i + 1}] ${voice}${text}`);
    else {
      const known = c.speaker && !c.speakerState && cNo.has(c.speaker) ? ` ⇒ ${cNo.get(c.speaker)}` : '';
      lines.push(`- ${voice}${text}${known}`);
    }
  }
  return lines.join('\n');
}

export function parseSpeakerReply(text: string, characters: Character[]): Map<number, string | null> {
  const out = new Map<number, string | null>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*\[(\d+)\]\s*(\S+)/.exec(line);
    if (!m) continue;
    const n = Number(m[2].replace(/[^\d?]/g, ''));
    out.set(Number(m[1]), Number.isInteger(n) && n >= 1 && n <= characters.length ? characters[n - 1].id : null);
  }
  return out;
}

export function speakerTargets(cues: Cue[]): number[] {
  return cues.map((_, i) => i).filter((i) => cues[i].text.trim() && (!cues[i].speaker || cues[i].speakerState === 'suggested'));
}
