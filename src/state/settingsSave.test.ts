import { expect, it, vi } from 'vitest';

let fail = true;
vi.mock('../lib/native', async (orig) => {
  const real = await orig<typeof import('../lib/native')>();
  return {
    ...real,
    saveSettings: vi.fn(async () => {
      if (fail) throw new Error('read-only folder');
    }),
  };
});

import { get, set } from './store';
import { flushSettings } from './settings';

it('A failed settings save is reported once and stays quiet after it saves again', async () => {
  await flushSettings();
  expect(get().status?.kind).toBe('warn');
  expect(get().status?.text).toContain("Couldn't save settings");
  set({ status: null });
  await flushSettings();
  expect(get().status).toBeNull();
  fail = false;
  await flushSettings();
  expect(get().status).toBeNull();
});
