import { invoke } from '@tauri-apps/api/core';
import type { SpellMiss } from './spelling';

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

function dev(): Promise<typeof import('./native.mock')> {
  return import.meta.env.DEV ? import('./native.mock') : Promise.reject(new Error('Outside Tauri, only development mode is supported.'));
}

export interface TextFile {
  text: string;
  encoding: string;
}

export interface PathInfo {
  exists: boolean;
  isDir: boolean;
  dvdRoot: string | null;
}

export interface FileFilter {
  name: string;
  extensions: string[];
}

const writeQueues = new Map<string, Promise<unknown>>();
export function inOrder<T>(key: string, f: () => Promise<T>): Promise<T> {
  const next = (writeQueues.get(key) ?? Promise.resolve()).then(f, f);
  const tail = next.catch(() => {});
  writeQueues.set(key, tail);
  void tail.then(() => {
    if (writeQueues.get(key) === tail) writeQueues.delete(key);
  });
  return next;
}
const fileKey = (path: string) => path.replace(/\\/g, '/').toLowerCase();

export async function readTextFile(path: string): Promise<TextFile> {
  if (!isTauri) return (await dev()).readTextFile(path);
  return invoke<TextFile>('read_text_file', { path });
}

export function writeTextFile(path: string, text: string): Promise<void> {
  return inOrder(fileKey(path), async () => {
    if (!isTauri) return (await dev()).writeTextFile(path, text);
    return invoke('write_text_file', { path, text });
  });
}

export async function pathInfo(path: string): Promise<PathInfo> {
  if (!isTauri) return (await dev()).pathInfo(path);
  return invoke<PathInfo>('path_info', { path });
}

export async function spellCheck(lang: string, texts: string[]): Promise<SpellMiss[][]> {
  if (!isTauri) return (await dev()).spellCheck(lang, texts);
  return invoke<SpellMiss[][]>('spell_check', { lang, texts });
}

export async function installerLanguage(): Promise<string | null> {
  if (!isTauri) return null;
  return invoke<string | null>('installer_language');
}
export async function loadSettings(): Promise<string | null> {
  if (!isTauri) return (await dev()).loadSettings();
  return invoke<string | null>('load_settings');
}
export function saveSettings(text: string): Promise<void> {
  return inOrder('settings', async () => {
    if (!isTauri) return (await dev()).saveSettings(text);
    return invoke('save_settings', { text });
  });
}
export async function loadRecovery(): Promise<string | null> {
  if (!isTauri) return (await dev()).loadRecovery();
  return invoke<string | null>('load_recovery');
}
export function saveRecovery(text: string): Promise<void> {
  return inOrder('recovery', async () => {
    if (!isTauri) return (await dev()).saveRecovery(text);
    return invoke('save_recovery', { text });
  });
}
export interface Backup {
  path: string;
  savedAt: number;
  size: number;
}

export function backupProject(path: string): Promise<void> {
  return inOrder(fileKey(path), async () => {
    if (!isTauri) return (await dev()).backupProject(path);
    return invoke('backup_project', { path });
  });
}

export async function listBackups(path: string): Promise<Backup[]> {
  if (!isTauri) return (await dev()).listBackups(path);
  return invoke<Backup[]>('list_backups', { path });
}

export function clearRecovery(): Promise<void> {
  return inOrder('recovery', async () => {
    if (!isTauri) return (await dev()).clearRecovery();
    return invoke('clear_recovery');
  });
}

export function setAside(what: 'settings' | 'recovery'): Promise<string | null> {
  return inOrder(what, async () => {
    if (!isTauri) return (await dev()).setAside(what);
    return invoke<string | null>('set_aside', { what });
  });
}

export function logMessage(level: 'error' | 'warn' | 'info', message: string): void {
  if (!isTauri) return;
  invoke('log_message', { level, message }).catch(() => {});
}
export async function openLogFolder(): Promise<void> {
  if (!isTauri) return;
  return invoke('open_log_folder');
}

export async function latestVersion(): Promise<string | null> {
  if (!isTauri) return (await dev()).latestVersion();
  return invoke<string | null>('latest_version');
}
export async function openDownloadPage(): Promise<void> {
  if (!isTauri) return;
  return invoke('open_download_page');
}

export async function workCacheSize(): Promise<number> {
  if (!isTauri) return (await dev()).workCacheSize();
  return invoke<number>('work_cache_size');
}
export async function clearWorkCache(): Promise<void> {
  if (!isTauri) return (await dev()).clearWorkCache();
  return invoke('clear_work_cache');
}

export async function waveform(wavPath: string, perSec: number): Promise<number[]> {
  if (!isTauri) return (await dev()).waveform(wavPath, perSec);
  return invoke('waveform', { wavPath, perSec });
}

