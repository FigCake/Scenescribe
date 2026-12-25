import { t } from './lib/i18n';
import { useEffect, useState } from 'react';
import { MenuBar } from './components/MenuBar';
import { QueueReviewBar } from './components/QueueReviewBar';
import { Dialog, Splitter, useElementSize } from './components/common';
import { Modals } from './components/Modals';
import { Waveform } from './components/Waveform';
import { SidePanel } from './panels/SidePanel';
import { CueTable } from './panels/CueTable';
import { StatusBar } from './panels/StatusBar';
import { VideoPanel } from './panels/VideoPanel';
import * as P from './state/player';
import * as A from './state/actions';
import { handleKeydown } from './state/commands';
import { formatShortcut } from './state/shortcuts';
import { set, STEPS, updateLayout, useStore } from './state/store';
import * as native from './lib/native';
import { baseName } from './lib/paths';

const COMPACT_VIDEO = 132;
const MAIN_MIN = 360;
const TABLE_MIN = 150;
const WAVE_MIN = 48;
const WAVE_MAX = 400;

export function App() {
  const ready = useStore((s) => s.ready);
  const layout = useStore((s) => s.settings.layout);
  const theme = useStore((s) => s.settings.theme);
  const language = useStore((s) => s.settings.language);
  const dragOver = useStore((s) => s.dragOver);
  const hasAudio = useStore((s) => !!s.project.audioResult);
  const compactVideo = useStore((s) => !P.playablePath(s.project) && s.job?.kind !== 'preview');
  const [wsRef, ws] = useElementSize<HTMLDivElement>();
  const [mainRef, main] = useElementSize<HTMLElement>();

  useTheme(theme);
  useWindowTitle();
  useGlobalHandlers();

  if (!ready) return null;

  const sideMax = Math.max(240, ws.width - MAIN_MIN);
  const sideWidth = Math.min(layout.sideWidth, sideMax);
  const waveFull = layout.waveOpen && hasAudio;
  const waveMax = Math.max(WAVE_MIN, Math.min(WAVE_MAX, main.height - TABLE_MIN - (layout.videoOpen ? 120 : 0)));
  const waveHeight = Math.min(Math.max(layout.waveHeight, WAVE_MIN), waveMax);
  const videoMax = Math.max(120, main.height - TABLE_MIN - (waveFull ? waveHeight + 1 : 0));
  const videoHeight = Math.min(layout.videoHeight, videoMax);

  return (
    <div className="app" key={language ?? 'en'}>
      <MenuBar />
      <QueueReviewBar />
      <div className="workspace" ref={wsRef}>
        {!layout.sideOpen && <StepRail />}
        {layout.sideOpen && (
          <>
            <SidePanel width={sideWidth} />
            <Splitter
              dir="v"
              value={sideWidth}
              min={240}
              max={sideMax}
              onChange={(v) => updateLayout({ sideWidth: v })}
              onDoubleClick={() => updateLayout({ sideOpen: false })}
            />
          </>
        )}
        <main className="main" ref={mainRef}>
          {layout.videoOpen && compactVideo && <VideoPanel height={COMPACT_VIDEO} compact />}
          {layout.videoOpen && !compactVideo && (
            <>
              <VideoPanel height={videoHeight} />
              <Splitter
                dir="h"
                value={videoHeight}
                min={120}
                max={videoMax}
                onChange={(v) => updateLayout({ videoHeight: v })}
                onDoubleClick={() => updateLayout({ videoOpen: false })}
              />
            </>
          )}
          {layout.waveOpen && <Waveform height={waveHeight} />}
          {waveFull && (
            <Splitter
              dir="h"
              value={waveHeight}
              min={WAVE_MIN}
              max={waveMax}
              onChange={(v) => updateLayout({ waveHeight: v })}
              onDoubleClick={() => updateLayout({ waveHeight: 96 })}
            />
          )}
          <CueTable />
        </main>
      </div>
      <StatusBar />
      <Modals />
      <Dialog />
      {dragOver && (
        <div className="drop-overlay">
          <div className="box">
            {t('Drop Here')}
            <span>Video or audio, DVD folder, source .srt, or project (.scenescribe)</span>
          </div>
        </div>
      )}
    </div>
  );
}

function StepRail() {
  const step = useStore((s) => s.settings.layout.step);
  const sideOpen = useStore((s) => s.settings.layout.sideOpen);
  return (
    <nav className="rail" aria-label={t('Steps')}>
      {STEPS.map((s) => (
        <button
          key={s.id}
          className={step === s.id && sideOpen ? 'active' : ''}
          title={`${s.id}. ${t(s.label)} (${formatShortcut(`Mod+${s.id}`)})`}
          onClick={() => {
            if (step === s.id && sideOpen) updateLayout({ sideOpen: false });
            else updateLayout({ step: s.id, sideOpen: true });
          }}
        >
          <span className="n">{s.id}</span>
          <span className="l">{t(s.short)}</span>
        </button>
      ))}
      <div className="rail-spacer" />
    </nav>
  );
}

function useTheme(theme: 'system' | 'light' | 'dark') {
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const fn = () => setSystemDark(mq.matches);
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, []);
  const resolved = theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;
  useEffect(() => {
    document.documentElement.dataset.theme = resolved;
  }, [resolved]);
}

function useWindowTitle() {
  const path = useStore((s) => s.path);
  const dirty = useStore((s) => s.dirty);
  useEffect(() => {
    const name = path ? baseName(path) : 'Untitled';
    void native.setWindowTitle(`${name}${dirty ? ' •' : ''} — Scenescribe`).catch(() => {});
  }, [path, dirty]);
}

function useGlobalHandlers() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (useStore.getState().openMenu) return;
      if (handleKeydown(e)) return;
      const mod = e.ctrlKey || e.metaKey;
      if (import.meta.env.PROD && (e.key === 'F5' || (mod && (e.code === 'KeyR' || e.code === 'KeyP')))) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);

    const onContext = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (import.meta.env.PROD && !t.closest('textarea, input')) e.preventDefault();
    };
    window.addEventListener('contextmenu', onContext);

    const cleanups: (() => void)[] = [];
    void native
      .onFileDrop((ev) => {
        if (ev.type === 'enter') set({ dragOver: true });
        else if (ev.type === 'leave') set({ dragOver: false });
        else if (ev.type === 'drop') {
          set({ dragOver: false });
          void A.handleDrop(ev.paths);
        }
      })
      .then((un) => cleanups.push(un));
    void native.onCloseRequested(A.onCloseRequested).then((un) => cleanups.push(un));

    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('contextmenu', onContext);
      cleanups.forEach((f) => f());
    };
  }, []);
}
