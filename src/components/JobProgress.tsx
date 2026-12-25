import { t } from '../lib/i18n';
import { useEffect, useState } from 'react';
import { cancelJob } from '../state/audio';
import { useStore, type Job } from '../state/store';

const STAGE_LABEL: Record<string, string> = {
  extract: 'Extracting audio',
  cleanup: 'Cleaning audio',
  sample: 'Preparing clip',
  download: 'Downloading',
  verify: 'Verifying',
  vad: 'Finding speech',
  language: 'Detecting language',
  transcribe: 'Transcribing',
  voice: 'Analyzing voices',
  cluster: 'Grouping voices',
  unpack: 'Unpacking CUDA',
  preview: 'Making preview',
  translate: 'Translating',
  speakers: 'Assigning speakers',
  search: 'Searching reference info',
  condense: 'Shortening',
  shots: 'Detecting shot changes',
  subtitles: 'Extracting subtitles',
};

export function remainingSec(job: Job, now: number): number | null {
  const done = job.fraction - job.stageStartFraction;
  if (done < 0.02 || job.fraction >= 1) return null;
  const elapsed = (now - job.stageStartedAt) / 1000;
  return (elapsed / done) * (1 - job.fraction);
}

export function formatRemaining(sec: number | null): string {
  if (sec === null) return 'Estimating time…';
  if (sec < 60) return `about ${Math.max(1, Math.round(sec))} s left`;
  const m = Math.round(sec / 60);
  return m < 60 ? `about ${m} min left` : `about ${Math.floor(m / 60)} h ${m % 60} min left`;
}

function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

export function JobProgress() {
  const job = useStore((s) => s.job);
  const now = useNow(!!job);
  if (!job) return null;
  const pct = Math.round(job.fraction * 100);
  return (
    <div className="job">
      <div className="job-line">
        <span className="job-stage">{STAGE_LABEL[job.stage] ?? t(job.label)}</span>
        <span className="num">{pct}%</span>
      </div>
      <div className="bar">
        <i style={{ width: `${pct}%` }} />
      </div>
      {job.detail && <div className="job-line muted">{job.detail}</div>}
      <div className="job-line">
        <span className="muted">{formatRemaining(remainingSec(job, now))}</span>
        <button className="btn small danger" onClick={() => void cancelJob()}>
          {t('Stop')}
        </button>
      </div>
    </div>
  );
}

export function StatusJob() {
  const job = useStore((s) => s.job);
  const now = useNow(!!job);
  if (!job) return null;
  const pct = Math.round(job.fraction * 100);
  return (
    <div className="status-job">
      <span>{STAGE_LABEL[job.stage] ?? t(job.label)}</span>
      <span className="progress">
        <i style={{ width: `${pct}%` }} />
      </span>
      <span className="num">{pct}%</span>
      <span className="muted">{formatRemaining(remainingSec(job, now))}</span>
      <button className="icon-btn" title={t('Stop')} onClick={() => void cancelJob()}>
        ■
      </button>
    </div>
  );
}
