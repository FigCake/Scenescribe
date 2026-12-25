import type { ExportKind } from './exportSubs';
import { type Project } from './project';
import { extName } from './paths';

export type QueueStatus = 'wait' | 'run' | 'done' | 'fail' | 'stop';

export interface QueueItem {
  id: string;
  path: string;
  status: QueueStatus;
  note: string;
  outputs: string[];
  projectPath?: string;
}

export interface QueueOptions {
  translate: boolean;
  exportKind: ExportKind | null;
  review: QueueReview;
}

export type QueueReview = 'none' | 'first' | 'each';

export const QUEUE_REVIEWS: { value: QueueReview; label: string }[] = [
  { value: 'none', label: 'Never' },
  { value: 'first', label: 'First File Only' },
  { value: 'each', label: 'Every File' },
];

export const DEFAULT_QUEUE_OPTIONS: QueueOptions = { translate: false, exportKind: null, review: 'none' };

export function sanitizeQueueOptions(raw: unknown): QueueOptions {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<QueueOptions>;
  return {
    translate: r.translate === true,
    exportKind: typeof r.exportKind === 'string' ? r.exportKind : null,
    review: QUEUE_REVIEWS.some((x) => x.value === r.review) ? r.review! : 'none',
  };
}

export function sanitizeQueueItems(raw: unknown): QueueItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: QueueItem[] = [];
  for (const x of raw) {
    if (!x || typeof x !== 'object' || typeof x.id !== 'string' || typeof x.path !== 'string' || !x.path || seen.has(x.id)) continue;
    seen.add(x.id);
    const status: QueueStatus = ['wait', 'done', 'fail', 'stop'].includes(x.status) ? x.status : 'stop';
    out.push({
      id: x.id,
      path: x.path,
      status,
      note: typeof x.note === 'string' ? x.note.slice(0, 500) : '',
      outputs: Array.isArray(x.outputs) ? x.outputs.filter((o: unknown): o is string => typeof o === 'string').slice(0, 5) : [],
      ...(typeof x.projectPath === 'string' && x.projectPath ? { projectPath: x.projectPath } : {}),
    });
  }
  return out.slice(0, 500);
}

export function moveItem(items: QueueItem[], id: string, delta: -1 | 1): QueueItem[] {
  const i = items.findIndex((x) => x.id === id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= items.length || items[i].status !== 'wait') return items;
  const next = [...items];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

export function pausesAfter(review: QueueReview, n: number): boolean {
  return review === 'each' || (review === 'first' && n === 0);
}

export const QUEUE_STATUS_LABEL: Record<QueueStatus, string> = { wait: 'Waiting', run: 'Running', done: 'Done', fail: 'Failed', stop: 'Stopped' };

export function projectFromTemplate(t: Project): Project {
  const now = new Date().toISOString();
  return { ...t, createdAt: now, updatedAt: now, media: { path: null, kind: null }, audioResult: null, detectedLanguage: null, voices: [], preview: null, cues: [], usage: [], spellingSuggestions: [] };
}

export function numberedPath(path: string, n: number): string {
  if (n <= 1) return path;
  const ext = extName(path);
  const stem = ext ? path.slice(0, path.length - ext.length - 1) : path;
  return `${stem} (${n})${ext ? `.${ext}` : ''}`;
}

export async function freePath(path: string, exists: (p: string) => Promise<boolean>): Promise<string> {
  for (let n = 1; n < 1000; n++) {
    const p = numberedPath(path, n);
    if (!(await exists(p))) return p;
  }
  return numberedPath(path, Date.now());
}

export function addPaths(items: QueueItem[], paths: string[], makeId: () => string): QueueItem[] {
  const have = new Set(items.map((x) => x.path));
  const extra: QueueItem[] = [];
  for (const p of paths) {
    const path = p.trim();
    if (!path || have.has(path)) continue;
    have.add(path);
    extra.push({ id: makeId(), path, status: 'wait', note: '', outputs: [] });
  }
  return [...items, ...extra];
}

export function resetFailed(items: QueueItem[]): QueueItem[] {
  return items.map((x) =>
    x.status === 'fail' || x.status === 'stop' ? { id: x.id, path: x.path, status: 'wait', note: '', outputs: [], ...(x.projectPath ? { projectPath: x.projectPath } : {}) } : x,
  );
}

export function queueSummary(items: QueueItem[]): string {
  const count = (s: QueueStatus) => items.filter((x) => x.status === s).length;
  return [
    `${items.length} files`,
    count('done') ? `${count('done')} done` : null,
    count('fail') ? `${count('fail')} failed` : null,
    count('stop') ? `${count('stop')} stopped` : null,
    count('wait') ? `${count('wait')} waiting` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}
