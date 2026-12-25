import { expect, it, vi } from 'vitest';

vi.mock('../lib/native', async (orig) => ({
  ...(await orig<typeof import('../lib/native')>()),
  saveRecovery: vi.fn(async () => {}),
  clearRecovery: vi.fn(async () => {}),
}));

import { createProject } from '../lib/project';
import { get, set } from './store';
import { confirmDiscard } from './projectFile';

it('Asks about unsaved changes even after exporting subtitles (notes and glossary are not in the subtitles)', async () => {
  set({ project: createProject('G'), path: null, dirty: true, revision: 3, exportedRevision: 3, dialog: null });
  const done = confirmDiscard('exiting');
  await vi.waitFor(() => expect(get().dialog?.title).toBe('Unsaved Changes'));
  get().dialog!.resolve('cancel');
  expect(await done).toBe(false);
});
