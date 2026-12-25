import * as native from '../lib/native';
import { applySeries, parseSeries, serializeSeries, SERIES_EXT, SERIES_EXTS, type SeriesPart, type SeriesSettings } from '../lib/series';
import { PROJECT_EXTS } from '../lib/project';
import { baseName, extName, mediaTitle } from '../lib/paths';
import { alertError, generalDefault, get, set, setStatus } from './store';
import { editProject } from './edit';
import { folderOf } from './exportSubs';

export interface SeriesDraft extends SeriesSettings {
  title: string;
  path: string;
}

function workTitle(): string {
  const { project: p, path } = get();
  return p.media.path ? mediaTitle(p.media.path, p.media.kind) : path ? baseName(path) : 'Project';
}

export async function exportSeries() {
  const { project: p, path } = get();
  const dir = p.media.path ? folderOf(p.media.path) : path ? folderOf(path) : '';
  const target = await native.pickSavePath('Export Project Settings', `${dir}${workTitle()}.${SERIES_EXT}`, [{ name: 'Scenescribe Project Settings', extensions: [SERIES_EXT] }]);
  if (!target) return;
  const file = extName(target).toLowerCase() === SERIES_EXT ? target : `${target}.${SERIES_EXT}`;
  try {
    await native.writeTextFile(file, serializeSeries(p, workTitle()));
    setStatus(`Project settings saved (${p.characters.length} characters, ${p.glossary.length} terms): ${file}`, 'ok');
  } catch (e) {
    await alertError("Couldn't Save Project Settings", e);
  }
}

export async function importSeriesDialog() {
  const path = await native.pickFile('Import Project Settings', [{ name: 'Series or Project', extensions: [...SERIES_EXTS, ...PROJECT_EXTS] }]);
  if (!path) return;
  try {
    const f = await native.readTextFile(path);
    const s = parseSeries(f.text, generalDefault(get().settings));
    set({ seriesDraft: { ...s, title: s.title || baseName(path), path }, modal: 'series' });
  } catch (e) {
    await alertError("Couldn't Read Project Settings", e);
  }
}

export function applySeriesDraft(parts: SeriesPart[]) {
  const draft = get().seriesDraft;
  if (!draft || !parts.length) return;
  let added = { characters: 0, terms: 0 };
  editProject('Import project settings', (p) => {
    const r = applySeries(p, draft, parts);
    added = { characters: r.characters, terms: r.terms };
    return r.project;
  });
  set({ modal: null, seriesDraft: null });
  setStatus(
    `Imported settings from "${draft.title}"${added.characters ? ` · ${added.characters} characters` : ''}${added.terms ? ` · ${added.terms} terms` : ''}. Undo with Ctrl+Z.`,
    'ok',
  );
}
