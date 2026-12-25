import * as native from '../lib/native';
import { projectSwitched } from './session';
import { PROJECT_EXT, type Project } from '../lib/project';
import { baseName, extName, mediaTitle, VIDEO_EXTS, AUDIO_EXTS } from '../lib/paths';
import { addEpisode, parseSeriesFile, removeEpisode, resolveFrom, serializeSeriesFile, sharedChanged, withShared, type Episode, type SeriesFile, type Shared } from '../lib/seriesFile';
import { SERIES_EXT, SERIES_EXTS } from '../lib/series';
import { freePath, projectFromTemplate } from '../lib/queue';
import { alertError, ask, generalDefault, get, set, setStatus, updateProject, useStore } from './store';
import { editProject } from './edit';
import { confirmDiscard, openProject, saveAs, writeProject } from './projectFile';
import { setMedia } from './media';
import { folderOf } from './exportSubs';

export interface LoadedSeries {
  path: string;
  title: string;
  episodes: Episode[];
}

const SERIES_FILTER = [{ name: 'Scenescribe Series', extensions: SERIES_EXTS }];

let pulling = false;
let pushTimer: ReturnType<typeof setTimeout> | undefined;
let pushing: Promise<void> = Promise.resolve();

export function openSeriesHub() {
  set({ modal: 'seriesHub' });
}

async function readSeries(path: string): Promise<SeriesFile> {
  const f = await native.readTextFile(path);
  return parseSeriesFile(f.text, generalDefault(get().settings));
}

async function writeSeries(path: string, title: string, p: Shared, episodes: Episode[]) {
  await native.writeTextFile(path, serializeSeriesFile(title, p, episodes));
}

export async function pullSeries() {
  const p = get().project;
  if (!p.seriesPath) {
    if (get().series) set({ series: null });
    return;
  }
  const path = p.seriesPath;
  try {
    const s = await readSeries(path);
    if (get().project.seriesPath !== path) return;
    pulling = true;
    try {
      updateProject((cur) => withShared(cur, s));
    } finally {
      pulling = false;
    }
    set({ series: { path, title: s.title, episodes: s.episodes } });
  } catch (e) {
    set({ series: null });
    setStatus(`Couldn't open the series file (${baseName(path, true)}). If it moved, re-add it from File → Series. (${e instanceof Error ? e.message : String(e)})`, 'warn');
  }
}

export async function pushSeries() {
  return pushSeriesOf(get().project, get().series);
}

function pushSeriesOf(p: Project, loaded: LoadedSeries | null): Promise<void> {
  clearTimeout(pushTimer);
  pushTimer = undefined;
  pushing = pushing.then(() => writeShared(p, loaded));
  return pushing;
}

async function writeShared(p: Project, loaded: LoadedSeries | null) {
  if (!p.seriesPath || !loaded || loaded.path !== p.seriesPath) return;
  let episodes = loaded.episodes;
  let title = loaded.title;
  try {
    const onDisk = await readSeries(p.seriesPath);
    for (const e of onDisk.episodes) episodes = addEpisode(episodes, p.seriesPath, resolveFrom(p.seriesPath, e.file), e.title);
    title = loaded.title || onDisk.title;
  } catch {
  }
  try {
    await writeSeries(p.seriesPath, title, p, episodes);
    if (get().series?.path === p.seriesPath) set({ series: { ...get().series!, episodes } });
  } catch (e) {
    setStatus(`Couldn't save the series file: ${e instanceof Error ? e.message : String(e)}`, 'error');
  }
}

function followUndo(from: string | null, to: string | null, projectPath: string): Promise<void> {
  pushing = pushing.then(async () => {
    try {
      if (from) {
        const s = await readSeries(from);
        await writeSeries(from, s.title, s, removeEpisode(s.episodes, from, projectPath));
      }
      if (to) {
        const s = await readSeries(to);
        await writeSeries(to, s.title, s, addEpisode(s.episodes, to, projectPath, episodeTitle(get().project, projectPath)));
        await pullSeries();
      }
    } catch (e) {
      setStatus(`Couldn't update the series file: ${e instanceof Error ? e.message : String(e)}`, 'warn');
    }
  });
  return pushing;
}

export function startSeriesSync() {
  useStore.subscribe((s, prev) => {
    if (s.project === prev.project) return;
    const switched = s.path !== prev.path || s.project.createdAt !== prev.project.createdAt;
    if (switched || s.project.seriesPath !== prev.project.seriesPath) {
      const flush = pushTimer !== undefined ? pushSeriesOf(prev.project, prev.series) : pushing;
      void flush.then(() => pullSeries());
      if (!switched && !pulling && s.path) void followUndo(prev.project.seriesPath, s.project.seriesPath, s.path);
      return;
    }
    if (pulling || !s.project.seriesPath || !sharedChanged(s.project, prev.project)) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => void pushSeries(), 800);
  });
}

async function ensureSaved(): Promise<string | null> {
  if (get().path) return get().path;
  const answer = await ask({
    title: 'Save the Project First',
    message: 'The project must be saved to a file before it can be added to a series.',
    buttons: [
      { label: 'Save', value: 'save', kind: 'primary' },
      { label: 'Cancel', value: 'cancel' },
    ],
    cancelValue: 'cancel',
  });
  if (answer !== 'save' || !(await saveAs())) return null;
  return get().path;
}

