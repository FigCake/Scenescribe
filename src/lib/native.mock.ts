import { CANCELLED } from './native';
import type { SpellMiss } from './spelling';
import type {
  ClipResult,
  Completion,
  CudaStatus,
  DropEvent,
  DvdAudio,
  DvdTitle,
  EngineConfig,
  ExtractRequest,
  ExtractResult,
  FileFilter,
  GpuReport,
  JobProgress,
  MediaInfo,
  ModelState,
  PathInfo,
  PreviewRequest,
  SampleRequest,
  TextFile,
  TranscribeArgs,
  TranscribeResult,
  VertexInfo,
  VoiceArgs,
  VoiceResult,
} from './native';

const mockFiles = new Map<string, string>();

function mockGet(key: string): string | null {
  try {
    return localStorage.getItem('scenescribe-mock:' + key);
  } catch {
    return null;
  }
}

function mockSet(key: string, v: string | null) {
  try {
    if (v === null) localStorage.removeItem('scenescribe-mock:' + key);
    else localStorage.setItem('scenescribe-mock:' + key, v);
  } catch {
  }
}

export function mockPutFile(path: string, text: string) {
  mockFiles.set(path, text);
}

const mockFail = new Set<string>();

function failIf(name: string, message: string) {
  if (mockFail.has(name)) throw new Error(message);
}

if (typeof window !== 'undefined') {
  (window as unknown as { __scenescribeMock: unknown }).__scenescribeMock = { putFile: mockPutFile, files: mockFiles, fail: mockFail, openFromOutside };
}

const mockProgress = new Set<(p: JobProgress) => void>();

const mockCancelled = new Set<string>();

async function mockJob(jobId: string, ms: number, stage = 'extract') {
  const steps = 20;
  for (let i = 0; i <= steps; i++) {
    if (mockCancelled.has(jobId)) throw CANCELLED;
    mockProgress.forEach((fn) => fn({ jobId, stage, fraction: i / steps }));
    await new Promise((r) => setTimeout(r, ms / steps));
  }
}

const MOCK_MODELS: ModelState[] = [
  ['tiny', 77_691_713, 400, 5, 5, 1],
  ['base', 147_951_465, 500, 5, 5, 2],
  ['small', 487_601_967, 1000, 4, 4, 3],
  ['medium', 1_533_763_059, 2600, 2, 2, 4],
  ['large-v3-turbo-q5_0', 574_041_195, 1200, 4, 2, 4],
  ['large-v3-turbo', 1_624_555_275, 2400, 3, 2, 5],
  ['large-v3-q5_0', 1_081_140_203, 2200, 2, 1, 5],
  ['large-v3', 3_095_033_483, 4200, 1, 1, 5],
  ['silero-v6.2.0', 885_098, 0, 5, 5, 5],
].map(([id, size, vramMb, speed, cpuSpeed, accuracy]) => ({
  id: id as string,
  file: `ggml-${id}.bin`,
  size: size as number,
  asr: id !== 'silero-v6.2.0',
  kind: id === 'silero-v6.2.0' ? 'vad' : 'asr',
  engine: id === 'silero-v6.2.0' ? '' : 'whisper',
  vramMb: vramMb as number,
  speed: speed as number,
  cpuSpeed: cpuSpeed as number,
  accuracy: accuracy as number,
  downloaded: id === 'silero-v6.2.0' || id === 'small',
  partial: 0,
  path: `/models/ggml-${id}.bin`,
}));
MOCK_MODELS.push({
  id: 'parakeet-ultra',
  kind: 'asr',
  engine: 'parakeet',
  file: 'parakeet-ultra-int8',
  size: 670_576_835,
  asr: true,
  vramMb: 0,
  speed: 4,
  cpuSpeed: 4,
  accuracy: 4,
  downloaded: false,
  partial: 0,
  path: '/models/parakeet',
});
MOCK_MODELS.push({
  id: 'campplus-zh-en-advanced',
  kind: 'voice',
  engine: '',
  file: '3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx',
  size: 28_281_164,
  asr: false,
  vramMb: 0,
  speed: 5,
  cpuSpeed: 5,
  accuracy: 4,
  downloaded: false,
  partial: 0,
  path: '/models/campplus.onnx',
});

