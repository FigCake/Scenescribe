import { expect, it } from 'vitest';
import CREDITS from '../../third-party/models.json';
import rs from '../../src-tauri/src/models.rs?raw';

it('Every downloadable model has author and license notices (every download in models.rs is in models.json)', () => {
  const repos = [...new Set([...rs.matchAll(/https:\/\/huggingface\.co\/([\w.-]+\/[\w.-]+)/g)].map((m) => m[1]))];
  expect(repos.length).toBeGreaterThan(0);
  const credited = CREDITS.map((c) => c.download.replace('https://huggingface.co/', ''));
  expect(repos.filter((r) => !credited.includes(r))).toEqual([]);
  for (const c of CREDITS) {
    expect(c.author, c.name).toBeTruthy();
    expect(c.license, c.name).toBeTruthy();
  }
});
