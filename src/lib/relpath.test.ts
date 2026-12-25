import { expect, it } from 'vitest';
import { dirOf, relativePath, resolvePath } from './paths';

it('Paths relative to the project folder', () => {
  expect(relativePath('C:\\work\\film', 'C:\\work\\film\\a.mkv')).toBe('a.mkv');
  expect(relativePath('C:\\work\\subs', 'c:\\work\\video\\a.mkv')).toBe('../video/a.mkv');
  expect(relativePath('C:\\work', 'D:\\a.mkv')).toBeNull();
  expect(relativePath('/home/u/p', '/home/u/v/a.mkv')).toBe('../v/a.mkv');
});

it('Joins a relative path to a new folder', () => {
  expect(resolvePath('E:\\backup\\subs', '../video/a.mkv')).toBe('E:\\backup\\video\\a.mkv');
  expect(resolvePath('/mnt/p', 'a.mkv')).toBe('/mnt/p/a.mkv');
  expect(dirOf('E:\\backup\\subs\\x.scenescribe')).toBe('E:\\backup\\subs');
});
