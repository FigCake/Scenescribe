import { expect, it, vi } from 'vitest';

const files = new Map<string, string>();
let failWrite = false;
vi.mock('../lib/native', async (orig) => {
  const real = await orig<typeof import('../lib/native')>();
  return {
    ...real,
    readTextFile: vi.fn(async (path: string) => {
      const text = files.get(path);
      if (text === undefined) throw new Error('missing');
      return { text, encoding: 'UTF-8' };
    }),
    writeTextFile: vi.fn(async (path: string, text: string) => {
      if (failWrite) throw new Error('disk full');
      files.set(path, text);
    }),
  };
});

import { createProject } from '../lib/project';
import { serializeSeriesFile } from '../lib/seriesFile';
import { get, set, updateProject } from './store';
import { joinSeries, leaveSeries, startSeriesSync } from './seriesLink';
import { redo, undo } from './edit';

it('Changing a shared item and moving straight to another episode writes the series file first, and the next episode gets it', async () => {
  const S = 'C:/s/show.scenescribe-series';
  const base = { ...createProject('G'), seriesPath: S };
  files.set(S, serializeSeriesFile('Show', base, []));
  set({ project: { ...base }, path: 'C:/s/ep1.scenescribe', series: { path: S, title: 'Show', episodes: [] } });
  startSeriesSync();
  updateProject((p) => ({ ...p, glossary: [{ source: 'Joanna', target: '조안나' }] }));
  set({ project: { ...createProject('G'), seriesPath: S, createdAt: 'other' }, path: 'C:/s/ep2.scenescribe' });
  await vi.waitFor(() => expect(JSON.parse(files.get(S)!).glossary).toEqual([{ source: 'Joanna', target: '조안나' }]));
  await vi.waitFor(() => expect(get().project.glossary).toEqual([{ source: 'Joanna', target: '조안나' }]));
  expect(get().path).toBe('C:/s/ep2.scenescribe');
});

it('Removing from a series says so when the series file cannot be updated (not silent)', async () => {
  const S = 'C:/s/show2.scenescribe-series';
  const base = { ...createProject('G'), seriesPath: S };
  files.set(S, serializeSeriesFile('Show', base, []));
  set({ project: { ...base }, path: 'C:/s/ep1.scenescribe', series: { path: S, title: 'Show', episodes: [{ file: 'ep1.scenescribe', title: 'ep1' }] } });
  failWrite = true;
  try {
    await leaveSeries();
  } finally {
    failWrite = false;
  }
  expect(get().project.seriesPath).toBeNull();
  expect(get().status?.text).toContain("couldn't update the series file");
  expect(get().status?.kind).toBe('warn');
});

it('Undoing "Add to Series" leaves the series and keeps its shared settings; redo joins again', async () => {
  const S = 'C:/s/show3.scenescribe-series';
  const P = 'C:/s/new.scenescribe';
  const shared = [{ source: 'Anna', target: '안나' }];
  files.set(S, serializeSeriesFile('Show', { ...createProject('G'), glossary: shared }, [{ file: 'ep1.scenescribe', title: 'ep1' }]));
  const onDisk = () => JSON.parse(files.get(S)!);
  const listed = () => onDisk().episodes.map((e: { file: string }) => e.file);
  set({ project: { ...createProject('G'), createdAt: 'mine', glossary: [{ source: 'x', target: 'y' }] }, path: P, series: null });
  await new Promise((r) => setTimeout(r, 0));
  const joined = joinSeries(S);
  await vi.waitFor(() => expect(get().dialog).not.toBeNull());
  get().dialog!.resolve('go');
  await joined;
  expect(listed()).toEqual(['ep1.scenescribe', 'new.scenescribe']);
  await vi.waitFor(() => expect(get().series?.episodes).toHaveLength(2));

  undo();
  await vi.waitFor(() => expect(listed()).toEqual(['ep1.scenescribe']));
  await new Promise((r) => setTimeout(r, 1000));
  expect(get().project.seriesPath).toBeNull();
  expect(get().project.glossary).toEqual([{ source: 'x', target: 'y' }]);
  expect(get().series).toBeNull();
  expect(onDisk().glossary).toEqual(shared);

  redo();
  await vi.waitFor(() => expect(listed()).toEqual(['ep1.scenescribe', 'new.scenescribe']));
  expect(get().project.glossary).toEqual(shared);
  await vi.waitFor(() => expect(get().series?.episodes).toHaveLength(2));
});
