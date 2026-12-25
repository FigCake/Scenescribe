import { beforeEach, expect, it, vi } from 'vitest';

const pending: (() => void)[] = [];
vi.mock('../lib/native', async (orig) => {
  const real = await orig<typeof import('../lib/native')>();
  return {
    ...real,
    writeTextFile: vi.fn(() => new Promise<void>((r) => pending.push(r))),
    backupProject: vi.fn(async () => {}),
    clearRecovery: vi.fn(async () => {}),
    saveRecovery: vi.fn(async () => {}),
  };
});

import * as native from '../lib/native';
import { createProject } from '../lib/project';
import { get, set } from './store';
import { writeProject } from './projectFile';

beforeEach(() => {
  pending.length = 0;
  vi.mocked(native.clearRecovery).mockClear();
  set({ project: createProject('G'), path: 'C:/a.scenescribe', dirty: true, revision: 1 });
});

it('A late autosave does not undo a Save As path chosen meanwhile', async () => {
  const auto = writeProject('C:/a.scenescribe', { quiet: true });
  await Promise.resolve();
  const saveAs = writeProject('C:/b.scenescribe');
  await vi.waitFor(() => expect(pending.length).toBe(2));
  pending[1]();
  await saveAs;
  expect(get().path).toBe('C:/b.scenescribe');
  pending[0]();
  await auto;
  expect(get().path).toBe('C:/b.scenescribe');
});

it('Opening another project during autosave: the late save does not touch the new project\'s path or recovery file', async () => {
  const auto = writeProject('C:/a.scenescribe', { quiet: true });
  await vi.waitFor(() => expect(pending.length).toBe(1));
  set({ project: createProject('G'), path: null, dirty: true, revision: 2 });
  pending[0]();
  await auto;
  expect(get().path).toBeNull();
  expect(get().dirty).toBe(true);
  expect(native.clearRecovery).not.toHaveBeenCalled();
});
