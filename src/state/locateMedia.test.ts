import { expect, it, vi } from 'vitest';

const present = new Set<string>();
vi.mock('../lib/native', async (orig) => ({
  ...(await orig<typeof import('../lib/native')>()),
  pathInfo: vi.fn(async (p: string) => ({ exists: present.has(p), isDir: false, dvdRoot: null })),
}));

import { locateMedia } from './projectFile';

it('A missing video is looked up relative to the project, then by the same name in the same folder', async () => {
  const media = { path: 'C:\\work\\video\\a.mkv', kind: 'video' as const, rel: '../video/a.mkv' };
  present.add('E:\\moved\\video\\a.mkv');
  expect(await locateMedia(media, 'E:\\moved\\subs\\a.scenescribe')).toBe('E:\\moved\\video\\a.mkv');
  present.clear();
  present.add('E:\\moved\\subs\\a.mkv');
  expect(await locateMedia({ path: media.path, kind: 'video' }, 'E:\\moved\\subs\\a.scenescribe')).toBe('E:\\moved\\subs\\a.mkv');
  present.add(media.path);
  expect(await locateMedia(media, 'E:\\moved\\subs\\a.scenescribe')).toBeNull();
});
