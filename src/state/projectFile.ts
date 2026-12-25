import { commitPending } from './pendingEdit';
import * as native from '../lib/native';
import { projectSwitched } from './session';
import { parseProject, PROJECT_EXT, PROJECT_EXTS, isProjectPath, serializeProject, type Project } from '../lib/project';
import { baseName, dirOf, extName, mediaTitle, relativePath, resolvePath } from '../lib/paths';
import { alertError, ask, generalDefault, get, newProjectFor, set, setStatus, updateSettings, useStore } from './store';
import { cancelJob, probeCurrentMedia } from './audio';
import { uiLocale } from '../lib/format';

const PROJECT_FILTER = [{ name: 'Scenescribe Project', extensions: PROJECT_EXTS }];
const SAVE_FILTER = [{ name: 'Scenescribe Project', extensions: [PROJECT_EXT] }];
export const MAX_RECENT = 10;

export function warnFailure(what: string, e: unknown) {
  const msg = e instanceof Error ? e.message : String(e);
  native.logMessage('warn', `${what}: ${msg}`);
  setStatus(`${what}: ${msg.split('\n')[0]}`, 'warn');
}

let autosaveTimer: ReturnType<typeof setTimeout> | undefined;

export function startAutosave() {
  useStore.subscribe((s, prev) => {
    if (s.revision === prev.revision) return;
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => void autosaveNow(), 1200);
  });
}

export async function autosaveNow() {
  clearTimeout(autosaveTimer);
  const s = get();
  if (!s.dirty) return;
  if (s.path && s.settings.autosave && (await writeProject(s.path, { quiet: true }))) return;
  const now = get();
  if (!now.dirty) return;
  await native.saveRecovery(recoveryText(now.project, now.path)).catch((e) => warnFailure("Couldn't save the recovery file", e));
}

export function recoveryText(project: Project, path: string | null): string {
  return JSON.stringify({ recoveryOf: path, savedAt: Date.now(), project: serializeProject(project) });
}

export function parseRecovery(text: string): { path: string | null; project: string } {
  try {
    const o = JSON.parse(text);
    if (o && typeof o === 'object' && 'recoveryOf' in o && typeof o.project === 'string') {
      return { path: typeof o.recoveryOf === 'string' && o.recoveryOf ? o.recoveryOf : null, project: o.project };
    }
  } catch {}
  return { path: null, project: text };
}

const BACKUP_EVERY_MS = 10 * 60_000;
const lastBackup = new Map<string, number>();

async function backupBeforeWrite(path: string, quiet: boolean) {
  const last = lastBackup.get(path) ?? 0;
  if (quiet && Date.now() - last < BACKUP_EVERY_MS) return;
  lastBackup.set(path, Date.now());
  await native.backupProject(path).catch((e) => warnFailure("Couldn't back up the project", e));
}

let autosaveFailing = false;

export async function writeProject(path: string, opts: { quiet?: boolean } = {}): Promise<boolean> {
  if (!opts.quiet) commitPending();
  const { project, revision, path: startPath } = get();
  await backupBeforeWrite(path, !!opts.quiet);
  try {
    await native.writeTextFile(path, serializeProject(withMediaRel(project, path)));
  } catch (e) {
    if (opts.quiet && autosaveFailing) {
      setStatus(`Autosave failed: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`, 'warn');
    } else {
      await alertError("Couldn't Save Project", e);
    }
    if (opts.quiet) autosaveFailing = true;
    return false;
  }
  autosaveFailing = false;
  if (get().path !== startPath || get().project.createdAt !== project.createdAt) return true;
  const stillSame = get().revision === revision;
  set({ path, dirty: stillSame ? false : get().dirty, savedAt: Date.now() });
  await native.clearRecovery().catch(() => {});
  addRecent(path);
  if (!opts.quiet) setStatus(`Saved: ${baseName(path, true)}`, 'ok');
  return true;
}

function withMediaRel(project: Project, projectPath: string): Project {
  const { rel: _old, ...media } = project.media;
  const rel = media.path ? relativePath(dirOf(projectPath), media.path) : null;
  return { ...project, media: rel ? { ...media, rel } : media };
}

export async function locateMedia(media: Project['media'], projectPath: string): Promise<string | null> {
  if (!media.path) return null;
  const exists = async (p: string) => !!(await native.pathInfo(p).catch(() => null))?.exists;
  if (await exists(media.path)) return null;
  const dir = dirOf(projectPath);
  const tries = [media.rel ? resolvePath(dir, media.rel) : null, resolvePath(dir, baseName(media.path, true))];
  for (const t of tries) if (t && t !== media.path && (await exists(t))) return t;
  return null;
}

export async function save(): Promise<boolean> {
  const { path } = get();
  if (!path) return saveAs();
  return writeProject(path);
}

export async function saveAs(): Promise<boolean> {
  const { project, path } = get();
  const current = path && extName(path) !== PROJECT_EXT ? `${path.slice(0, path.length - extName(path).length)}${PROJECT_EXT}` : path;
  const suggested = current ?? `${project.media.path ? mediaTitle(project.media.path, project.media.kind) : 'New Project'}.${PROJECT_EXT}`;
  const target = await native.pickSavePath('Save Project', suggested, SAVE_FILTER);
  if (!target) return false;
  const withExt = isProjectPath(target) ? target : `${target}.${PROJECT_EXT}`;
  return writeProject(withExt);
}

let leaveHook: (() => Promise<void>) | null = null;

export function setLeaveHook(fn: () => Promise<void>) {
  leaveHook = fn;
}

