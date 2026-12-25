import * as native from '../lib/native';
import { isProjectPath } from '../lib/project';
import { SUBTITLE_EXTS, extName } from '../lib/paths';
import { SERIES_EXTS } from '../lib/series';
import { buildSystemPrompt, DEFAULT_GENERAL } from '../lib/prompts';
import { ask, generalDefault, get, setStatus, updateSettings } from './store';
import { editProject } from './edit';
import { addToQueue } from './queue';
import { joinSeries } from './seriesLink';
import { confirmDiscard, openProject } from './projectFile';
import { blockedByTask, importSubtitles, setMedia } from './media';
import { flushSettings } from './settings';
import { uiLocale } from '../lib/format';

export { autosaveNow, clearRecent, confirmDiscard, newProject, openBackups, openProject, openProjectDialog, openRecent, restoreBackup, save, saveAs, writeProject } from './projectFile';
export { importEmbeddedSubtitles, importSubtitles, importSubtitlesDialog, openMediaDialog, setMedia } from './media';

export async function handleDrop(paths: string[]) {
  const path = paths[0];
  if (!path) return;
  if (get().dialog) return;
  if (get().modal === 'queue') {
    addToQueue(paths.filter((p) => !isProjectPath(p) && !SUBTITLE_EXTS.includes(extName(p)) && !SERIES_EXTS.includes(extName(p))));
    return;
  }
  const ext = extName(path);
  if (isProjectPath(path)) {
    if (await confirmDiscard('opening another project')) await openProject(path);
  } else if (SERIES_EXTS.includes(ext)) {
    await joinSeries(path);
  } else if (SUBTITLE_EXTS.includes(ext)) {
    await importSubtitles(path);
  } else if (!blockedByTask()) {
    await setMedia(path);
  }
}

export async function saveGeneralAsGlobal() {
  const text = get().project.prompts.general;
  updateSettings((s) => ({ ...s, globalGeneral: text }));
  setStatus('Saved as the global default. New projects will use these guidelines.', 'ok');
}

export async function resetGeneral() {
  const answer = await ask({
    title: 'Reset Guidelines',
    message: 'Reset this project\'s guidelines to:',
    buttons: [
      { label: 'Saved Global Default', value: 'global', kind: 'primary' },
      { label: 'Built-in Default', value: 'builtin' },
      { label: 'Cancel', value: 'cancel' },
    ],
    cancelValue: 'cancel',
  });
  if (answer === 'cancel') return;
  const text = answer === 'global' ? generalDefault(get().settings) : DEFAULT_GENERAL;
  editProject('Reset guidelines', (p) => ({ ...p, prompts: { ...p.prompts, general: text } }));
}

export async function showPromptPreview() {
  const { project } = get();
  const text = buildSystemPrompt(project);
  await ask({
    title: 'Prompt Preview',
    message: `The prompt sent to the AI when translating (${text.length.toLocaleString(uiLocale())} characters).`,
    detail: text,
    buttons: [{ label: 'Close', value: 'ok', kind: 'primary' }],
    cancelValue: 'ok',
  });
}

export async function toggleAlwaysOnTop() {
  const on = !get().settings.alwaysOnTop;
  updateSettings((s) => ({ ...s, alwaysOnTop: on }));
  await native.setAlwaysOnTop(on).catch(() => {});
  setStatus(on ? 'Always on top: on' : 'Always on top: off');
}

export async function onCloseRequested(): Promise<boolean> {
  const ok = await confirmDiscard('exiting');
  if (ok) await flushSettings();
  return ok;
}

export async function quit() {
  await native.quitApp();
}
