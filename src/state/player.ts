import * as native from '../lib/native';
import { type Cue, type Project } from '../lib/project';
import { extName } from '../lib/paths';
import { formatDuration } from '../lib/format';
import { get, set, setStatus, updateProject } from './store';
import { resolvedTrack } from './audio';
import { runJob } from './jobs';

const DIRECT_EXTS = ['mp4', 'm4v', 'webm'];
const MAX_START_MS = 50;

let video: HTMLVideoElement | null = null;

export function attachVideo(el: HTMLVideoElement | null) {
  video = el;
}

export function hasVideo(): boolean {
  return !!video;
}

export function previewKey(p: Project): string {
  return JSON.stringify([p.media.path, p.audio.dvdTitle, p.audio.track]);
}

export function canPlayDirectly(p: Project): boolean {
  return p.media.kind === 'video' && !!p.media.path && DIRECT_EXTS.includes(extName(p.media.path)) && (p.audio.track ?? 0) === 0 && (get().mediaInfo?.startMs ?? 0) < MAX_START_MS;
}

export function playablePath(p: Project): string | null {
  if (canPlayDirectly(p)) return p.media.path;
  return p.preview && p.preview.key === previewKey(p) ? p.preview.path : null;
}

export async function makePreview() {
  if (get().job) return;
  const p = get().project;
  const { path: input, kind } = p.media;
  if (!input || !kind) return;
  const info = get().mediaInfo;
  const track = resolvedTrack(info, p.audio);
  setStatus('Making preview video (one-time)…');
  const started = Date.now();
  await runJob({ kind: 'preview', label: 'Preview Video', onCancel: 'Preview creation stopped.', errorTitle: "Couldn't Make Preview" }, async (run) => {
    const path = await native.makePreview(run.job.id, {
      input,
      kind,
      dvdTitle: kind === 'dvd' ? (p.audio.dvdTitle ?? info?.dvd?.mainTitle ?? null) : null,
      track: track?.value ?? p.audio.track,
    });
    if (get().project.media.path !== p.media.path) return;
    updateProject((cur) => ({ ...cur, preview: { key: previewKey(p), path } }));
    setStatus(`Preview video ready (took ${formatDuration(Date.now() - started)}).`, 'ok');
  });
}

export function seekTo(ms: number) {
  if (!video) return;
  stopAt = null;
  video.currentTime = Math.max(0, ms) / 1000;
  set({ playerMs: Math.max(0, ms) });
}

export function togglePlay() {
  if (!video) return;
  stopAt = null;
  if (video.paused) void video.play().catch(() => {});
  else video.pause();
}

export function cueAt(cues: Cue[], ms: number): number {
  let lo = 0;
  let hi = cues.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].start <= ms) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  for (let i = found; i >= 0 && i > found - 4; i--) {
    if (cues[i].start <= ms && ms < cues[i].end) return i;
  }
  return -1;
}

let stopAt: number | null = null;

export function playCueOnly(i: number) {
  const c = get().project.cues[i];
  if (!c || !video) return;
  playCue(i);
  stopAt = c.end;
}

export function onPlayerTime(ms: number) {
  if (stopAt !== null && video && !video.paused && ms >= stopAt) {
    stopAt = null;
    video.pause();
  }
  const s = get();
  const patch: Partial<ReturnType<typeof get>> = { playerMs: ms };
  if (s.follow && video && !video.paused) {
    const i = cueAt(s.project.cues, ms);
    if (i >= 0 && i !== s.selectedCue) patch.selectedCue = i;
  }
  set(patch);
}

export function selectCue(i: number) {
  set({ selectedCue: i });
  const c = get().project.cues[i];
  if (c && video && video.paused) seekTo(c.start);
}

export function playCue(i: number) {
  const c = get().project.cues[i];
  if (!c || !video) return;
  set({ selectedCue: i });
  seekTo(c.start);
  void video.play().catch(() => {});
}
