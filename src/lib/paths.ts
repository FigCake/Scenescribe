import type { MediaKind } from './project';

export function baseName(path: string, keepExt = false): string {
  const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
  if (keepExt) return name;
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

export function mediaTitle(path: string, kind: MediaKind | null): string {
  if (kind === 'dvd') {
    const parts = path.split(/[\\/]/).filter(Boolean);
    const last = parts[parts.length - 1] ?? path;
    if (last.toUpperCase() === 'VIDEO_TS' && parts.length > 1) return parts[parts.length - 2];
    return last;
  }
  return baseName(path);
}

export function extName(path: string): string {
  const name = baseName(path, true);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export const VIDEO_EXTS = ['mkv', 'mp4', 'avi', 'mov', 'm4v', 'webm', 'mpg', 'mpeg', 'ts', 'm2ts', 'wmv', 'vob', 'flv', 'ogv'];
export const AUDIO_EXTS = ['wav', 'mp3', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'wma', 'ac3', 'mka'];
export const SUBTITLE_EXTS = ['srt', 'ass', 'ssa', 'vtt'];

export const DVD_FILE_EXTS = ['vob', 'ifo', 'bup'];

export function dvdFolderOf(path: string): string | null {
  const parts = path.split(/[\\/]/);
  const dir = parts.slice(0, -1);
  if (!DVD_FILE_EXTS.includes(extName(path)) || !/^video_ts$/i.test(dir[dir.length - 1] ?? '')) return null;
  return path.slice(0, path.length - parts[parts.length - 1].length - 1);
}

export function mediaKindOf(path: string): MediaKind | null {
  const ext = extName(path);
  if (VIDEO_EXTS.includes(ext)) return 'video';
  if (AUDIO_EXTS.includes(ext)) return 'audio';
  return null;
}

function segments(p: string): string[] {
  return p.replace(/\\/g, '/').split('/');
}

export function dirOf(path: string): string {
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return i < 0 ? '' : path.slice(0, i);
}

export function relativePath(fromDir: string, target: string): string | null {
  const a = segments(fromDir).filter(Boolean);
  const b = segments(target).filter(Boolean);
  if (!a.length || !b.length || a[0].toLowerCase() !== b[0].toLowerCase()) return null;
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i].toLowerCase() === b[i].toLowerCase()) i++;
  return [...Array<string>(a.length - i).fill('..'), ...b.slice(i)].join('/');
}

export function resolvePath(dir: string, rel: string): string {
  const out = segments(dir);
  for (const s of rel.split('/')) {
    if (s === '..') {
      if (out.length > 1) out.pop();
    } else if (s && s !== '.') out.push(s);
  }
  return out.join(dir.includes('\\') ? '\\' : '/');
}
