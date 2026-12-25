import * as native from '../lib/native';
import { parseSubtitles } from '../lib/subformats';
import { parseProject } from '../lib/project';
import { SUBTITLE_EXTS, baseName, extName } from '../lib/paths';
import { setCueText } from '../lib/cues';
import { uiLocale } from '../lib/format';
import { alertError, generalDefault, get, set, setStatus } from './store';
import { editCues } from './edit';

export async function compareWithFileDialog() {
  if (!get().project.cues.length) {
    setStatus('There are no lines to compare yet.', 'warn');
    return;
  }
  const path = await native.pickFile('Compare with Subtitle File', [{ name: 'Subtitles (.srt, .ass, .vtt)', extensions: SUBTITLE_EXTS }]);
  if (!path) return;
  try {
    const { text } = await native.readTextFile(path);
    set({ compare: { label: baseName(path, true), cues: parseSubtitles(text, extName(path)), byId: false }, modal: 'compare' });
  } catch (e) {
    await alertError("Couldn't Open Subtitles", e);
  }
}

export async function compareWithBackup(path: string, savedAt: number) {
  try {
    const { text } = await native.readTextFile(path);
    const { cues } = parseProject(text, generalDefault(get().settings));
    set({ compare: { label: `Backup ${new Date(savedAt).toLocaleString(uiLocale())}`, cues, byId: true }, modal: 'compare' });
  } catch (e) {
    await alertError("Couldn't Open Backup", e);
  }
}

export function applyCompared(rows: { index: number; other: string }[], field: 'text' | 'tr') {
  if (!rows.length) return;
  editCues(rows.length === 1 ? 'Use compared line' : 'Use compared lines', (cues) => rows.reduce((cs, r) => setCueText(cs, r.index, field, r.other), cues));
  setStatus(`Replaced ${rows.length.toLocaleString(uiLocale())} ${rows.length === 1 ? 'line' : 'lines'}. Ctrl+Z undoes it.`, 'ok');
}