const mockCuda: CudaStatus = { bundled: true, installed: false, downloadSize: 566_698_679, installedSize: 0, licenseUrl: 'https://docs.nvidia.com/cuda/eula/index.html' };

const mockKeys = new Set<string>();

let mockVertex: VertexInfo | null = null;

export async function readTextFile(path: string): Promise<TextFile> {
  const t = mockFiles.get(path) ?? mockGet('file:' + path);
  if (t === null || t === undefined) throw new Error(`File not found: ${path}`);
  return { text: t, encoding: 'UTF-8' };
}

export async function writeTextFile(path: string, text: string): Promise<void> {
  failIf('write', `Couldn't write ${path}. Not enough disk space. Free up space and try again.`);
  mockFiles.set(path, text);
  mockSet('file:' + path, text);
  return;
}

export async function pathInfo(path: string): Promise<PathInfo> {
  const isDir = !/\.[a-z0-9]{2,5}$/i.test(path);
  const written = /\.(scenescribe|scenescribe-series|srt|ass|vtt|json)$/i.test(path);
  const exists = !mockFail.has('gone') && !(mockFail.has('work') && path.startsWith('/work/')) && (!written || mockFiles.has(path) || mockGet('file:' + path) !== null);
  return { exists, isDir, dvdRoot: isDir && /video_ts/i.test(path) ? path : null };
}

export async function loadSettings(): Promise<string | null> {
  return mockGet('settings');
}

export async function saveSettings(text: string): Promise<void> {
  return mockSet('settings', text);
}

export async function loadRecovery(): Promise<string | null> {
  return mockGet('recovery');
}

export async function saveRecovery(text: string): Promise<void> {
  return mockSet('recovery', text);
}

const mockBackups = new Map<string, { path: string; savedAt: number; size: number }[]>();
export async function backupProject(path: string): Promise<void> {
  const text = mockFiles.get(path);
  if (text === undefined) return;
  const savedAt = Date.now() + (mockBackups.get(path)?.length ?? 0);
  const b = { path: `/backups/${savedAt}.scenescribe`, savedAt, size: text.length };
  mockFiles.set(b.path, text);
  mockBackups.set(path, [b, ...(mockBackups.get(path) ?? [])].slice(0, 10));
}

export async function listBackups(path: string): Promise<{ path: string; savedAt: number; size: number }[]> {
  return mockBackups.get(path) ?? [];
}

export async function latestVersion(): Promise<string | null> {
  return '1.0.0';
}

let workCache = 1_300_000_000;
export async function workCacheSize(): Promise<number> {
  return workCache;
}
export async function clearWorkCache(): Promise<void> {
  workCache = 0;
}

export async function clearRecovery(): Promise<void> {
  return mockSet('recovery', null);
}

export async function setAside(what: 'settings' | 'recovery'): Promise<string | null> {
  const text = mockGet(what);
  if (text === null) return null;
  const path = `/data/${what}-unreadable`;
  mockSet(`file:${path}`, text);
  mockSet(what, null);
  return path;
}

export async function readLegal(doc: 'notices' | 'license' | 'privacy'): Promise<string> {
  if (doc === 'license') return 'Required Notice: Copyright 2026 Scenescribe\n\n# PolyForm Noncommercial License 1.0.0 (dev mock)\n';
  if (doc === 'privacy') return '# Scenescribe Privacy Notice (dev mock)\n';
  return 'Scenescribe — Open-Source Notices (dev mock)\n\n1. Components\n■ FFmpeg — LGPL-3.0-or-later\n■ whisper.cpp — MIT\n';
}

export async function appVersion(): Promise<string> {
  return '1.0.0-dev';
}

export async function pickFile(title: string, _filters: FileFilter[]): Promise<string | null> {
  return window.prompt(`${title} (dev: enter a path)`) || null;
}

export async function pickFiles(title: string, _filters: FileFilter[]): Promise<string[]> {
  const r = window.prompt(`${title} (dev: enter paths separated by ;)`) || '';
  return r
    .split(/[;\n]/)
    .map((x) => x.trim())
    .filter(Boolean);
}

export async function pickFolder(title: string): Promise<string | null> {
  return window.prompt(`${title} (dev: enter a path)`) || null;
}