export async function detectShots(jobId: string, input: string): Promise<number[]> {
  if (!isTauri) return (await dev()).detectShots(jobId, input);
  return invoke('detect_shots', { jobId, input });
}

export type LegalDoc = 'notices' | 'license' | 'privacy';

export async function readLegal(doc: LegalDoc): Promise<string> {
  if (!isTauri) return (await dev()).readLegal(doc);
  return invoke('read_legal', { doc });
}

export async function appVersion(): Promise<string> {
  if (!isTauri) return (await dev()).appVersion();
  const { getVersion } = await import('@tauri-apps/api/app');
  return getVersion();
}

export async function pickFile(title: string, filters: FileFilter[]): Promise<string | null> {
  if (!isTauri) return (await dev()).pickFile(title, filters);
  const { open } = await import('@tauri-apps/plugin-dialog');
  const r = await open({ title, multiple: false, directory: false, filters });
  return typeof r === 'string' ? r : null;
}

export async function pickFiles(title: string, filters: FileFilter[]): Promise<string[]> {
  if (!isTauri) return (await dev()).pickFiles(title, filters);
  const { open } = await import('@tauri-apps/plugin-dialog');
  const r = await open({ title, multiple: true, directory: false, filters });
  return Array.isArray(r) ? r : typeof r === 'string' ? [r] : [];
}

export async function pickFolder(title: string): Promise<string | null> {
  if (!isTauri) return (await dev()).pickFolder(title);
  const { open } = await import('@tauri-apps/plugin-dialog');
  const r = await open({ title, multiple: false, directory: true });
  return typeof r === 'string' ? r : null;
}

export async function pickSavePath(title: string, defaultPath: string, filters: FileFilter[]): Promise<string | null> {
  if (!isTauri) return (await dev()).pickSavePath(title, defaultPath, filters);
  const { save } = await import('@tauri-apps/plugin-dialog');
  return (await save({ title, defaultPath, filters })) ?? null;
}

export async function showWindow() {
  if (!isTauri) return (await dev()).showWindow();
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  const w = getCurrentWindow();
  await w.show();
  await w.setFocus();
}

export async function setWindowTitle(title: string) {
  if (!isTauri) return (await dev()).setWindowTitle(title);
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().setTitle(title);
}

export async function setAlwaysOnTop(on: boolean) {
  if (!isTauri) return (await dev()).setAlwaysOnTop(on);
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().setAlwaysOnTop(on);
}

export async function onCloseRequested(handler: () => Promise<boolean>): Promise<() => void> {
  if (!isTauri) return (await dev()).onCloseRequested(handler);
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  const w = getCurrentWindow();
  return w.onCloseRequested(async (event) => {
    event.preventDefault();
    if (await handler()) await w.destroy();
  });
}

export async function quitApp() {
  if (!isTauri) return (await dev()).quitApp();
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().close();
}

export type DropEvent = { type: 'enter' | 'leave' } | { type: 'drop'; paths: string[] };

export async function onFileDrop(handler: (e: DropEvent) => void): Promise<() => void> {
  if (!isTauri) return (await dev()).onFileDrop(handler);
  const { getCurrentWebview } = await import('@tauri-apps/api/webview');
  return getCurrentWebview().onDragDropEvent((event) => {
    const p = event.payload;
    if (p.type === 'enter' || p.type === 'over') handler({ type: 'enter' });
    else if (p.type === 'leave') handler({ type: 'leave' });
    else if (p.type === 'drop') handler({ type: 'drop', paths: p.paths });
  });
}

export interface AudioTrack {
  index: number;
  codec: string;
  channels: number;
  language: string | null;
  title: string | null;
  isDefault: boolean;
}

export interface DvdAudio {
  streamId: number;
  codec: string;
  channels: number;
  language: string | null;
  note: string | null;
}

export interface DvdTitle {
  number: number;
  vts: number;
  durationMs: number;
  chapters: number;
  angles: number;
  sizeBytes: number;
  audio: DvdAudio[];
}

export interface SubtitleTrack {
  index: number;
  codec: string;
  language: string | null;
  title: string | null;
  isDefault: boolean;
  text: boolean;
}

export interface MediaInfo {
  kind: 'file' | 'dvd';
  durationMs: number | null;
  startMs: number;
  video: string | null;
  audio: AudioTrack[];
  subtitles: SubtitleTrack[];
  dvd: { root: string; titles: DvdTitle[]; mainTitle: number; estimated: boolean } | null;
}

export interface ExtractRequest {
  input: string;
  kind: 'video' | 'audio' | 'dvd';
  dvdTitle: number | null;
  track: number | null;
  channel: 'mix' | 'center';
  cleanup: { denoise: string; bandpass: boolean; normalize: boolean };
}

