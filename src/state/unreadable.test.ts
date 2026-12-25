import { expect, it, vi } from 'vitest';

const log: string[] = [];
let locked = false;
vi.mock('../lib/native', async (orig) => ({
  ...(await orig<typeof import('../lib/native')>()),
  loadSettings: vi.fn(async () => '{broken'),
  saveSettings: vi.fn(async () => void log.push('save')),
  loadRecovery: vi.fn(async () => '{broken'),
  clearRecovery: vi.fn(async () => void log.push('clear')),
  setAside: vi.fn(async (what: string) => {
    if (locked) throw new Error('locked');
    log.push(`aside ${what}`);
    return `C:/data/${what}`;
  }),
}));

import { init } from './startup';
import { get } from './store';
import { flushSettings } from './settings';

it('Unreadable settings and recovery files are kept and reported, not overwritten or deleted', async () => {
  const done = init();
  await vi.waitFor(() => expect(get().dialog?.title).toBe('Settings Not Loaded'));
  get().dialog!.resolve('ok');
  await vi.waitFor(() => expect(get().dialog?.title).toBe('Recovery Not Loaded'));
  expect(get().dialog!.message).toContain('C:/data/recovery');
  get().dialog!.resolve('ok');
  await done;
  expect(log).toContain('aside recovery');
  expect(log).not.toContain('clear');

  log.length = 0;
  locked = true;
  await flushSettings();
  expect(log).toEqual([]);
  locked = false;
  await flushSettings();
  await flushSettings();
  expect(log).toEqual(['aside settings', 'save', 'save']);
});
