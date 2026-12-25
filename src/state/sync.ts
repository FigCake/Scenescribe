import { t } from '../lib/i18n';
import { nudgeCues, retime, syncWarnings } from '../lib/syncMath';
import { signedSeconds } from '../lib/timecode';
import { editCues, editProject, mergingWith } from './edit';
import { ask, get, set, setStatus, updateSettings } from './store';

export type NudgeScope = 'line' | 'after';

export { signedSeconds };

export function canNudge(): boolean {
  const s = get();
  return !!s.project.cues[s.selectedCue] && !s.job && !s.flow;
}

export function nudge(scope: NudgeScope, dir: -1 | 1, amount?: number) {
  if (!canNudge()) return;
  const s = get();
  const i = s.selectedCue;
  const cue = s.project.cues[i];
  const delta = dir * (amount ?? s.settings.syncStep);
  const r = nudgeCues(s.project.cues, i, delta, scope);
  const hitText = r.hit === 'prev' ? 'Stopped at the line before.' : r.hit === 'next' ? 'Stopped at the line after.' : r.hit === 'zero' ? 'Stopped at 0:00.' : '';
  if (!r.applied) {
    setStatus(hitText, 'warn');
    return;
  }
  const key = `${scope}:${cue.id}`;
  const origin = s.nudged?.key === key && mergingWith(`nudge:${key}`) ? s.nudged.origin : cue.start;
  editProject(scope === 'line' ? 'Move line' : 'Move lines from here', (p) => ({ ...p, cues: r.cues }), `nudge:${key}`, Infinity);
  set({ nudged: { key, origin } });
  const total = cue.start + r.applied - origin;
  const what = scope === 'line' ? `Line ${i + 1}` : `Lines ${i + 1}–${s.project.cues.length}`;
  setStatus(`${what}: ${signedSeconds(r.applied)} (total ${signedSeconds(total)})${hitText ? ` · ${hitText}` : ''}`, hitText ? 'warn' : 'info');
}

export function nudgedFor(scope: NudgeScope | null): number {
  const s = get();
  const cue = s.project.cues[s.selectedCue];
  if (!cue || !s.nudged) return 0;
  const [sc, id] = s.nudged.key.split(':');
  if (id !== cue.id || (scope && sc !== scope)) return 0;
  if (!mergingWith(`nudge:${s.nudged.key}`)) return 0;
  return cue.start - s.nudged.origin;
}

export function setSyncStep(ms: number) {
  updateSettings((x) => ({ ...x, syncStep: ms }));
}

export function resetSyncView() {
  set({ viewDelay: 0, viewDelayOpen: false, nudged: null });
}

export function openViewDelay(open: boolean) {
  set({ viewDelayOpen: open });
}

export function changeViewDelay(dir: -1 | 1) {
  const s = get();
  set({ viewDelay: s.viewDelay + dir * s.settings.syncStep, viewDelayOpen: true });
}

export function resetViewDelay() {
  set({ viewDelay: 0 });
}

export async function applyViewDelay() {
  const d = get().viewDelay;
  if (!d || !get().project.cues.length) return;
  const { clamped } = syncWarnings(get().project.cues, 0, 1, d);
  if (clamped > 0) {
    const answer = await ask({
      title: 'Apply to File?',
      message: `${clamped} ${clamped === 1 ? 'line would start' : 'lines would start'} before 0:00 and be moved to 0:00, on top of each other. Apply anyway? You can undo this.`,
      buttons: [
        { label: 'Apply', value: 'go', kind: 'primary' },
        { label: 'Cancel', value: 'cancel' },
      ],
      cancelValue: 'cancel',
    });
    if (answer !== 'go') return;
  }
  editCues('Sync adjustment', (c) => retime(c, 0, 1, d));
  set({ viewDelay: 0 });
  setStatus(`${t('Subtitle Sync')}: ${signedSeconds(d)} applied to all lines.`);
}
