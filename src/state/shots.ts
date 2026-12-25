import * as native from '../lib/native';
import { get, set, setStatus } from './store';
import { runJob } from './jobs';
import { playablePath } from './player';
import { uiLocale } from '../lib/format';

export function shotsInput(): string | null {
  const p = get().project;
  const play = playablePath(p);
  if (play) return play;
  return p.media.kind === 'video' && p.media.path ? p.media.path : null;
}

export function shotsFor(input: string | null): number[] | null {
  const s = get().shots;
  return s && input && s.input === input ? s.list : null;
}

export async function findShots() {
  const input = shotsInput();
  if (!input) {
    setStatus(get().project.media.kind === 'dvd' ? 'For DVDs, make a preview video first (Video panel).' : 'No video to analyze.', 'warn');
    return;
  }
  await runJob({ kind: 'preview', label: 'Shot Detection', stage: 'shots', onCancel: 'Shot detection stopped.', errorTitle: 'Shot Detection Failed' }, async (run) => {
    const list = await native.detectShots(run.job.id, input);
    set({ shots: { input, list } });
    setStatus(`Found ${list.length.toLocaleString(uiLocale())} shot changes.`, 'ok');
  });
}