export interface ExtractResult {
  wavPath: string;
  basePath: string;
  durationMs: number;
  reused: boolean;
}

export interface SampleRequest {
  basePath: string;
  startMs: number;
  lengthMs: number;
  cleanup: ExtractRequest['cleanup'] | null;
}

export interface JobProgress {
  jobId: string;
  stage: string;
  fraction: number;
}

export const CANCELLED = 'CANCELLED';

export async function probeMedia(path: string, dvd: boolean): Promise<MediaInfo> {
  if (!isTauri) return (await dev()).probeMedia(path, dvd);
  return invoke<MediaInfo>('probe_media', { path, dvd });
}

export async function extractSubtitle(jobId: string, path: string, track: number): Promise<string> {
  if (!isTauri) return (await dev()).extractSubtitle(jobId, path, track);
  return invoke<string>('extract_subtitle', { jobId, path, track });
}

export async function extractAudio(jobId: string, req: ExtractRequest): Promise<ExtractResult> {
  if (!isTauri) return (await dev()).extractAudio(jobId, req);
  return invoke<ExtractResult>('extract_audio', { jobId, req });
}

export async function makeAudioSample(jobId: string, req: SampleRequest): Promise<string> {
  if (!isTauri) return (await dev()).makeAudioSample(jobId, req);
  return invoke<string>('make_audio_sample', { jobId, req });
}

export async function cancelJob(jobId: string): Promise<void> {
  if (!isTauri) return (await dev()).cancelJob(jobId);
  return invoke('cancel_job', { jobId });
}

export async function takeLaunchPath(): Promise<string | null> {
  if (!isTauri) return (await dev()).takeLaunchPath();
  return invoke<string | null>('take_launch_path');
}

export async function onOpenPath(fn: () => void): Promise<() => void> {
  if (!isTauri) return (await dev()).onOpenPath(fn);
  const { listen } = await import('@tauri-apps/api/event');
  return listen('open-path', () => fn());
}

export async function onJobProgress(fn: (p: JobProgress) => void): Promise<() => void> {
  if (!isTauri) return (await dev()).onJobProgress(fn);
  const { listen } = await import('@tauri-apps/api/event');
  return listen<JobProgress>('job-progress', (e) => fn(e.payload));
}

export async function smallFileUrl(path: string, type: string): Promise<string> {
  if (!isTauri) return (await dev()).smallFileUrl(path, type);
  const buf = await invoke<ArrayBuffer>('read_small_file', { path });
  return URL.createObjectURL(new Blob([buf], { type }));
}

export interface PreviewRequest {
  input: string;
  kind: string;
  dvdTitle: number | null;
  track: number | null;
}

export async function makePreview(jobId: string, req: PreviewRequest): Promise<string> {
  if (!isTauri) return (await dev()).makePreview(jobId, req);
  return invoke<string>('make_preview', { jobId, req });
}

export async function allowMediaFile(path: string): Promise<void> {
  if (!isTauri) return (await dev()).allowMediaFile(path);
  return invoke('allow_media_file', { path });
}

export async function mediaUrl(path: string): Promise<string> {
  if (!isTauri) return `/@fs${path}`;
  const { convertFileSrc } = await import('@tauri-apps/api/core');
  return convertFileSrc(path);
}

export interface ModelState {
  id: string;
  kind: string;
  engine: string;
  file: string;
  size: number;
  asr: boolean;
  vramMb: number;
  speed: number;
  cpuSpeed: number;
  accuracy: number;
  downloaded: boolean;
  partial: number;
  path: string;
}

export interface GpuReport {
  adapters: { name: string; vendor: string; vramMb: number | null }[];
  devices: { index: number; name: string; integrated: boolean }[];
  cuda: { index: number; name: string; vramMb: number; computeCap: number }[];
  note: string | null;
}

export interface TranscribeArgs {
  wavPath: string;
  modelId: string;
  language: string;
  prompt: string;
  device: string;
  fallbackGpu?: number | null;
  beamSize: number;
  vadThreshold: number;
  multiLanguage?: boolean;
  keepSounds?: boolean;
}

export interface TranscribeResult {
  cues: { start: number; end: number; text: string; flag: string; lang?: string }[];
  stats: { removedSilence: number; removedRepeats: number; shortenedLoops: number; suspect: number };
  language: string;
  languageProb: number;
  detected: boolean;
  fellBackToCpu: boolean;
  fallback: string;
  resumedBatches: number;
  totalBatches: number;
  speechMs: number;
  sentAudioMs: number;
}

