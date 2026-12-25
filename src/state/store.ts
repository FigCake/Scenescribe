import * as native from '../lib/native';
import type { SpellResults } from '../lib/spelling';
import type { UiLang } from '../lib/i18n';
import { sanitizeLineTypes, type LineTypeSettings } from '../lib/lineKinds';
import { create } from 'zustand';
import { createProject, type Cue, type Project } from '../lib/project';
import type { CudaStatus, GpuReport, MediaInfo, ModelState } from '../lib/native';
import { DEFAULT_GENERAL } from '../lib/prompts';
import { DEFAULT_ENGINE, type EngineSettings } from '../lib/engines';
import { DEFAULT_EXPORT, type ExportKind, type ExportOptions } from '../lib/exportSubs';
import type { FindState } from './find';
import type { SeriesDraft } from './series';
import type { RelistenItem } from './relisten';
import type { LoadedSeries } from './seriesLink';
import { DEFAULT_TIMING, type TimingOptions } from '../lib/timing';
import { DEFAULT_QUEUE_OPTIONS, type QueueItem, type QueueOptions } from '../lib/queue';
import type { BatchFixRequest } from '../lib/batchFixes';

export type Step = 1 | 2 | 3 | 4;
export type Theme = 'system' | 'light' | 'dark';

export const STEPS: { id: Step; label: string; short: string }[] = [
  { id: 1, label: 'Transcribe', short: 'Transcribe' },
  { id: 2, label: 'Reference Info', short: 'Reference Info' },
  { id: 3, label: 'Translate', short: 'Translate' },
  { id: 4, label: 'Review & Export', short: 'Review' },
];

export interface AppSettings {
  theme: Theme;
  trFirst: boolean;
  language: UiLang | null;
  autosave: boolean;
  reopenLast: boolean;
  recent: string[];
  lastProjectPath: string | null;
  globalGeneral: string | null;
  defaultLineTypes: LineTypeSettings | null;
  alwaysOnTop: boolean;
  engine: EngineSettings;
  exportOptions: ExportOptions;
  autoLineBreak: boolean;
  timingOptions: Omit<TimingOptions, 'fps'>;
  queueOptions: QueueOptions;
  queueItems: QueueItem[];
  batchSize: number | null;
  showReceipt: boolean;
  checkUpdates: boolean;
  seenGuide: boolean;
  lastUpdateCheck: number;
  reviewAutoplay: boolean;
  syncStep: number;
  layout: {
    step: Step;
    sideOpen: boolean;
    videoOpen: boolean;
    waveOpen: boolean;
    sideWidth: number;
    videoHeight: number;
    waveHeight: number;
    nowCueOpen: boolean;
    clockOpen: boolean;
  };
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  trFirst: false,
  language: null,
  autosave: true,
  reopenLast: true,
  recent: [],
  lastProjectPath: null,
  globalGeneral: null,
  defaultLineTypes: null,
  alwaysOnTop: false,
  engine: DEFAULT_ENGINE,
  exportOptions: DEFAULT_EXPORT,
  autoLineBreak: true,
  timingOptions: DEFAULT_TIMING,
  queueOptions: DEFAULT_QUEUE_OPTIONS,
  queueItems: [],
  batchSize: null,
  showReceipt: true,
  checkUpdates: false,
  seenGuide: false,
  lastUpdateCheck: 0,
  reviewAutoplay: true,
  syncStep: 100,
  layout: { step: 1, sideOpen: true, videoOpen: true, waveOpen: true, sideWidth: 340, videoHeight: 300, waveHeight: 96, nowCueOpen: true, clockOpen: true },
};

export function generalDefault(s: AppSettings): string {
  return s.globalGeneral ?? DEFAULT_GENERAL;
}

export function newProjectFor(s: AppSettings): Project {
  const p = createProject(generalDefault(s));
  return s.defaultLineTypes ? { ...p, lineTypes: sanitizeLineTypes(s.defaultLineTypes) } : p;
}

export type StatusKind = 'info' | 'ok' | 'warn' | 'error';

export interface DialogButton {
  label: string;
  value: string;
  kind?: 'primary' | 'danger' | 'default';
}

export interface DialogRequest {
  title: string;
  message: string;
  detail?: string;
  input?: { value: string; placeholder?: string };
  buttons: DialogButton[];
  cancelValue: string;
  resolve: (value: string, text?: string) => void;
}

export interface Job {
  id: string;
  kind: 'extract' | 'sample' | 'download' | 'transcribe' | 'voice' | 'preview' | 'translate' | 'subtitles';
  label: string;
  stage: string;
  fraction: number;
  startedAt: number;
  stageStartedAt: number;
  stageStartFraction: number;
  cancelRequested?: boolean;
  detail?: string;
}

