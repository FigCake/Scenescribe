import { checkedCount, nextUnchecked } from '../lib/lineReview';
import { ask, get, set, setStatus, updateSettings } from './store';
import { editCues } from './edit';
import * as P from './player';
import { uiLocale } from '../lib/format';

function setChecked(i: number, on: boolean, label: string) {
  editCues(label, (cues) =>
    cues.map((c, k) => {
      if (k !== i) return c;
      if (on) return c.checked ? c : { ...c, checked: true as const };
      const { checked: _c, ...rest } = c;
      return rest;
    }),
  );
}

function goTo(i: number) {
  set({ selectedCue: i });
  if (get().settings.reviewAutoplay && P.hasVideo()) P.playCueOnly(i);
  else P.selectCue(i);
}

export function checkAndNext() {
  const s = get();
  const i = s.selectedCue;
  if (i < 0 || i >= s.project.cues.length) return;
  setChecked(i, true, 'Check line');
  const cues = get().project.cues;
  const next = nextUnchecked(cues, i);
  if (next < 0) {
    setStatus(`All ${cues.length.toLocaleString(uiLocale())} lines checked.`, 'ok');
    return;
  }
  goTo(next);
}

export function uncheck() {
  const i = get().selectedCue;
  if (i < 0 || !get().project.cues[i]?.checked) return;
  setChecked(i, false, 'Uncheck line');
}

export function goNextUnchecked() {
  const { project, selectedCue } = get();
  const next = nextUnchecked(project.cues, selectedCue);
  if (next < 0) setStatus('All lines are checked.', 'ok');
  else goTo(next);
}

export async function clearChecks() {
  const n = checkedCount(get().project.cues);
  if (!n) return;
  const answer = await ask({
    title: 'Clear Checks',
    message: `Remove the check mark from ${n.toLocaleString(uiLocale())} lines? You can undo this.`,
    buttons: [
      { label: 'Clear', value: 'clear', kind: 'danger' },
      { label: 'Cancel', value: 'cancel' },
    ],
    cancelValue: 'cancel',
  });
  if (answer !== 'clear') return;
  editCues('Clear checks', (cues) =>
    cues.map((c) => {
      if (!c.checked) return c;
      const { checked: _c, ...rest } = c;
      return rest;
    }),
  );
}

export function setReviewAutoplay(on: boolean) {
  updateSettings((s) => ({ ...s, reviewAutoplay: on }));
}
