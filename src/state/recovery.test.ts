import { expect, it, vi } from 'vitest';

vi.mock('../lib/native', async (orig) => ({
  ...(await orig<typeof import('../lib/native')>()),
  writeTextFile: vi.fn(async () => {
    throw new Error('locked');
  }),
  backupProject: vi.fn(async () => {}),
  saveRecovery: vi.fn(async () => {}),
  clearRecovery: vi.fn(async () => {}),
}));

import * as native from '../lib/native';
import { createProject } from '../lib/project';
import { get, set } from './store';
import { autosaveNow, parseRecovery } from './projectFile';

it('A failed autosave keeps the original path in the recovery file', async () => {
  set({ project: createProject('G'), path: 'C:/w/a.scenescribe', dirty: true, revision: 2, dialog: null, settings: { ...get().settings, autosave: true } });
  const done = autosaveNow();
  await vi.waitFor(() => expect(get().dialog).not.toBeNull());
  get().dialog!.resolve('ok');
  await done;
  const text = vi.mocked(native.saveRecovery).mock.calls.at(-1)![0];
  expect(parseRecovery(text).path).toBe('C:/w/a.scenescribe');
});

it('Reads old recovery files (project only)', () => {
  expect(parseRecovery('{"version":1}')).toEqual({ path: null, project: '{"version":1}' });
});
