import * as native from '../lib/native';
import { alertError, get, set, setStatus, type Job } from './store';

let jobSeq = 0;
export function newJob(kind: Job['kind'], label: string): Job {
  const now = Date.now();
  return { id: `${kind}-${now}-${++jobSeq}`, kind, label, stage: '', fraction: 0, startedAt: now, stageStartedAt: now, stageStartFraction: 0 };
}

export function isCancel(e: unknown) {
  return e === native.CANCELLED || (e instanceof Error && e.message === native.CANCELLED) || String(e) === native.CANCELLED;
}

export function isRefused(e: unknown) {
  return (e instanceof Error ? e.message : String(e)).startsWith('REFUSED:');
}

export interface JobRun {
  job: Job;
  progress(patch: Partial<Pick<Job, 'stage' | 'fraction' | 'detail'>>): void;
  cancelled(): boolean;
  stopIfCancelled(): void;
}

export interface JobOptions {
  kind: Job['kind'];
  label: string;
  stage?: string;
  detail?: string;
  onCancel: string | (() => string);
  errorTitle: string;
}

export async function runJob<T>(o: JobOptions, work: (r: JobRun) => Promise<T>): Promise<T | null> {
  if (get().job) return null;
  const job: Job = { ...newJob(o.kind, o.label), stage: o.stage ?? '', detail: o.detail };
  set({ job });
  const cancelled = () => get().job?.id === job.id && !!get().job?.cancelRequested;
  const run: JobRun = {
    job,
    cancelled,
    progress(patch) {
      const cur = get().job;
      if (cur?.id === job.id) set({ job: { ...cur, ...patch } });
    },
    stopIfCancelled() {
      if (cancelled()) throw new Error(native.CANCELLED);
    },
  };
  try {
    return await work(run);
  } catch (e) {
    if (isCancel(e)) setStatus(typeof o.onCancel === 'function' ? o.onCancel() : o.onCancel, 'warn');
    else await alertError(o.errorTitle, e instanceof Error ? new Error(e.message.replace(/^REFUSED:/, '')) : e);
    return null;
  } finally {
    if (get().job?.id === job.id) set({ job: null });
  }
}
