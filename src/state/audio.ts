import * as native from '../lib/native';
import { isCancel, newJob } from './jobs';
export { isCancel, newJob } from './jobs';
import { audioBaseKey, audioKey, DEFAULT_AUDIO, type AudioSettings, type Project } from '../lib/project';
import { formatDuration } from '../lib/format';
import { alertError, get, set, setStatus, updateProject, useStore } from './store';

export interface TrackOption {
  value: number;
  codec: string;
  channels: number;
  language: string | null;
  title: string | null;
  isDefault: boolean;
}

export function trackOptions(info: native.MediaInfo | null, a: AudioSettings): TrackOption[] {
  if (!info) return [];
  if (info.dvd) {
    const t = info.dvd.titles.find((x) => x.number === (a.dvdTitle ?? info.dvd!.mainTitle));
    return (t?.audio ?? []).map((x, i) => ({
      value: x.streamId,
      codec: x.codec,
      channels: x.channels,
      language: x.language,
      title: x.note,
      isDefault: i === 0,
    }));
  }
  return info.audio.map((x) => ({ value: x.index, codec: x.codec, channels: x.channels, language: x.language, title: x.title, isDefault: x.isDefault }));
}

export function resolvedTrack(info: native.MediaInfo | null, a: AudioSettings): TrackOption | null {
  const opts = trackOptions(info, a);
  return opts.find((o) => o.value === a.track) ?? opts.find((o) => o.isDefault) ?? opts[0] ?? null;
}

export function durationOf(info: native.MediaInfo | null, a: AudioSettings): number | null {
  if (!info) return null;
  if (info.dvd) {
    const t = info.dvd.titles.find((x) => x.number === (a.dvdTitle ?? info.dvd!.mainTitle));
    return t && t.durationMs > 0 ? t.durationMs : null;
  }
  return info.durationMs;
}

export function audioReady(p: Project): boolean {
  return !!p.audioResult && p.audioResult.key === audioKey(p.media.path, p.audio);
}

export function baseReady(p: Project): boolean {
  return !!p.audioResult && p.audioResult.baseKey === audioBaseKey(p.media.path, p.audio);
}

export function startJobListener() {
  void native.onJobProgress((p) => {
    const job = get().job;
    if (!job || job.id !== p.jobId) return;
    const stageChanged = p.stage !== job.stage;
    set({
      job: {
        ...job,
        stage: p.stage,
        fraction: p.fraction,
        stageStartedAt: stageChanged ? Date.now() : job.stageStartedAt,
        stageStartFraction: stageChanged ? p.fraction : job.stageStartFraction,
      },
    });
  });
}

export async function dropMissingWork() {
  const { audioResult, preview } = get().project;
  const gone = async (path: string | undefined) => !!path && !(await native.pathInfo(path).then((i) => i.exists, () => true));
  const [noAudio, noPreview] = await Promise.all([gone(audioResult?.wavPath), gone(preview?.path)]);
  const p = get().project;
  const audio = noAudio && p.audioResult === audioResult ? null : p.audioResult;
  const video = noPreview && p.preview === preview ? null : p.preview;
  if (audio !== p.audioResult || video !== p.preview) set({ project: { ...p, audioResult: audio, preview: video } });
}

export async function probeCurrentMedia(force = false) {
  void dropMissingWork();
  const { project, mediaInfoFor } = get();
  const path = project.media.path;
  if (!path) {
    set({ mediaInfo: null, mediaInfoFor: null, mediaError: null, probing: false });
    return;
  }
  if (!force && mediaInfoFor === path) return;
  set({ probing: true, mediaError: null, mediaInfo: null, mediaInfoFor: path });
  try {
    const info = await native.probeMedia(path, project.media.kind === 'dvd');
    if (get().project.media.path !== path) return;
    set({ mediaInfo: info, probing: false });
  } catch (e) {
    if (get().project.media.path !== path) return;
    set({ mediaError: e instanceof Error ? e.message : String(e), probing: false });
  }
}

export function setAudio(patch: Partial<AudioSettings>) {
  updateProject((p) => {
    const next = { ...p.audio, ...patch };
    if (patch.dvdTitle !== undefined && patch.dvdTitle !== p.audio.dvdTitle) next.track = null;
    return { ...p, audio: next };
  });
  set({ sample: null });
}