interface State {
  ready: boolean;
  settings: AppSettings;
  project: Project;
  path: string | null;
  dirty: boolean;
  savedAt: number | null;
  revision: number;
  exportedRevision: number | null;
  status: { text: string; kind: StatusKind; at: number } | null;
  selectedCue: number;
  dialog: DialogRequest | null;
  dragOver: boolean;
  openMenu: string | null;
  mediaInfo: MediaInfo | null;
  mediaInfoFor: string | null;
  mediaError: string | null;
  probing: boolean;
  job: Job | null;
  spelling: SpellResults | null;
  compare: { label: string; cues: Cue[]; byId: boolean } | null;
  fixOffer: { field: 'text' | 'tr'; from: string; to: string; count: number } | null;
  models: ModelState[] | null;
  gpu: GpuReport | null;
  cuda: CudaStatus | null;
  modal: 'batchFixes' | 'models' | 'sync' | 'engine' | 'glossary' | 'workinfo' | 'export' | 'settings' | 'notices' | 'license' | 'privacy' | 'timing' | 'series' | 'queue' | 'relisten' | 'relistenResults' | 'receipt' | 'aiReview' | 'sourceReview' | 'seriesHub' | 'alternatives' | 'backups' | 'lineTypes' | 'compare' | null;
  seriesDraft: SeriesDraft | null;
  wave: { path: string; perSec: number; peaks: Uint8Array } | null;
  series: LoadedSeries | null;
  relistenResults: RelistenItem[] | null;
  alternatives: { cueId: string; options: string[] } | null;
  receiptView: string | null;
  queue: { items: QueueItem[]; running: boolean; stopping: boolean; paused: string | null };
  batchFixes: BatchFixRequest | null;
  exportKind: ExportKind;
  find: FindState | null;
  shots: { input: string; list: number[] } | null;
  sample: { variant: 'orig' | 'clean'; path: string; url: string } | null;
  flow: 'transcribe' | 'voice' | null;
  editing: { index: number; field: 'text' | 'tr' | 'time' | 'speaker' } | null;
  historySize: [number, number];
  playerMs: number;
  follow: boolean;
  overlay: 'src' | 'tr' | 'off';
  viewDelay: number;
  viewDelayOpen: boolean;
  nudged: { key: string; origin: number } | null;
  rowMenu: { x: number; y: number } | null;
  voiceSample: { voiceId: string; text: string; url: string; n: number } | null;
}

export const useStore = create<State>(() => ({
  ready: false,
  settings: DEFAULT_SETTINGS,
  project: createProject(DEFAULT_GENERAL),
  path: null,
  dirty: false,
  savedAt: null,
  revision: 0,
  exportedRevision: null,
  status: null,
  selectedCue: -1,
  dialog: null,
  dragOver: false,
  openMenu: null,
  mediaInfo: null,
  mediaInfoFor: null,
  mediaError: null,
  probing: false,
  job: null,
  spelling: null,
  compare: null,
  fixOffer: null,
  sample: null,
  flow: null,
  voiceSample: null,
  editing: null,
  historySize: [0, 0],
  playerMs: 0,
  follow: true,
  overlay: 'src',
  viewDelay: 0,
  viewDelayOpen: false,
  nudged: null,
  rowMenu: null,
  models: null,
  gpu: null,
  cuda: null,
  modal: null,
  exportKind: 'tr',
  find: null,
  shots: null,
  seriesDraft: null,
  wave: null,
  queue: { items: [], running: false, stopping: false, paused: null },
  batchFixes: null,
  receiptView: null,
  relistenResults: null,
  alternatives: null,
  series: null,
}));

export const get = useStore.getState;
export const set = useStore.setState;

export function updateProject(fn: (p: Project) => Project) {
  const s = get();
  const next = fn(s.project);
  if (next === s.project) return;
  set({ project: next, dirty: true, revision: s.revision + 1 });
}

export function updateSettings(fn: (s: AppSettings) => AppSettings) {
  set({ settings: fn(get().settings) });
}

export function updateLayout(patch: Partial<AppSettings['layout']>) {
  updateSettings((s) => ({ ...s, layout: { ...s.layout, ...patch } }));
}

export function setStatus(text: string, kind: StatusKind = 'info') {
  set({ status: { text, kind, at: Date.now() } });
}

let errorSink: ((title: string, message: string) => void) | null = null;

export function setErrorSink(fn: typeof errorSink) {
  errorSink = fn;
}

const dialogQueue: DialogRequest[] = [];

function showDialog(req: DialogRequest) {
  if (get().dialog) dialogQueue.push(req);
  else set({ dialog: req });
}

function closeDialog() {
  set({ dialog: dialogQueue.shift() ?? null });
}

export function ask(req: Omit<DialogRequest, 'resolve'>): Promise<string> {
  return new Promise((resolve) => {
    showDialog({
      ...req,
      resolve: (v) => {
        closeDialog();
        resolve(v);
      },
    });
  });
}

export async function askText(title: string, message: string, value: string, placeholder = '', okLabel = 'OK'): Promise<string | null> {
  return new Promise((resolve) => {
    showDialog({
      title,
      message,
      input: { value, placeholder },
      buttons: [
        { label: okLabel, value: 'ok', kind: 'primary' },
        { label: 'Cancel', value: 'cancel' },
      ],
      cancelValue: 'cancel',
      resolve: (v, text) => {
        closeDialog();
        resolve(v === 'ok' ? (text ?? '').trim() : null);
      },
    });
  });
}

export function notify(title: string, message: string): Promise<string> {
  if (errorSink) {
    errorSink(title, message);
    return Promise.resolve('ok');
  }
  return ask({ title, message, buttons: [{ label: 'OK', value: 'ok', kind: 'primary' }], cancelValue: 'ok' });
}

export function alertError(title: string, err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  native.logMessage('error', `${title}: ${message}`);
  setStatus(title, 'error');
  return notify(title, message);
}
