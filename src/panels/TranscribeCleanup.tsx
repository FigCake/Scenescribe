import { t } from '../lib/i18n';
import { useEffect, useRef, useState } from 'react';
import * as Au from '../state/audio';
import { useStore } from '../state/store';
import { type Denoise } from '../lib/project';
import { formatDuration, parseClock } from '../lib/format';
import { Help } from '../components/common';

const DENOISE: { value: Denoise; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'light', label: 'Mild' },
  { value: 'strong', label: 'Strong' },
];

export function CleanupSection() {
  const media = useStore((s) => s.project.media.path);
  const audio = useStore((s) => s.project.audio);
  const result = useStore((s) => s.project.audioResult);
  const project = useStore((s) => s.project);
  const sample = useStore((s) => s.sample);
  const job = useStore((s) => s.job);
  const [start, setStart] = useState('');
  const audioRef = useRef<HTMLAudioElement>(null);
  const baseOk = Au.baseReady(project);

  useEffect(() => {
    if (result && !start) setStart(formatDuration(Math.round(result.durationMs / 4 / 1000) * 1000));
  }, [result, start]);

  useEffect(() => {
    if (sample?.url && audioRef.current) {
      audioRef.current.load();
      void audioRef.current.play().catch(() => {});
    }
  }, [sample]);

  if (!media) return null;
  const busy = !!job;
  const startMs = parseClock(start) ?? 0;
  const anyOn = audio.denoise !== 'off' || audio.bandpass || audio.normalize;

  return (
    <div className="section">
      <div className="section-head">
        <span className="label">{t('Audio Cleanup')}</span>
        <Help title="Audio Cleanup">{`Makes dialogue clearer in old recordings with noise, hiss, or hum. Off by default.
Too much cleanup can muffle speech. Use Compare to listen before deciding.`}</Help>
      </div>
      <div className="field">
        <span>{t('Noise Reduction')}</span>
        <div className="seg" role="radiogroup">
          {DENOISE.map((d) => (
            <button
              key={d.value}
              role="radio"
              aria-checked={audio.denoise === d.value}
              className={audio.denoise === d.value ? 'on' : ''}
              disabled={busy}
              onClick={() => Au.setAudio({ denoise: d.value })}
            >
              {t(d.label)}
            </button>
          ))}
        </div>
      </div>
      <label className="check">
        <input type="checkbox" checked={audio.bandpass} disabled={busy} onChange={(e) => Au.setAudio({ bandpass: e.target.checked })} />
        {t('Cut Hum and Hiss')}
      </label>
      <label className="check">
        <input type="checkbox" checked={audio.normalize} disabled={busy} onChange={(e) => Au.setAudio({ normalize: e.target.checked })} />
        {t('Normalize Volume')}
      </label>

      <div className="compare">
        <div className="field">
          <span>{t('Compare')}</span>
          <input
            className="clock"
            value={start}
            onChange={(e) => setStart(e.target.value)}
            placeholder="0:25:00"
            title="Position (h:mm:ss)"
            disabled={!baseOk}
          />
        </div>
        <div className="row">
          <button className="btn small" disabled={!baseOk || busy} onClick={() => Au.playSample('orig', startMs)}>
            {t('Play Original')}
          </button>
          <button className="btn small" disabled={!baseOk || busy || !anyOn} onClick={() => Au.playSample('clean', startMs)}>
            {t('Play Cleaned')}
          </button>
        </div>
        {!baseOk && <p className="note">Extract the audio first.</p>}
        {sample && (
          <div className="player">
            <span className={`tag ${sample.variant === 'clean' ? 'green' : ''}`}>{t(sample.variant === 'clean' ? 'Cleaned' : 'Original')}</span>
            {sample.url ? <audio ref={audioRef} src={sample.url} controls /> : <span className="muted">{t('Ready')}</span>}
          </div>
        )}
      </div>
    </div>
  );
}
