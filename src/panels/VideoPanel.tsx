import { t } from '../lib/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { get, set, updateLayout, useStore } from '../state/store';
import { baseName, mediaTitle } from '../lib/paths';
import { formatShortTime } from '../lib/srt';
import * as P from '../state/player';
import * as E from '../state/edit';
import { EFFECTS, type Cue, type EffectId, type Project } from '../lib/project';
import { italicKinds, kindInUse, LINE_KINDS, lineKind, type LineKind } from '../lib/lineKinds';
import { buildAss } from '../lib/ass';
import { createAssPreview, type AssPreview } from '../lib/assPreview';
import * as native from '../lib/native';
import { readability, rulesFor } from '../lib/readability';
import { JobProgress } from '../components/JobProgress';
import { askAlternatives } from '../state/alternatives';
import * as Sy from '../state/sync';
import { VideoMenu, ViewDelayBar } from './ViewDelay';
import * as LK from '../state/lineKinds';
import { retime } from '../lib/syncMath';

export function VideoPanel({ height, compact = false }: { height: number; compact?: boolean }) {
  const media = useStore((s) => s.project.media);
  const playable = useStore((s) => P.playablePath(s.project));
  const preview = useStore((s) => s.project.preview);
  const busy = useStore((s) => !!s.job);
  const making = useStore((s) => s.job?.kind === 'preview');
  const nowCueOpen = useStore((s) => s.settings.layout.nowCueOpen);
  const clockOpen = useStore((s) => s.settings.layout.clockOpen);
  const [url, setUrl] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setError(null);
    if (!playable) {
      setUrl('');
      return;
    }
    void native
      .allowMediaFile(playable)
      .catch(() => {})
      .then(() => native.mediaUrl(playable))
      .then((u) => alive && setUrl(u));
    return () => {
      alive = false;
    };
  }, [playable, preview]);

  const title = media.path ? (media.kind === 'dvd' ? mediaTitle(media.path, 'dvd') : baseName(media.path, true)) : t('Video Preview');

  const videoWidth = compact ? 300 : Math.max(300, Math.round((height - 56) * (16 / 9)));
  return (
    <section className="video-row" style={{ height }}>
      <div className="video" style={{ width: videoWidth }}>
        <div className="video-head">
          <span className="title">{title}</span>
          <button className="icon-btn" title="Hide video panel (Ctrl+Shift+M)" onClick={() => updateLayout({ videoOpen: false })}>
            ✕
          </button>
        </div>
        {compact ? (
          <div className="screen compact">
            {!media.path ? (
              <span>Open a video to play it here.</span>
            ) : (
              <>
                <span>{error ?? 'A preview video is needed to edit while watching (takes about 1/10 of the running time).'}</span>
                <button className="btn primary small" disabled={busy} onClick={() => void P.makePreview()}>
                  {t('Make Preview')}
                </button>
              </>
            )}
          </div>
        ) : playable && !error ? (
          <Player url={url} onError={() => setError("Couldn't play this video.")} />
        ) : (
          <div className="screen">
            <div>
              <div className="big">{t('Preview').toUpperCase()}</div>
              {!media.path ? (
                'Open a video to play it here.'
              ) : making ? (
                <div style={{ minWidth: 260 }}>
                  <JobProgress />
                </div>
              ) : (
                <>
                  <p>{error ?? 'A preview video is needed to edit while watching.'}</p>
                  <p className="muted">Converts the {media.kind === 'dvd' ? 'DVD main title' : 'video'} to a small copy once. Takes about 1/10 of the running time.</p>
                  <button className="btn primary" disabled={busy} onClick={() => void P.makePreview()}>
                    {t('Make Preview')}
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>
      {nowCueOpen ? <NowCue /> : <div className="video-spacer" />}
      {clockOpen && <TimeReadout />}
    </section>
  );
}

function NowCue() {
  const busy = useStore((s) => !!s.job);
  const cues = useStore((s) => s.project.cues);
  const selected = useStore((s) => s.selectedCue);
  const subtitleRules = useStore((s) => s.project.subtitleRules);
  const targetLanguage = useStore((s) => s.project.targetLanguage);
  const translationStyle = useStore((s) => s.project.translationStyle);
  const characters = useStore((s) => s.project.characters);
  const lineTypes = useStore((s) => s.project.lineTypes);
  const c = cues[selected];
  const hide = (
    <button className="icon-btn hide-btn" title={`${t('Hide')}: ${t('Line Preview')} (${t('View')} → ${t('Line Preview')})`} onClick={() => updateLayout({ nowCueOpen: false })}>
      ✕
    </button>
  );
  if (!c)
    return (
      <div className="now-cue empty">
        {cues.length ? 'Select a line to see it here.' : ''}
        {hide}
      </div>
    );
  const rules = rulesFor({ subtitleRules, targetLanguage, translationStyle });
  const text = c.tr.trim() ? c.tr : '';
  const autoKind = lineKind({ ...c, kind: undefined }, characters, lineTypes);
  const italic = italicKinds(lineTypes).has(lineKind(c, characters, lineTypes));
  const r = text ? readability(text, c.end - c.start, rules, targetLanguage) : null;
  return (
    <div className="now-cue">
      {hide}
      <div className="meta">
        {String(selected + 1).padStart(3, '0')} · {formatShortTime(c.start)} → {formatShortTime(c.end)}
        {r && <span className={r.fast ? 'fast' : ''}> · {Math.round(r.cps)} CPS</span>}
        {c.text.trim() && (
          <button className="link-btn" disabled={busy} onClick={() => void askAlternatives()} title="Ask the AI for other translations of this line (Ctrl+Shift+A)">
            {t('Other Translations…')}
          </button>
        )}
        <select
          className="kind-select"
          aria-label={t('Line Type')}
          title="Line type: changes how the line is translated (and italics for thoughts and monologues)"
          value={c.kind ?? ''}
          onChange={(e) => LK.setLineKind((e.target.value || undefined) as LineKind | undefined)}
        >
          <option value="">{`${t('Automatic')} (${t(LINE_KINDS.find((k) => k.value === autoKind)!.label)})`}</option>
          {LINE_KINDS.filter((k) => kindInUse(k.value, lineTypes) || c.kind === k.value).map((k) => (
            <option key={k.value} value={k.value}>
              {t(k.label)}
            </option>
          ))}
        </select>
        {c.note && (
          <span className="note" title={`Line note (Ctrl+Shift+N to edit)\n${c.note}`}>
            ✎ {c.note}
          </span>
        )}
      </div>
      {text ? (
        <div dir="auto" className={`tr ${italic ? 'italic' : ''}`}>
          <span>{text}</span>
        </div>
      ) : (
        <div className="tr none">Not translated yet</div>
      )}
      <div dir="auto" className="src">{c.text}</div>
    </div>
  );
}

function TimeReadout() {
  const ms = useStore((s) => s.playerMs);
  const total = useStore((s) => s.project.audioResult?.durationMs ?? 0);
  const tc = formatShortTime(ms);
  const dot = tc.lastIndexOf('.');
  return (
    <div className="time-readout" aria-label={`${t('Position')} ${tc}`}>
      <button className="icon-btn hide-btn" title={`${t('Hide')}: ${t('Time Display')} (${t('View')} → ${t('Time Display')})`} onClick={() => updateLayout({ clockOpen: false })}>
        ✕
      </button>
      <span className="big">
        {tc.slice(0, dot)}
        <span className="frac">{tc.slice(dot)}</span>
      </span>
      {total > 0 && <span className="total">/ {formatShortTime(total)}</span>}
    </div>
  );
}

function Player({ url, onError }: { url: string; onError: () => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const cues = useStore((s) => s.project.cues);
  const overlay = useStore((s) => s.overlay);
  const follow = useStore((s) => s.follow);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const characters = useStore((s) => s.project.characters);
  const lineTypes = useStore((s) => s.project.lineTypes);
  const selected = useStore((s) => s.selectedCue);
  const viewDelay = useStore((s) => s.viewDelay);
  const delayOpen = useStore((s) => s.viewDelayOpen);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const assRef = useRef<AssPreview | null>(null);
  const [assOk, setAssOk] = useState<boolean | null>(null);

  useEffect(() => {
    P.attachVideo(ref.current);
    return () => P.attachVideo(null);
  }, []);

  useEffect(() => {
    let alive = true;
    if (!ref.current || !url) return;
    const s = get();
    void createAssPreview(ref.current, previewAss(s.project.characters, s.project.cues, s.overlay, s.viewDelay)).then((pv) => {
      if (!alive) return pv?.destroy();
      const now = get();
      pv?.setContent(previewAss(now.project.characters, now.project.cues, now.overlay, now.viewDelay));
      assRef.current = pv;
      setAssOk(!!pv);
    });
    return () => {
      alive = false;
      assRef.current?.destroy();
      assRef.current = null;
    };
  }, [url]);
  useEffect(() => {
    const t = setTimeout(() => assRef.current?.setContent(previewAss(characters, cues, overlay, viewDelay)), 250);
    return () => clearTimeout(t);
  }, [characters, cues, overlay, viewDelay, lineTypes]);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      if (ref.current) P.onPlayerTime(Math.round(ref.current.currentTime * 1000));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const sel = cues[selected];

  return (
    <div
      className="player-wrap"
      tabIndex={0}
      aria-label={t('Video Preview')}
      onKeyDown={(e) => {
        if (e.ctrlKey || e.altKey || e.metaKey) return;
        if (e.key === '<' || e.key === ',') {
          e.preventDefault();
          Sy.changeViewDelay(-1);
        } else if (e.key === '>' || e.key === '.') {
          e.preventDefault();
          Sy.changeViewDelay(1);
        }
      }}
    >
      <div
        className="player-screen"
        onClick={P.togglePlay}
        onContextMenu={(e) => {
          e.preventDefault();
          const r = e.currentTarget.getBoundingClientRect();
          const x = e.clientX || r.left + r.width / 2;
          const y = e.clientY || r.top + r.height / 2;
          setMenu({ x: Math.max(4, Math.min(x, window.innerWidth - 230)), y: Math.max(4, Math.min(y, window.innerHeight - 150)) });
        }}
      >
        <video
          ref={ref}
          src={url || undefined}
          preload="auto"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onLoadedMetadata={(e) => setDuration(e.currentTarget.duration * 1000)}
          onSeeked={(e) => P.onPlayerTime(Math.round(e.currentTarget.currentTime * 1000))}
          onError={() => url && onError()}
        />
        {!assOk && overlay !== 'off' && <OverlayText overlay={overlay} />}
        {viewDelay !== 0 && !delayOpen && (
          <span className="view-delay-chip" title="Subtitles on the video are shifted for viewing only. Right-click → Subtitle Sync (View Only).">
            {`${t('View Only')} ${Sy.signedSeconds(viewDelay)}`}
          </span>
        )}
      </div>
      {menu && <VideoMenu at={menu} onClose={closeMenu} />}
      <div className="player-bar">
        <button className="icon-btn" title="Play/Pause (Ctrl+Space)" onClick={P.togglePlay}>
          {playing ? '❚❚' : '▶'}
        </button>
        <Seekbar duration={duration} />
        <select value={overlay} aria-label={t('Overlay')} onChange={(e) => set({ overlay: e.target.value as 'src' | 'tr' | 'off' })}>
          <option value="src">{t('Source')}</option>
          <option value="tr">{t('Translation')}</option>
          <option value="off">{t('Subtitles Off')}</option>
        </select>
        <select
          value={sel?.effect ?? ''}
          disabled={!sel}
          aria-label={t('Effect')}
          title={assOk === false ? "Effects can't be previewed here. They apply in .ass exports." : 'Effect for the selected line'}
          onChange={(e) => sel && E.setEffect(selected, (e.target.value || undefined) as EffectId | undefined)}
        >
          <option value="">{`${t('Effect')}: ${t('Character Default')}`}</option>
          {EFFECTS.map((f) => (
            <option key={f.value} value={f.value}>
              {`${t('Effect')}: ${t(f.label)}`}
            </option>
          ))}
        </select>
        <label className="check small" title="Scroll the table to follow playback">
          <input type="checkbox" checked={follow} onChange={(e) => set({ follow: e.target.checked })} />
          {t('Follow')}
        </label>
      </div>
      {delayOpen && <ViewDelayBar delay={viewDelay} />}
    </div>
  );
}

function previewAss(characters: Project['characters'], cues: Cue[], overlay: 'src' | 'tr' | 'off', viewDelay = 0): string {
  const lineTypes = get().project.lineTypes;
  if (overlay === 'off') return buildAss({ characters, cues: [] }, { text: 'src' });
  return buildAss({ characters, lineTypes, cues: viewDelay ? retime(cues, 0, 1, viewDelay) : cues }, { text: overlay });
}

function OverlayText({ overlay }: { overlay: 'src' | 'tr' }) {
  const text = useStore((s) => {
    const cues = s.project.cues;
    const i = P.cueAt(cues, s.playerMs - s.viewDelay);
    return i < 0 ? '' : overlay === 'tr' ? cues[i].tr || cues[i].text : cues[i].text;
  });
  return text ? <div className="overlay-sub">{text}</div> : null;
}

function Seekbar({ duration }: { duration: number }) {
  const ms = useStore((s) => s.playerMs);
  return (
    <>
      <span className="mono time">{formatShortTime(ms)}</span>
      <input
        type="range"
        min={0}
        max={Math.max(1, Math.round(duration))}
        step={100}
        value={Math.min(ms, duration || ms)}
        aria-label={t('Position')}
        onChange={(e) => P.seekTo(Number(e.target.value))}
      />
      <span className="mono time muted">{formatShortTime(duration)}</span>
    </>
  );
}
