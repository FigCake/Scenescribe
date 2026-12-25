import * as native from '../lib/native';
import type { MediaKind } from '../lib/project';
import { baseName, dvdFolderOf, extName, mediaTitle, mediaKindOf, SUBTITLE_EXTS, AUDIO_EXTS, VIDEO_EXTS } from '../lib/paths';
import { parseSubtitles } from '../lib/subformats';
import type { Cue } from '../lib/project';
import { runJob } from './jobs';
import { alertError, ask, get, set, setStatus, updateProject } from './store';
import { editCues } from './edit';
import { probeCurrentMedia, resetAudioForNewMedia } from './audio';

export function blockedByTask(): boolean {
  const s = get();
  if (!s.job && !s.flow && !s.queue.running) return false;
  setStatus('Wait for the current task to finish, or stop it first.', 'warn');
  return true;
}

export async function openMediaDialog() {
  if (blockedByTask()) return;
  const path = await native.pickFile('Open Video or Audio', [
    { name: 'Video and Audio', extensions: [...VIDEO_EXTS, ...AUDIO_EXTS, 'ifo'] },
    { name: 'All Files', extensions: ['*'] },
  ]);
  if (path) await setMedia(path);
}

export async function setMedia(path: string): Promise<boolean> {
  let kind: MediaKind | null = mediaKindOf(path);
  let finalPath = path;
  const dvdFolder = dvdFolderOf(path);
  if (dvdFolder) {
    const root = (await native.pathInfo(dvdFolder).catch(() => null))?.dvdRoot;
    if (root) {
      kind = 'dvd';
      finalPath = root;
    }
  }
  if (!kind) {
    const info = await native.pathInfo(path).catch(() => null);
    if (!info?.exists) {
      await alertError('File Not Found', new Error(`${path}\nThe file may have been moved or deleted.`));
      return false;
    }
    if (info.dvdRoot) {
      kind = 'dvd';
      finalPath = info.dvdRoot;
    } else {
      await alertError(
        'Unsupported Format',
        new Error(
          info.isDir
            ? 'No DVD files (VOB/IFO) found. Choose the VIDEO_TS folder or its parent.'
            : `Choose a video (${VIDEO_EXTS.slice(0, 6).join(', ')}, …) or audio (${AUDIO_EXTS.slice(0, 5).join(', ')}, …) file.`,
        ),
      );
      return false;
    }
  }
  const old = get().project.media.path;
  if (old === finalPath) return true;
  const relink = !!old && baseName(old, true).toLowerCase() === baseName(finalPath, true).toLowerCase() && !(await native.pathInfo(old).catch(() => null))?.exists;
  updateProject((p) => (relink ? { ...p, media: { path: finalPath, kind } } : resetAudioForNewMedia({ ...p, media: { path: finalPath, kind } })));
  set({ sample: null });
  void probeCurrentMedia();
  setStatus(`${kind === 'dvd' ? 'DVD folder' : kind === 'audio' ? 'Audio' : 'Video'} linked: ${mediaTitle(finalPath, kind)}`, 'ok');
  return true;
}

export async function importSubtitlesDialog() {
  if (blockedByTask()) return;
  const path = await native.pickFile('Import Source Subtitles', [{ name: 'Subtitles (.srt, .ass, .vtt)', extensions: SUBTITLE_EXTS }]);
  if (path) await importSubtitles(path);
}

export async function importSubtitles(path: string) {
  if (blockedByTask()) return;
  let parsed: Cue[];
  let encoding: string;
  try {
    const file = await native.readTextFile(path);
    encoding = file.encoding;
    parsed = parseSubtitles(file.text, extName(path));
  } catch (e) {
    await alertError("Couldn't Import Subtitles", e);
    return;
  }
  await applyAsSource(parsed, encoding && encoding !== 'UTF-8' ? ` (encoding: ${encoding})` : '');
}

export async function importEmbeddedSubtitles(track: number) {
  if (blockedByTask()) return;
  const path = get().project.media.path;
  if (!path) return;
  const text = await runJob(
    { kind: 'subtitles', label: 'Subtitle Extraction', stage: 'subtitles', onCancel: 'Subtitle extraction stopped.', errorTitle: "Couldn't Extract Subtitles" },
    (run) => native.extractSubtitle(run.job.id, path, track),
  );
  if (text === null) return;
  await applyAsSource(parseSubtitles(text, 'srt'), ` from subtitle track ${track + 1}`);
}

async function applyAsSource(parsed: Cue[], note: string) {
  if (parsed.length === 0) {
    await alertError('No Subtitles Found', new Error('No timed subtitle lines found. Check that the file is a valid .srt, .ass, or .vtt file.'));
    return;
  }
  if (get().project.cues.length > 0) {
    const answer = await ask({
      title: 'Replace Subtitles?',
      message: `This project has ${get().project.cues.length} lines. Replacing them with ${parsed.length} imported lines removes the current source and translation.`,
      buttons: [
        { label: 'Replace', value: 'replace', kind: 'danger' },
        { label: 'Cancel', value: 'cancel' },
      ],
      cancelValue: 'cancel',
    });
    if (answer !== 'replace') return;
  }
  editCues('Import subtitles', () => parsed);
  updateProject((p) => ({ ...p, voices: [] }));
  set({ selectedCue: parsed.length ? 0 : -1 });
  setStatus(`Imported ${parsed.length} lines${note}.`, 'ok');
}