export async function confirmDiscard(action: string): Promise<boolean> {
  commitPending();
  if (!(await stopRunningJob(action))) return false;
  await leaveHook?.();
  await autosaveNow();
  const { dirty, path } = get();
  if (!dirty) return true;
  const name = path ? baseName(path, true) : 'Untitled';
  const answer = await ask({
    title: 'Unsaved Changes',
    message: `Save changes to "${name}" before ${action}?`,
    buttons: [
      { label: 'Save', value: 'save', kind: 'primary' },
      { label: "Don't Save", value: 'discard', kind: 'danger' },
      { label: 'Cancel', value: 'cancel' },
    ],
    cancelValue: 'cancel',
  });
  if (answer === 'cancel') return false;
  if (answer === 'save') return save();
  await native.clearRecovery().catch(() => {});
  return true;
}

export async function stopRunningJob(action: string): Promise<boolean> {
  const busy = () => !!get().job || !!get().flow || get().queue.running;
  if (!busy()) return true;
  const answer = await ask({
    title: 'Task in Progress',
    message: `"${get().job?.label ?? (get().queue.running ? 'Batch Queue' : 'A task')}" is still running. Stop it before ${action}?`,
    buttons: [
      { label: 'Stop', value: 'stop', kind: 'danger' },
      { label: 'Cancel', value: 'cancel' },
    ],
    cancelValue: 'cancel',
  });
  if (answer !== 'stop') return false;
  if (get().queue.running) set({ queue: { ...get().queue, stopping: true } });
  for (let waited = 0; busy() && waited < STOP_WAIT_MS; waited += 50) {
    if (get().job && !get().job!.cancelRequested) await cancelJob();
    await new Promise((r) => setTimeout(r, 50));
  }
  return !busy();
}

const STOP_WAIT_MS = 15_000;

export async function newProject() {
  if (!(await confirmDiscard('creating a new project'))) return;
  set({
    project: newProjectFor(get().settings),
    path: null,
    dirty: false,
    savedAt: null,
    selectedCue: -1,
    sample: null,
    editing: null,
  });
  projectSwitched();
  void probeCurrentMedia();
  updateSettings((s) => ({ ...s, lastProjectPath: null }));
  setStatus('New project created.');
}

export async function openProjectDialog() {
  if (!(await confirmDiscard('opening another project'))) return;
  const path = await native.pickFile('Open Project', PROJECT_FILTER);
  if (path) await openProject(path);
}

export async function openProject(path: string, opts: { quiet?: boolean } = {}): Promise<boolean> {
  try {
    const { text } = await native.readTextFile(path);
    let project = parseProject(text, generalDefault(get().settings));
    const moved = await locateMedia(project.media, path);
    if (moved) project = { ...project, media: { path: moved, kind: project.media.kind } };
    set({ project, path, dirty: !!moved, savedAt: null, selectedCue: -1, sample: null, editing: null, revision: get().revision + 1 });
    projectSwitched();
    void probeCurrentMedia();
    await native.clearRecovery().catch(() => {});
    addRecent(path);
    setStatus(moved ? `Opened: ${baseName(path, true)} · video found at ${moved}` : `Opened: ${baseName(path, true)}`, 'ok');
    return true;
  } catch (e) {
    if (await definitelyGone(path)) removeRecent(path);
    if (opts.quiet) {
      setStatus("Couldn't open the last project. Started a new one.", 'warn');
      return false;
    }
    await alertError("Couldn't Open Project", e);
    return false;
  }
}

async function definitelyGone(path: string): Promise<boolean> {
  const file = await native.pathInfo(path).catch(() => null);
  if (!file || file.exists) return false;
  return !!(await native.pathInfo(dirOf(path)).catch(() => null))?.exists;
}

export async function openRecent(path: string) {
  if (path === get().path) return;
  if (!(await confirmDiscard('opening another project'))) return;
  await openProject(path);
}

function addRecent(path: string) {
  updateSettings((s) => ({
    ...s,
    lastProjectPath: path,
    recent: [path, ...s.recent.filter((r) => r !== path)].slice(0, MAX_RECENT),
  }));
}

function removeRecent(path: string) {
  updateSettings((s) => ({
    ...s,
    recent: s.recent.filter((r) => r !== path),
    lastProjectPath: s.lastProjectPath === path ? null : s.lastProjectPath,
  }));
}

export function clearRecent() {
  updateSettings((s) => ({ ...s, recent: [] }));
}

export function openBackups() {
  if (!get().path) {
    setStatus('Save the project first. Backups are kept for saved projects.', 'warn');
    return;
  }
  set({ modal: 'backups' });
}

export async function restoreBackup(backupPath: string, savedAt: number) {
  const path = get().path;
  if (!path) return;
  if (!(await confirmDiscard('restoring a backup'))) return;
  await native.backupProject(path).catch((e) => warnFailure("Couldn't back up the project", e));
  lastBackup.set(path, Date.now());
  try {
    const { text } = await native.readTextFile(backupPath);
    const project = parseProject(text, generalDefault(get().settings));
    set({ project, path, dirty: true, savedAt: null, selectedCue: -1, sample: null, editing: null, modal: null, revision: get().revision + 1 });
    projectSwitched();
    void probeCurrentMedia();
    setStatus(`Restored the backup from ${new Date(savedAt).toLocaleString(uiLocale())}. Save to keep it.`, 'ok');
  } catch (e) {
    await alertError("Couldn't Restore Backup", e);
  }
}