export async function listModels(): Promise<ModelState[]> {
  if (!isTauri) return (await dev()).listModels();
  return invoke<ModelState[]>('list_models');
}

export async function downloadModel(jobId: string, id: string): Promise<string> {
  if (!isTauri) return (await dev()).downloadModel(jobId, id);
  return invoke<string>('download_model', { jobId, id });
}

export async function deleteModel(id: string): Promise<void> {
  if (!isTauri) return (await dev()).deleteModel(id);
  return invoke('delete_model', { id });
}

export async function gpuReport(): Promise<GpuReport> {
  if (!isTauri) return (await dev()).gpuReport();
  return invoke<GpuReport>('gpu_report');
}

export async function transcribe(jobId: string, args: TranscribeArgs): Promise<TranscribeResult> {
  if (!isTauri) return (await dev()).transcribe(jobId, args);
  return invoke<TranscribeResult>('transcribe', { jobId, args });
}

export interface ClipResult {
  text: string;
  segments?: { start: number; end: number; text: string }[];
  language: string;
  languageProb: number;
  suspect: string;
}

export async function transcribeClip(jobId: string, args: TranscribeArgs, start: number, end: number): Promise<ClipResult> {
  if (!isTauri) return (await dev()).transcribeClip(jobId, args, start, end);
  return invoke<ClipResult>('transcribe_clip', { jobId, args, start, end });
}

export async function transcribeClips(jobId: string, args: TranscribeArgs, spans: [number, number][]): Promise<ClipResult[]> {
  if (!isTauri) return (await dev()).transcribeClips(jobId, args, spans);
  return invoke<ClipResult[]>('transcribe_clips', { jobId, args, spans });
}

export interface VoiceArgs {
  wavPath: string;
  cues: { start: number; end: number }[];
  numVoices: number | null;
  threshold: number;
}

export interface VoiceResult {
  voices: { cueCount: number; speechMs: number; samples: number[] }[];
  cues: { voice: number | null; conf: number; mixed: number[] }[];
  reused: number;
}

export async function separateVoices(jobId: string, args: VoiceArgs): Promise<VoiceResult> {
  if (!isTauri) return (await dev()).separateVoices(jobId, args);
  return invoke<VoiceResult>('separate_voices', { jobId, args });
}

export interface CudaStatus {
  bundled: boolean;
  installed: boolean;
  downloadSize: number;
  installedSize: number;
  licenseUrl: string;
}

export async function cudaStatus(): Promise<CudaStatus> {
  if (!isTauri) return (await dev()).cudaStatus();
  return invoke<CudaStatus>('cuda_status');
}

export async function cudaDownload(jobId: string): Promise<void> {
  if (!isTauri) return (await dev()).cudaDownload(jobId);
  return invoke('cuda_download', { jobId });
}

export async function cudaRemove(): Promise<void> {
  if (!isTauri) return (await dev()).cudaRemove();
  return invoke('cuda_remove');
}

export interface EngineConfig {
  provider: string;
  model: string;
  baseUrl: string;
  effort: string;
  location: string;
}

export interface Completion {
  text: string;
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; webSearches: number; thinkingTokens?: number; cacheWriteTokens?: number };
  truncated: boolean;
  model: string;
}

export async function llmSetKey(provider: string, key: string): Promise<void> {
  if (!isTauri) return (await dev()).llmSetKey(provider, key);
  return invoke('llm_set_key', { provider, key });
}

export async function llmKeyStatus(providers: string[]): Promise<Record<string, boolean>> {
  if (!isTauri) return (await dev()).llmKeyStatus(providers);
  return invoke('llm_key_status', { providers });
}

export interface VertexInfo {
  kind: 'serviceAccount' | 'apiKey';
  email: string;
  project: string;
}

export async function llmSetVertex(source: { path?: string; key?: string }): Promise<VertexInfo> {
  if (!isTauri) return (await dev()).llmSetVertex(source);
  return invoke('llm_set_vertex', { path: source.path ?? null, key: source.key ?? null });
}

export async function llmVertexInfo(): Promise<VertexInfo | null> {
  if (!isTauri) return (await dev()).llmVertexInfo();
  return invoke('llm_vertex_info');
}

export async function llmModels(cfg: EngineConfig): Promise<string[]> {
  if (!isTauri) return (await dev()).llmModels(cfg);
  return invoke('llm_models', { cfg });
}

export async function llmComplete(jobId: string, cfg: EngineConfig, system: string, user: string, maxTokens = 16000, search = false): Promise<Completion> {
  if (!isTauri) return (await dev()).llmComplete(jobId, cfg, system, user, maxTokens, search);
  return invoke('llm_complete', { jobId, cfg, system, user, maxTokens, search });
}
