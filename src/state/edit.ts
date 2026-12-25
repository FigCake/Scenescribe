import * as C from '../lib/cues';
import type { Cue, Project } from '../lib/project';
import { get, set, setStatus, updateProject } from './store';

export const UNDO_KEYS = [
  'cues',
  'voices',
  'characters',
  'glossary',
  'prompts',
  'recognitionHints',
  'spellingSuggestions',
  'spellingRules',
  'mishearings',
  'targetLanguage',
  'translationStyle',
  'subtitleRules',
  'lineTypes',
  'registerNotes',
  'autoApplyRules',
] as const satisfies readonly (keyof Project)[];

type UndoData = Pick<Project, (typeof UNDO_KEYS)[number]> & Partial<Pick<Project, 'seriesPath'>>;

interface Snapshot {
  data: UndoData;
  selected: number;
  label: string;
}

const LIMIT = 200;
let past: Snapshot[] = [];
let future: Snapshot[] = [];

function snap(label: string): Snapshot {
  const s = get();
  const data = {} as Record<string, unknown>;
  for (const k of UNDO_KEYS) data[k] = s.project[k];
  return { data: data as unknown as UndoData, selected: s.selectedCue, label };
}

let lastMerge = { key: '', at: 0 };

function push(s: Snapshot) {
  past.push(s);
  if (past.length > LIMIT) past.shift();
  future = [];
}

function notify() {
  set({ historySize: [past.length, future.length] });
}

export function mergingWith(key: string): boolean {
  return lastMerge.key === key;
}

export function resetHistory() {
  past = [];
  future = [];
  lastMerge = { key: '', at: 0 };
  notify();
}

export function editCues(label: string, fn: (cues: Cue[]) => Cue[], selected?: number) {
  const before = snap(label);
  const next = fn(before.data.cues);
  if (next === before.data.cues) return;
  push(before);
  lastMerge = { key: '', at: 0 };
  updateProject((p) => ({ ...p, cues: next }));
  if (selected !== undefined) set({ selectedCue: Math.min(selected, next.length - 1) });
  notify();
}

export function editProject(label: string, fn: (p: Project) => Project, mergeKey?: string, mergeWindowMs = 2000) {
  const before = snap(label);
  const next = fn(get().project);
  if (next === get().project) return;
  if (next.seriesPath !== get().project.seriesPath) before.data.seriesPath = get().project.seriesPath;
  const now = Date.now();
  const merge = !!mergeKey && mergeKey === lastMerge.key && now - lastMerge.at < mergeWindowMs && past.length > 0;
  if (!merge) push(before);
  else future = [];
  lastMerge = { key: mergeKey ?? '', at: now };
  updateProject(() => next);
  notify();
}

function counterpart(s: Snapshot): Snapshot {
  const now = snap(s.label);
  if ('seriesPath' in s.data) now.data.seriesPath = get().project.seriesPath;
  return now;
}

function restore(s: Snapshot) {
  updateProject((p) => ({ ...p, ...s.data }));
  set({ selectedCue: Math.min(s.selected, s.data.cues.length - 1) });
}

export function undo() {
  const s = past.pop();
  if (!s) return;
  lastMerge = { key: '', at: 0 };
  future.push(counterpart(s));
  restore(s);
  setStatus(`Undone: ${s.label}`);
  notify();
}

export function redo() {
  const s = future.pop();
  if (!s) return;
  lastMerge = { key: '', at: 0 };
  past.push(counterpart(s));
  restore(s);
  setStatus(`Redone: ${s.label}`);
  notify();
}

export const canUndo = () => past.length > 0;
export const canRedo = () => future.length > 0;

const sel = () => get().selectedCue;
const hasSel = () => sel() >= 0 && sel() < get().project.cues.length;
export const canEditRow = hasSel;

export function setText(i: number, field: 'text' | 'tr', value: string) {
  editCues(field === 'text' ? 'Edit source' : 'Edit translation', (cues) => C.setCueText(cues, i, field, value));
}

export function setTimes(i: number, start: number, end: number) {
  let index = i;
  editCues('Change timing', (cues) => {
    const r = C.setCueTimes(cues, i, start, end);
    index = r.index;
    return r.cues;
  });
  set({ selectedCue: index });
}

export function split(at?: number) {
  if (!hasSel()) return;
  const i = sel();
  editCues('Split line', (cues) => C.splitCue(cues, i, at), i);
}

export function mergeNext() {
  if (!hasSel()) return;
  const i = sel();
  editCues('Merge lines', (cues) => C.mergeWithNext(cues, i), i);
}

export function remove() {
  if (!hasSel()) return;
  const i = sel();
  editCues('Delete line', (cues) => C.deleteCue(cues, i), Math.max(0, i - (i >= get().project.cues.length - 1 ? 1 : 0)));
}

export function insert(at?: number) {
  let index = 0;
  editCues('Insert line', (cues) => {
    const r = C.insertCue(cues, sel(), at);
    index = r.index;
    return r.cues;
  });
  set({ selectedCue: index, editing: { index, field: 'text' } });
}

export function timeToPlayer(which: 'start' | 'end') {
  if (!hasSel()) return;
  const i = sel();
  const c = get().project.cues[i];
  const ms = get().playerMs;
  if (which === 'start') setTimes(i, ms, Math.max(c.end, ms + C.MIN_CUE_MS));
  else setTimes(i, Math.min(c.start, ms - C.MIN_CUE_MS), ms);
}

export function move(delta: number) {
  const n = get().project.cues.length;
  if (!n) return;
  const cur = sel();
  set({ selectedCue: Math.max(0, Math.min(n - 1, (cur < 0 ? 0 : cur) + delta)) });
}

export function setEffect(i: number, effect: import('../lib/project').EffectId | undefined) {
  editCues('Change effect', (cues) => {
    const c = cues[i];
    if (!c || c.effect === effect) return cues;
    const { effect: _e, ...rest } = c;
    return cues.map((x, k) => (k === i ? (effect ? { ...rest, effect } : rest) : x));
  });
}

export function checkpoint(label: string) {
  push(snap(label));
  lastMerge = { key: '', at: 0 };
  notify();
}
