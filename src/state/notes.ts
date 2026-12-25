import { askText, get, setStatus } from './store';
import { editCues } from './edit';
import { selectCue } from './player';

export async function editNote() {
  const { project, selectedCue } = get();
  const c = project.cues[selectedCue];
  if (!c) return;
  const text = await askText('Line Note', `Note for line ${selectedCue + 1}. Notes stay in the project and are never exported. Leave empty to remove.`, c.note ?? '', 'e.g. Check this name with the director', 'Save');
  if (text === null || text === (c.note ?? '')) return;
  const id = c.id;
  editCues(text ? 'Edit note' : 'Remove note', (cues) =>
    cues.map((x) => {
      if (x.id !== id) return x;
      if (text) return { ...x, note: text };
      const { note: _n, ...rest } = x;
      return rest;
    }),
  );
}

export function nextNote() {
  const { project, selectedCue } = get();
  const cues = project.cues;
  for (let k = 1; k <= cues.length; k++) {
    const i = (selectedCue + k + cues.length) % cues.length;
    if (cues[i].note) {
      selectCue(i);
      return;
    }
  }
  setStatus('No lines have notes. Add one with Ctrl+Shift+N.', 'info');
}