export async function pickSavePath(title: string, defaultPath: string, _filters: FileFilter[]): Promise<string | null> {
  return window.prompt(`${title} (dev: enter a path)`, defaultPath) || null;
}

export async function showWindow() {
  return;
}

export async function setWindowTitle(title: string) {
  document.title = title;
  return;
}

export async function setAlwaysOnTop(_on: boolean) {
  return;
}

export async function onCloseRequested(_handler: () => Promise<boolean>): Promise<() => void> {
  return () => {};
}

export async function quitApp() {
  return;
}

export async function onFileDrop(_handler: (e: DropEvent) => void): Promise<() => void> {
  return () => {};
}

export async function probeMedia(path: string, dvd: boolean): Promise<MediaInfo> {
  await new Promise((r) => setTimeout(r, 150));
  failIf('gone', `File not found: ${path}\nThe file may have been moved or deleted.`);
  if (dvd) {
    const audio: DvdAudio[] = [
      { streamId: 0x80, codec: 'AC3', channels: 6, language: null, note: null },
      { streamId: 0x81, codec: 'AC3', channels: 2, language: null, note: 'Commentary' },
    ];
    const titles: DvdTitle[] = [
      { number: 1, vts: 1, durationMs: 95_000, chapters: 1, angles: 1, sizeBytes: 60e6, audio },
      { number: 2, vts: 2, durationMs: 6_131_000, chapters: 24, angles: 1, sizeBytes: 4.1e9, audio },
      { number: 3, vts: 3, durationMs: 1_200_000, chapters: 4, angles: 1, sizeBytes: 600e6, audio },
    ];
    return { kind: 'dvd', durationMs: 6_131_000, startMs: 0, video: null, audio: [], subtitles: [], dvd: { root: path, titles, mainTitle: 2, estimated: false } };
  }
  return {
    kind: 'file',
    durationMs: 6_131_000,
    startMs: mockFail.has('shifted') ? 30_000 : 0,
    video: 'h264 1920x1080 23.98fps',
    audio: [
      { index: 0, codec: 'ac3', channels: 6, language: null, title: 'Track A', isDefault: true },
      { index: 1, codec: 'aac', channels: 2, language: null, title: 'Track B', isDefault: false },
    ],
    subtitles: /\.mkv$/i.test(path)
      ? [
          { index: 0, codec: 'subrip', language: 'eng', title: 'English', isDefault: true, text: true },
          { index: 1, codec: 'hdmv_pgs_subtitle', language: 'ita', title: null, isDefault: false, text: false },
        ]
      : [],
    dvd: null,
  };
}

export async function extractSubtitle(jobId: string, _path: string, track: number): Promise<string> {
  await mockJob(jobId, 400, 'subtitles');
  failIf('subs', 'Invalid data found when processing input. The file may be damaged.');
  if (track !== 0) throw new Error(`Subtitle track ${track + 1} is an image format (hdmv_pgs_subtitle). Only text subtitles can be imported.`);
  return '2\n00:00:06,000 --> 00:00:08,000\nWhere are you going tonight?\n\n1\n00:00:02,000 --> 00:00:04,000\nPaolo!\n';
}

export async function extractAudio(jobId: string, _req: ExtractRequest): Promise<ExtractResult> {
  await mockJob(jobId, 2500);
  return { wavPath: '/work/clean.wav', basePath: '/work/base.wav', durationMs: 6_131_000, reused: false };
}

export async function makeAudioSample(jobId: string, req: SampleRequest): Promise<string> {
  await mockJob(jobId, 400, 'sample');
  return `/work/sample-${req.cleanup ? 'clean' : 'orig'}.wav`;
}

