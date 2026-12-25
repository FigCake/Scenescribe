import type { Cue } from './project';

export function memoryKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[“”"«»「」『』]/g, '')
    .replace(/^\s*[-–—]\s*/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.…。]+$/, '')
    .trim();
}

export interface MemoryEntry {
  tr: string;
  count: number;
}

export function buildMemory(pairs: { text: string; tr: string }[]): Map<string, MemoryEntry> {
  const all = new Map<string, Map<string, number>>();
  for (const p of pairs) {
    const k = memoryKey(p.text);
    const tr = p.tr.trim();
    if (k.length < 2 || !tr) continue;
    const m = all.get(k) ?? new Map<string, number>();
    m.set(tr, (m.get(tr) ?? 0) + 1);
    all.set(k, m);
  }
  const out = new Map<string, MemoryEntry>();
  for (const [k, m] of all) {
    const ranked = [...m].sort((a, b) => b[1] - a[1]);
    if (ranked.length > 1 && ranked[0][1] === ranked[1][1]) continue;
    out.set(k, { tr: ranked[0][0], count: ranked[0][1] });
  }
  return out;
}

export function memoryMatches(cues: Cue[], memory: Map<string, MemoryEntry>): Map<string, string> {
  const out = new Map<string, string>();
  for (const c of cues) {
    if (c.tr.trim() || !c.text.trim()) continue;
    const hit = memory.get(memoryKey(c.text));
    if (hit) out.set(c.id, hit.tr);
  }
  return out;
}
