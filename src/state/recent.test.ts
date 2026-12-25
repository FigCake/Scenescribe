import { expect, it, vi } from 'vitest';

const present = new Set<string>();
vi.mock('../lib/native', async (orig) => ({
  ...(await orig<typeof import('../lib/native')>()),
  readTextFile: vi.fn(async () => {
    throw new Error('not found');
  }),
  pathInfo: vi.fn(async (p: string) => ({ exists: present.has(p), isDir: true, dvdRoot: null })),
}));

import { get, set } from './store';
import { openProject } from './projectFile';

it('Keeps recent entries when the drive is missing, removes them when the folder exists but the file does not', async () => {
  set({ settings: { ...get().settings, recent: ['E:/usb/a.scenescribe', 'C:/w/b.scenescribe'] } });
  await openProject('E:/usb/a.scenescribe', { quiet: true });
  expect(get().settings.recent).toContain('E:/usb/a.scenescribe');
  present.add('C:/w');
  await openProject('C:/w/b.scenescribe', { quiet: true });
  expect(get().settings.recent).not.toContain('C:/w/b.scenescribe');
});