const MOCK_TYPOS: Record<string, string[]> = { teh: ['the', 'tea'], recieve: ['receive'], becuase: ['because'], mason: ['mast'] };
export async function spellCheck(lang: string, texts: string[]): Promise<SpellMiss[][]> {
  if (!lang.startsWith('en')) throw new Error('Windows has no spell checker for this language.');
  return texts.map((t) => {
    const out: SpellMiss[] = [];
    const words = t.match(/[A-Za-z']+/g) ?? [];
    words.forEach((w, i) => {
      if (MOCK_TYPOS[w.toLowerCase()]) out.push({ word: w, suggestions: MOCK_TYPOS[w.toLowerCase()], repeated: false });
      else if (i > 0 && w.toLowerCase() === words[i - 1].toLowerCase()) out.push({ word: w, suggestions: [], repeated: true });
    });
    return out;
  });
}

export async function cancelJob(jobId: string): Promise<void> {
  mockCancelled.add(jobId);
  return;
}

let launchPath: string | null = (typeof window !== 'undefined' && (window as unknown as { __scenescribeLaunch?: string }).__scenescribeLaunch) || null;
const openPathListeners = new Set<() => void>();
export async function takeLaunchPath(): Promise<string | null> {
  const p = launchPath;
  launchPath = null;
  return p;
}
export async function onOpenPath(fn: () => void): Promise<() => void> {
  openPathListeners.add(fn);
  return () => openPathListeners.delete(fn);
}
export function openFromOutside(path: string) {
  launchPath = path;
  openPathListeners.forEach((f) => f());
}

export async function onJobProgress(fn: (p: JobProgress) => void): Promise<() => void> {
  mockProgress.add(fn);
  return () => mockProgress.delete(fn);
}

export async function smallFileUrl(_path: string, _type: string): Promise<string> {
  return '';
}

export async function makePreview(jobId: string, _req: PreviewRequest): Promise<string> {
  await mockJob(jobId, 1500, 'preview');
  return '/work/preview.webm';
}

export async function allowMediaFile(_path: string): Promise<void> {
  return;
}

export async function listModels(): Promise<ModelState[]> {
  return MOCK_MODELS.map((m) => ({ ...m }));
}

export async function downloadModel(jobId: string, id: string): Promise<string> {
  await mockJob(jobId, 2000, 'download');
  const m = MOCK_MODELS.find((x) => x.id === id);
  if (m) m.downloaded = true;
  return `/models/${id}`;
}

export async function deleteModel(id: string): Promise<void> {
  const m = MOCK_MODELS.find((x) => x.id === id);
  if (m) m.downloaded = false;
  return;
}

export async function gpuReport(): Promise<GpuReport> {
  return {
    adapters: [{ name: 'GPU A', vendor: 'other', vramMb: 8192 }],
    devices: [{ index: 0, name: 'GPU A', integrated: false }],
    cuda: [{ index: 0, name: 'GPU A', vramMb: 8192, computeCap: 8.6 }],
    note: null,
  };
}

export async function transcribe(jobId: string, args: TranscribeArgs): Promise<TranscribeResult> {
  await mockJob(jobId, 600, 'vad');
  await mockJob(jobId, 3000, 'transcribe');
  const cues = Array.from({ length: 120 }, (_, i) => ({
    start: 5000 + i * 4000,
    end: 7500 + i * 4000,
    text: args.multiLanguage && i % 10 === 3 ? `English line ${i + 1}` : `Recognized line ${i + 1}`,
    flag: i % 17 === 5 ? 'uncertain' : i % 29 === 7 ? 'stock' : '',
    ...(args.multiLanguage && i % 10 === 3 ? { lang: 'en' } : {}),
  }));
  return {
    cues,
    stats: { removedSilence: 4, removedRepeats: 2, shortenedLoops: 1, suspect: 9 },
    language: args.language === 'auto' ? 'xx' : args.language,
    languageProb: args.modelId.startsWith('cloud:') ? 0 : 0.93,
    detected: args.language === 'auto',
    fellBackToCpu: false,
    fallback: '',
    resumedBatches: 0,
    totalBatches: 3,
    speechMs: 480_000,
    sentAudioMs: args.modelId.startsWith('cloud:') ? 480_000 + 79 * 600 : 0,
  };
}

export async function separateVoices(jobId: string, args: VoiceArgs): Promise<VoiceResult> {
  await mockJob(jobId, 1500, 'voice');
  const k = args.numVoices ?? 4;
  const pick = (i: number) => [0, 0, 1, 0, 1, 2, 1, 3, 0, 2][i % 10] % k;
  const cues = args.cues.map((_, i) => ({ voice: pick(i), conf: i % 13 === 4 ? 0.2 : 0.9, mixed: i % 31 === 9 ? [pick(i), (pick(i) + 1) % k] : [] }));
  const voices = Array.from({ length: k }, (_, v) => {
    const idx = cues.map((c, i) => (c.voice === v ? i : -1)).filter((i) => i >= 0);
    return { cueCount: idx.length, speechMs: idx.length * 2500, samples: idx.slice(0, 3) };
  });
  return { voices, cues, reused: 0 };
}

export async function cudaStatus(): Promise<CudaStatus> {
  return { ...mockCuda };
}

export async function cudaDownload(jobId: string): Promise<void> {
  await mockJob(jobId, 2000, 'download');
  mockCuda.installed = true;
  mockCuda.installedSize = 789_000_000;
  return;
}

export async function cudaRemove(): Promise<void> {
  mockCuda.installed = false;
  mockCuda.installedSize = 0;
  return;
}

export async function llmSetKey(provider: string, key: string): Promise<void> {
  if (key.trim()) mockKeys.add(provider);
  else mockKeys.delete(provider);
  return;
}

export async function llmKeyStatus(providers: string[]): Promise<Record<string, boolean>> {
  return Object.fromEntries(providers.map((p) => [p, mockKeys.has(p)]));
}

export async function llmSetVertex(source: { path?: string; key?: string }): Promise<VertexInfo> {
  mockVertex = source.path ? { kind: 'serviceAccount', email: 'app@demo-project.iam.gserviceaccount.com', project: 'demo-project' } : { kind: 'apiKey', email: '', project: '' };
  mockKeys.add('vertex');
  return mockVertex;
}

export async function llmVertexInfo(): Promise<VertexInfo | null> {
  return mockKeys.has('vertex') ? mockVertex : null;
}

export async function llmModels(cfg: EngineConfig): Promise<string[]> {
  await new Promise((r) => setTimeout(r, 300));
  return cfg.provider === 'anthropic' ? ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-preview-x'] : ['model-a', 'model-b'];
}

export async function llmComplete(jobId: string, cfg: EngineConfig, system: string, user: string, _maxTokens = 16000, search = false): Promise<Completion> {
  if (search) {
    await mockJob(jobId, 800, 'search');
    const text = JSON.stringify({
      found: true,
      identified: 'Sample & Title (2020, UK)',
      caution: '',
      work: 'Sample drama set in a small harbour town. Formal speech at work, casual at home.',
      characters: 'Clara → Mason: 존댓말\nMason → Clara: 존댓말\nNora → Clara: 반말',
      notes: 'Keep Mr. Mason as 메이슨 씨 throughout',
      people: [
        { name: '클라라', original: 'Clara', note: 'Lead, runs the family shop' },
        { name: '메이슨', original: 'Mason', note: 'Harbour master' },
        { name: '노라', original: 'Nora', note: 'Elder sister' },
      ],
      glossary: [
        { source: 'Oakfield', target: '오크필드' },
        { source: 'Westbrook', target: '웨스트브룩' },
      ],
      sources: ['https://example.com/sample-film'],
    });
    return { text, usage: { inputTokens: 2000, outputTokens: 600, cacheReadTokens: 0, webSearches: 4, thinkingTokens: 200 }, truncated: false, model: cfg.model };
  }
  await mockJob(jobId, mockFail.has('slow') ? 3000 : 400, 'translate');
  failIf('llm', "Couldn't connect to the translation engine. Check your internet connection.\n(connection reset)");
  if (user.includes('[Alternatives]')) {
    const n = /line \[(\d+)\] only/.exec(user)?.[1] ?? '1';
    const text = `1) 후보 가 ${n}\n2) 후보 나 ${n}\n3) "후보 다 ${n}"`;
    return { text, usage: { inputTokens: system.length + user.length, outputTokens: text.length, cacheReadTokens: 0, webSearches: 0, thinkingTokens: 0 }, truncated: false, model: cfg.model };
  }
  const body = user.includes('[Translate]') ? user.split('[Translate]')[1] : user;
  const lines = body.split('\n').filter((l) => /^\[\d+\] /.test(l));
  if (system.includes('transcript editor')) {
    await mockJob(jobId, 300, 'review');
    const lines = user.split('\n').filter((l) => /^\[\d+\] /.test(l));
    const out = lines
      .filter((_, k) => k % 5 === 1)
      .map((l) => {
        const [, n, text] = /^\[(\d+)\] (.*)$/.exec(l)!;
        return `[${n}] misheard | Word doesn't fit the context | ${text} (fixed)`;
      });
    const text = ['= Jon → John', ...out].join('\n');
    return { text, usage: { inputTokens: system.length + user.length, outputTokens: text.length, cacheReadTokens: 0, webSearches: 0, thinkingTokens: 0 }, truncated: false, model: cfg.model };
  }
  if (system.includes('senior subtitle editor')) {
    await mockJob(jobId, 300, 'review');
    const lines = user.split('\n').filter((l) => /^\[\d+\] /.test(l));
    const out = lines
      .filter((_, k) => k % 7 === 2)
      .map((l) => {
        const n = /^\[(\d+)\]/.exec(l)![1];
        const tr = l.split(' ⇒ ')[1] ?? '';
        return `[${n}] register | Switched from formal to casual | ${tr} (검수)`;
      });
    const text = [...out, '@ 존 → 제인: 존댓말'].join('\n') || 'NONE';
    return { text, usage: { inputTokens: system.length + user.length, outputTokens: text.length, cacheReadTokens: 0, webSearches: 0, thinkingTokens: 0 }, truncated: false, model: cfg.model };
  }
  const speakers = system.includes('character number');
  const condense = system.includes('shorten translations');
  const text = lines
    .map((l, k) => {
      if (speakers) return l.replace(/^\[(\d+)\].*$/, `[$1] ${(k % 2) + 1}`);
      const m = /^\[(\d+)\] \(≤(\d+)\) .* ⇒ (.*)$/.exec(l);
      if (condense && m) return `[${m[1]}] ${[...m[3]].slice(0, Number(m[2])).join('')}`;
      return l.replace(/^\[(\d+)\] (?:\(≤\d+\) )?(.*)$/, '[$1] (번역) $2');
    })
    .join('\n');
  return { text, usage: { inputTokens: system.length + user.length, outputTokens: text.length + 50, cacheReadTokens: 0, webSearches: 0, thinkingTokens: 50 }, truncated: false, model: cfg.model };
}

export async function detectShots(jobId: string, _input: string): Promise<number[]> {
  await mockJob(jobId, 600, 'shots');
  return Array.from({ length: 60 }, (_, i) => (i + 1) * 10_000);
}

export async function waveform(_wavPath: string, perSec: number): Promise<number[]> {
  const n = 2 * 3600 * perSec;
  return Array.from({ length: n }, (_, i) => {
    const t = i / perSec;
    const speech = t % 4 < 2.6 ? 1 : 0.08;
    return Math.round(255 * speech * (0.4 + 0.6 * Math.abs(Math.sin(i * 0.7) * Math.cos(i * 0.13))));
  });
}

export async function transcribeClip(jobId: string, args: TranscribeArgs, start: number, _end: number): Promise<ClipResult> {
  await mockJob(jobId, 400, 'transcribe');
  const language = args.language === 'auto' ? 'en' : args.language;
  if (language === 'de') return { text: 'Vielen Dank.', language, languageProb: 1, suspect: 'stock' };
  if (args.vadThreshold <= 0.25) {
    const segments = [0, 1, 2].map((k) => ({ start: start + k * 4000, end: start + k * 4000 + 3500, text: `la la line ${k + 1}` }));
    return { text: segments.map((x) => x.text).join(' '), segments, language, languageProb: 1, suspect: '' };
  }
  return { text: `[${language}] clip at ${Math.round(start / 1000)}s`, language, languageProb: args.language === 'auto' ? 0.8 : 1, suspect: '' };
}

export async function transcribeClips(jobId: string, args: TranscribeArgs, spans: [number, number][]): Promise<ClipResult[]> {
  await mockJob(jobId, 400, 'transcribe');
  return spans.map(([start], k) => {
    const language = args.language === 'auto' ? 'en' : args.language;
    if (k === 2) return { text: '', language, languageProb: 0, suspect: 'empty' };
    return { text: `[${args.modelId}] clip at ${Math.round(start / 1000)}s`, language, languageProb: 1, suspect: '' };
  });
}