export function resetAudioForNewMedia(p: Project): Project {
  return { ...p, audio: { ...DEFAULT_AUDIO, denoise: p.audio.denoise, bandpass: p.audio.bandpass, normalize: p.audio.normalize }, audioResult: null };
}

function buildRequest(p: Project): native.ExtractRequest | null {
  const { mediaInfo } = get();
  if (!p.media.path || !p.media.kind) return null;
  const track = resolvedTrack(mediaInfo, p.audio);
  return {
    input: p.media.path,
    kind: p.media.kind,
    dvdTitle: p.media.kind === 'dvd' ? (p.audio.dvdTitle ?? mediaInfo?.dvd?.mainTitle ?? null) : null,
    track: track?.value ?? p.audio.track,
    channel: p.audio.channel,
    cleanup: { denoise: p.audio.denoise, bandpass: p.audio.bandpass, normalize: p.audio.normalize },
  };
}

export async function extractAudio(): Promise<boolean> {
  const s = get();
  if (s.job) return false;
  if (!s.project.media.path) {
    await alertError('No Media', new Error('Open a video, audio file, or DVD folder first.'));
    return false;
  }
  if (s.probing) await waitFor(() => !get().probing);
  if (get().mediaError) {
    await alertError("Couldn't Read the File", new Error(get().mediaError!));
    return false;
  }
  const p = get().project;
  const req = buildRequest(p);
  if (!req || get().job) return false;
  const key = audioKey(p.media.path, p.audio);
  const baseKey = audioBaseKey(p.media.path, p.audio);
  const job = newJob('extract', 'Audio Extraction');
  set({ job });
  setStatus('Extracting audio…');
  try {
    const r = await native.extractAudio(job.id, req);
    if (get().project.media.path !== p.media.path) return false;
    updateProject((cur) => ({
      ...cur,
      audioResult: { wavPath: r.wavPath, basePath: r.basePath, durationMs: r.durationMs, key, baseKey },
    }));
    setStatus(`Audio ready (${formatDuration(r.durationMs)}, 16 kHz mono)${r.reused ? ' · reused existing file' : ''}.`, 'ok');
    return true;
  } catch (e) {
    if (isCancel(e)) {
      setStatus('Audio extraction stopped.', 'warn');
      return false;
    }
    await alertError('Audio Extraction Failed', e);
    return false;
  } finally {
    set({ job: null });
  }
}

export async function cancelJob() {
  const job = get().job;
  if (!job) return;
  set({ job: { ...job, cancelRequested: true } });
  await native.cancelJob(job.id);
}

export async function playSample(variant: 'orig' | 'clean', startMs: number, lengthMs = 20_000) {
  const s = get();
  if (s.job) return;
  const p = s.project;
  if (!baseReady(p)) {
    await alertError('Extract Audio First', new Error('Compare uses clips from the extracted audio.'));
    return;
  }
  const dur = p.audioResult!.durationMs;
  const start = Math.max(0, Math.min(startMs, Math.max(0, dur - lengthMs)));
  const cleanup = { denoise: p.audio.denoise, bandpass: p.audio.bandpass, normalize: p.audio.normalize };
  if (variant === 'clean' && cleanup.denoise === 'off' && !cleanup.bandpass && !cleanup.normalize) {
    await alertError('Cleanup Is Off', new Error('Turn on noise reduction, hum and hiss cut, or volume normalization first.'));
    return;
  }
  const job = newJob('sample', 'Compare');
  set({ job });
  try {
    const path = await native.makeAudioSample(job.id, {
      basePath: p.audioResult!.basePath,
      startMs: start,
      lengthMs,
      cleanup: variant === 'clean' ? cleanup : null,
    });
    const old = get().sample?.url;
    if (old?.startsWith('blob:')) URL.revokeObjectURL(old);
    set({ sample: { variant, path, url: await native.smallFileUrl(path, 'audio/wav') } });
  } catch (e) {
    if (!isCancel(e)) await alertError("Couldn't Prepare the Clip", e);
  } finally {
    set({ job: null });
  }
}

function waitFor(cond: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    if (cond()) return resolve();
    const un = useStore.subscribe(() => {
      if (cond()) {
        un();
        resolve();
      }
    });
  });
}
