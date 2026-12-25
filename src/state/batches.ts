import type { Completion } from '../lib/native';
import type { Cue } from '../lib/project';
import { uiLocale } from '../lib/format';
import { get } from './store';
import { isRefused, type JobRun } from './jobs';

export interface BatchWork {
  ids: string[];
  size: number;
  usable?: (c: Cue) => boolean;
  ask: (cues: Cue[], batch: number[]) => Promise<Completion>;
  apply: (cues: Cue[], batch: number[], text: string) => void;
  progress: (done: number) => void;
}

export function missedNote(missed: number): string {
  return missed ? ` · ${missed.toLocaleString(uiLocale())} lines couldn't be processed (declined or cut off by the engine)` : '';
}

export async function runBatches(run: JobRun, w: BatchWork): Promise<number> {
  const queue: { ids: string[]; half: boolean }[] = [];
  for (let k = 0; k < w.ids.length; k += w.size) queue.push({ ids: w.ids.slice(k, k + w.size), half: false });
  let done = 0;
  let missed = 0;
  for (let next = queue.shift(); next; next = queue.shift()) {
    run.stopIfCancelled();
    const { cues } = get().project;
    const pos = new Map(cues.map((c, i) => [c.id, i]));
    const batch = next.ids
      .map((id) => pos.get(id))
      .filter((i): i is number => i !== undefined && (!w.usable || w.usable(cues[i])))
      .sort((a, b) => a - b);
    if (batch.length) {
      try {
        const r = await w.ask(cues, batch);
        if (r.truncated && !next.half && next.ids.length > 1) {
          const mid = Math.ceil(next.ids.length / 2);
          queue.unshift({ ids: next.ids.slice(0, mid), half: true }, { ids: next.ids.slice(mid), half: true });
          continue;
        }
        if (r.truncated) missed += batch.length;
        w.apply(cues, batch, r.text);
      } catch (e) {
        if (!isRefused(e)) throw e;
        missed += batch.length;
      }
    }
    done += next.ids.length;
    w.progress(done);
  }
  return missed;
}
