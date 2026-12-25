import { t } from '../lib/i18n';
import { useState } from 'react';
import * as A from '../state/actions';
import * as Au from '../state/audio';
import { useStore } from '../state/store';
import { baseName, mediaTitle } from '../lib/paths';
import { channelLabel, formatBytes, formatDuration, languageName, uiLocale } from '../lib/format';
import { Help } from '../components/common';
import { JobProgress } from '../components/JobProgress';
import type { SubtitleTrack } from '../lib/native';

const KIND_LABEL = { video: 'Video', audio: 'Audio', dvd: 'DVD' } as const;

export function InputSection() {
  const media = useStore((s) => s.project.media);
  const cueCount = useStore((s) => s.project.cues.length);
  const info = useStore((s) => s.mediaInfo);
  const probing = useStore((s) => s.probing);
  const error = useStore((s) => s.mediaError);
  const audio = useStore((s) => s.project.audio);
  const duration = Au.durationOf(info, audio);

  return (
    <div className="section">
      <div className="section-head">
        <span className="label">{t('Input')}</span>
        <Help title="Input">{`Open a video (mkv, mp4, avi, …), an audio file, or a DVD VIDEO_TS folder. You can also drop files onto the window.
For DVDs, the longest title is used as the main feature.
If you already have source subtitles (.srt, .ass, .vtt, or a text subtitle track inside the video), import them to skip transcription.`}</Help>
      </div>
      {media.path ? (
        <div className="media-card">
          <div className="top">
            <span className="tag">{t(KIND_LABEL[media.kind ?? 'video'])}</span>
            <span className="fname" title={media.path}>
              {media.kind === 'dvd' ? mediaTitle(media.path, 'dvd') : baseName(media.path, true)}
            </span>
          </div>
          <div className="fpath" title={media.path}>
            {media.path}
          </div>
          <div className="media-meta">
            {probing ? (
              <span className="muted">Reading file info…</span>
            ) : error ? (
              <span className="error-text">{error}</span>
            ) : info ? (
              <>
                <span>{formatDuration(duration)}</span>
                {info.video && <span className="muted">{info.video}</span>}
                <span className="muted">{Au.trackOptions(info, audio).length} audio tracks</span>
              </>
            ) : null}
          </div>
          <div className="row" style={{ marginTop: 4 }}>
            <button className="btn small" onClick={A.openMediaDialog}>
              {t('Other File')}
            </button>
            <button className="btn small" onClick={A.importSubtitlesDialog}>
              {t('Import Source Subtitles')}
            </button>
          </div>
        </div>
      ) : (
        <div className="row">
          <button className="btn primary" onClick={A.openMediaDialog}>
            {t('Open Video or Audio')}
          </button>
          <button className="btn" onClick={A.importSubtitlesDialog}>
            {t('Import Source Subtitles')}
          </button>
        </div>
      )}
      {info && info.subtitles.length > 0 && <EmbeddedSubtitles tracks={info.subtitles} />}
      {cueCount > 0 && <p className="note">{cueCount.toLocaleString(uiLocale())} lines loaded.</p>}
    </div>
  );
}

function EmbeddedSubtitles({ tracks }: { tracks: SubtitleTrack[] }) {
  const job = useStore((s) => s.job);
  const usable = tracks.filter((x) => x.text);
  const [pick, setPick] = useState<number>(() => (usable.find((x) => x.isDefault) ?? usable[0])?.index ?? -1);
  const name = (x: SubtitleTrack) =>
    [`#${x.index + 1}`, x.language ? (languageName(x.language) ?? x.language) : null, x.title, x.text ? null : `${x.codec}, image`].filter(Boolean).join(' · ');
  const running = job?.label === 'Subtitle Extraction';
  return (
    <div className="embedded-subs">
      <label className="field">
        <span>{t('Embedded Subtitles')}</span>
        <select value={pick} disabled={!!job || !usable.length} onChange={(e) => setPick(Number(e.target.value))}>
          {tracks.map((x) => (
            <option key={x.index} value={x.index} disabled={!x.text}>
              {name(x)}
            </option>
          ))}
        </select>
      </label>
      {running ? (
        <JobProgress />
      ) : (
        <div className="row">
          <button className="btn small" disabled={!!job || pick < 0} onClick={() => void A.importEmbeddedSubtitles(pick)} title="Use this track as the source subtitles instead of transcribing">
            {t('Use as Source')}
          </button>
        </div>
      )}
      {!usable.length && <p className="note">These tracks are images (PGS/VobSub) and can't be read as text. Transcribe instead.</p>}
    </div>
  );
}

export function TrackSection() {
  const info = useStore((s) => s.mediaInfo);
  const audio = useStore((s) => s.project.audio);
  const busy = useStore((s) => !!s.job);
  if (!info) return null;
  const dvd = info.dvd;
  const options = Au.trackOptions(info, audio);
  const current = Au.resolvedTrack(info, audio);
  const titleNo = audio.dvdTitle ?? dvd?.mainTitle ?? null;

  return (
    <div className="section">
      <div className="section-head">
        <span className="label">{t('Audio')}</span>
        <Help title="Audio Track">{`Choose the track with the original dialogue. A dubbed track transcribes the dub.
For 5.1 or more channels, try Dialogue Channel Only: it uses the center channel, which reduces music and effects.`}</Help>
      </div>
      {dvd && (
        <label className="field">
          <span>{t('Title')}</span>
          <select value={titleNo ?? ''} disabled={busy} onChange={(e) => Au.setAudio({ dvdTitle: Number(e.target.value) })}>
            {[...dvd.titles]
              .sort((a, b) => b.durationMs - a.durationMs || b.sizeBytes - a.sizeBytes)
              .map((ti) => (
                <option key={ti.number} value={ti.number}>
                  {`#${ti.number} · ${ti.durationMs ? formatDuration(ti.durationMs) : '?'} · ${formatBytes(ti.sizeBytes)}${ti.chapters ? ` · ${ti.chapters} ch.` : ''}${ti.number === dvd.mainTitle ? ` · ${t('Main Title')}` : ''}`}
                </option>
              ))}
          </select>
        </label>
      )}
      {dvd?.estimated && <p className="note">Couldn't read the DVD IFO files. The main title was chosen by file size.</p>}
      {options.length > 0 ? (
        <label className="field">
          <span>{t('Track')}</span>
          <select value={current?.value ?? ''} disabled={busy} onChange={(e) => Au.setAudio({ track: Number(e.target.value) })}>
            {options.map((o, i) => (
              <option key={o.value} value={o.value}>
                {[
                  `${i + 1}`,
                  languageName(o.language) ?? t('Unknown Language'),
                  o.codec.toUpperCase(),
                  channelLabel(o.channels),
                  o.title,
                  o.isDefault ? t('Default') : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p className="note">Couldn't read audio track info. The first track will be used.</p>
      )}
      {current && current.channels >= 3 && (
        <label className="check">
          <input
            type="checkbox"
            checked={audio.channel === 'center'}
            disabled={busy}
            onChange={(e) => Au.setAudio({ channel: e.target.checked ? 'center' : 'mix' })}
          />
          {t('Dialogue Channel Only')}
        </label>
      )}
    </div>
  );
}
