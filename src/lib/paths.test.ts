import { describe, expect, it } from 'vitest';
import { dvdFolderOf } from './paths';

describe('Recognizing DVD files', () => {
  it('VOB, IFO or BUP inside VIDEO_TS gives that folder, otherwise null', () => {
    expect(dvdFolderOf('D:\\Movie\\VIDEO_TS\\VTS_01_1.VOB')).toBe('D:\\Movie\\VIDEO_TS');
    expect(dvdFolderOf('E:/VIDEO_TS/VIDEO_TS.IFO')).toBe('E:/VIDEO_TS');
    expect(dvdFolderOf('C:/dvd/video_ts/vts_01_0.bup')).toBe('C:/dvd/video_ts');
    expect(dvdFolderOf('C:/camera/MOV001.VOB')).toBeNull();
    expect(dvdFolderOf('C:/Movie/VIDEO_TS/movie.mkv')).toBeNull();
  });
});
