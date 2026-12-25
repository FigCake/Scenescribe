import type { Cue } from './project';

export function nextUnchecked(cues: Pick<Cue, 'checked'>[], from: number): number {
  const n = cues.length;
  for (let k = 1; k <= n; k++) {
    const i = (from + k + n) % n;
    if (!cues[i].checked) return i;
  }
  return -1;
}

export function checkedCount(cues: Pick<Cue, 'checked'>[]): number {
  let n = 0;
  for (const c of cues) if (c.checked) n++;
  return n;
}