function episodeTitle(p: Project, path: string): string {
  return p.media.path ? mediaTitle(p.media.path, p.media.kind) : baseName(path);
}

export async function createSeries() {
  const projectPath = await ensureSaved();
  if (!projectPath) return;
  const p = get().project;
  const title = episodeTitle(p, projectPath).replace(/[\s._-]*(e|ep|episode|화|회)?\s*\d+$/i, '') || 'Series';
  const target = await native.pickSavePath('Create Series', `${folderOf(projectPath)}${title}.${SERIES_EXT}`, SERIES_FILTER);
  if (!target) return;
  const path = extName(target).toLowerCase() === SERIES_EXT ? target : `${target}.${SERIES_EXT}`;
  const episodes = addEpisode([], path, projectPath, episodeTitle(p, projectPath));
  try {
    await writeSeries(path, title, p, episodes);
  } catch (e) {
    await alertError("Couldn't Create Series", e);
    return;
  }
  pulling = true;
  try {
    updateProject((cur) => ({ ...cur, seriesPath: path }));
  } finally {
    pulling = false;
  }
  set({ series: { path, title, episodes } });
  await writeProject(projectPath, { quiet: true });
  setStatus(`Created series "${title}" with this project as episode 1.`, 'ok');
}

export async function joinSeriesDialog() {
  const path = await native.pickFile('Add to Series', SERIES_FILTER);
  if (path) await joinSeries(path);
}

export async function joinSeries(path: string) {
  let s: SeriesFile;
  try {
    s = await readSeries(path);
  } catch (e) {
    await alertError("Couldn't Read Series File", e);
    return;
  }
  const answer = await ask({
    title: `Add to "${s.title || baseName(path)}"?`,
    message:
      "This project's settings (prompts, characters, glossary, hints, style, transcription settings, spelling rules) will be replaced by the series settings. Prompts, characters, and glossary can be undone with Ctrl+Z.",
    buttons: [
      { label: 'Add to Series', value: 'go', kind: 'primary' },
      { label: 'Cancel', value: 'cancel' },
    ],
    cancelValue: 'cancel',
  });
  if (answer !== 'go') return;
  const projectPath = await ensureSaved();
  if (!projectPath) return;
  const episodes = addEpisode(s.episodes, path, projectPath, episodeTitle(get().project, projectPath));
  pulling = true;
  try {
    editProject('Add to series', (p) => ({ ...withShared(p, s), seriesPath: path }));
  } finally {
    pulling = false;
  }
  set({ series: { path, title: s.title, episodes } });
  await writeSeries(path, s.title, get().project, episodes).catch((e) => alertError("Couldn't Save Series File", e));
  await writeProject(projectPath, { quiet: true });
  setStatus(`Added to "${s.title}" (${episodes.length} episodes).`, 'ok');
}

export async function leaveSeries() {
  const p = get().project;
  const loaded = get().series;
  if (!p.seriesPath) return;
  let written = true;
  if (loaded && get().path) {
    const episodes = removeEpisode(loaded.episodes, p.seriesPath, get().path!);
    written = await writeSeries(p.seriesPath, loaded.title, p, episodes).then(
      () => true,
      () => false,
    );
  }
  pulling = true;
  try {
    updateProject((cur) => ({ ...cur, seriesPath: null }));
  } finally {
    pulling = false;
  }
  set({ series: null });
  if (written) setStatus('Removed from the series. Current project settings are kept.', 'ok');
  else setStatus("Removed from the series, but couldn't update the series file: this episode may still be listed in it.", 'warn');
}

export function renameSeries(title: string) {
  const loaded = get().series;
  if (!loaded) return;
  set({ series: { ...loaded, title } });
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => void pushSeries(), 800);
}

export async function addEpisodeToSeries(projectPath: string) {
  const p = get().project;
  const loaded = get().series;
  if (!p.seriesPath || !loaded) return;
  set({ series: { ...loaded, episodes: addEpisode(loaded.episodes, p.seriesPath, projectPath, episodeTitle(p, projectPath)) } });
  await pushSeries();
}

export async function openEpisode(e: Episode) {
  const loaded = get().series;
  if (!loaded) return;
  const path = resolveFrom(loaded.path, e.file);
  if (path === get().path) return;
  if (!(await confirmDiscard('opening another episode'))) return;
  set({ modal: null });
  await openProject(path);
}

export async function newEpisodeDialog() {
  const video = await native.pickFile('New Episode: Choose Video or Audio', [{ name: 'Video and Audio', extensions: [...VIDEO_EXTS, ...AUDIO_EXTS] }]);
  if (!video) return;
  if (!(await confirmDiscard('creating a new episode'))) return;
  const template = get().project;
  set({ project: projectFromTemplate(template), path: null, dirty: false, savedAt: null, selectedCue: -1, sample: null, editing: null, revision: get().revision + 1 });
  projectSwitched();
  if (!(await setMedia(video))) return;
  const p = get().project;
  const exists = (x: string) =>
    native.pathInfo(x).then(
      (i) => i.exists,
      () => true,
    );
  const projectPath = await freePath(`${folderOf(p.media.path!)}${mediaTitle(p.media.path!, p.media.kind)}.${PROJECT_EXT}`, exists);
  if (!(await writeProject(projectPath, { quiet: true }))) return;
  await addEpisodeToSeries(projectPath);
  set({ modal: null });
  setStatus(`New episode created: ${baseName(projectPath, true)}. Ready to transcribe.`, 'ok');
}
