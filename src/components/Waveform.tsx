import { t } from '../lib/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { get, useStore } from '../state/store';
import * as P from '../state/player';
import * as E from '../state/edit';
import { loadWave } from '../state/wave';
import { shotsInput } from '../state/shots';
import { extractAudio } from '../state/audio';
import { nudgeCues } from '../lib/syncMath';

const EDGE_PX = 6;

type Drag =
  | { kind: 'start' | 'end'; index: number; start: number; end: number }
  | { kind: 'pan'; x0: number; view0: number }
  | { kind: 'move'; index: number; x0: number; after: boolean; moved: boolean; d: number }
  | null;
const MOVE_PX = 3;

export function Waveform({ height: HEIGHT }: { height: number }) {
  const wave = useStore((s) => s.wave);
  const cues = useStore((s) => s.project.cues);
  const selected = useStore((s) => s.selectedCue);
  const audio = useStore((s) => s.project.audioResult);
  const shotState = useStore((s) => s.shots);
  const preview = useStore((s) => s.project.preview);
  const media = useStore((s) => s.project.media);
  const mediaPath = media.path;
  const busy = useStore((s) => !!s.job || !!s.flow);
  const audioSettings = useStore((s) => s.project.audio);
  const shots = useMemo(() => {
    const input = shotsInput();
    return shotState && input && shotState.input === input ? shotState.list : NO_SHOTS;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shotState, preview, media, audioSettings]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const [span, setSpan] = useState(20_000);
  const [view, setView] = useState(0);
  const [drag, setDrag] = useState<Drag>(null);
  const [hoverEdge, setHoverEdge] = useState(false);
  const [hoverBody, setHoverBody] = useState(false);
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme ?? '');
  useEffect(() => {
    const mo = new MutationObserver(() => setTheme(document.documentElement.dataset.theme ?? ''));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => mo.disconnect();
  }, []);

  useEffect(() => {
    void loadWave();
  }, [audio?.wavPath]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const follow = useRef<(playerMs: number) => void>(() => {});
  follow.current = (playerMs: number) => {
    if (drag) return;
    const c = cues[selected];
    const focus = c ? c.start : playerMs;
    if (focus < view || focus > view + span * 0.9) setView(Math.max(0, focus - span * 0.2));
  };
  useEffect(() => {
    follow.current(get().playerMs);
  }, [selected, span]);
  useEffect(
    () =>
      useStore.subscribe((s, prev) => {
        if (s.playerMs !== prev.playerMs) follow.current(s.playerMs);
      }),
    [],
  );

  const x = (ms: number) => ((ms - view) / span) * width;
  const ms = (px: number) => view + (px / width) * span;

  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(width * dpr);
    const h = Math.round(HEIGHT * dpr);
    if (cv.width !== w) cv.width = w;
    if (cv.height !== h) cv.height = h;
    const g = cv.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(cv);
    const ink = css.getPropertyValue('--ink').trim() || '#222';
    const hair = css.getPropertyValue('--hair').trim() || '#ccc';
    const muted = css.getPropertyValue('--muted').trim() || '#999';
    const red = css.getPropertyValue('--red').trim() || '#d33';
    g.clearRect(0, 0, width, HEIGHT);
    const mid = HEIGHT / 2 + 6;

    g.fillStyle = ink;
    g.font = '10px system-ui, sans-serif';
    g.globalAlpha = 0.5;
    const tick = span > 60_000 ? 10_000 : span > 20_000 ? 5_000 : 1_000;
    for (let t = Math.ceil(view / tick) * tick; t < view + span; t += tick) {
      const px = x(t);
      g.fillRect(px, 0, 1, 4);
      if (t % (tick * 5) === 0 || tick >= 5_000) {
        const s = Math.round(t / 1000);
        g.fillText(`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`, px + 2, 10);
      }
    }
    g.globalAlpha = 1;

    for (let i = 0; i < cues.length; i++) {
      const c = cues[i];
      const live = drag && (drag.kind === 'start' || drag.kind === 'end') && drag.index === i ? drag : null;
      const shift = drag && drag.kind === 'move' && drag.moved && (drag.after ? i >= drag.index : i === drag.index) ? drag.d : 0;
      const s = (live ? live.start : c.start) + shift;
      const e = (live ? live.end : c.end) + shift;
      if (e < view || s > view + span) continue;
      const a = x(s);
      const b = x(e);
      g.fillStyle = i === selected ? red : hair;
      g.globalAlpha = i === selected ? 0.2 : 0.45;
      g.fillRect(a, 14, b - a, HEIGHT - 14);
      g.globalAlpha = i === selected ? 1 : 0.5;
      g.fillStyle = ink;
      g.fillRect(a, 14, 1, HEIGHT - 14);
      g.fillRect(b - 1, 14, 1, HEIGHT - 14);
      g.globalAlpha = 1;
      g.globalAlpha = 0.7;
      g.fillText(String(i + 1), a + 3, 24);
      g.globalAlpha = 1;
    }

    if (wave) {
      const per = wave.perSec / 1000;
      const sel = cues[selected];
      const selA = sel ? x(sel.start) : -1;
      const selB = sel ? x(sel.end) : -1;
      const amp = (HEIGHT - 20) / 2;
      for (let px = 0; px < width; px++) {
        const i0 = Math.floor(ms(px) * per);
        const i1 = Math.max(i0 + 1, Math.floor(ms(px + 1) * per));
        let peak = 0;
        for (let i = Math.max(0, i0); i < Math.min(wave.peaks.length, i1); i++) if (wave.peaks[i] > peak) peak = wave.peaks[i];
        const h = (peak / 255) * amp;
        g.fillStyle = px >= selA && px <= selB ? ink : muted;
        if (h > 0.3) g.fillRect(px, mid - h, 1, h * 2);
      }
    }

    g.strokeStyle = red;
    g.globalAlpha = 0.6;
    g.setLineDash([3, 3]);
    for (const t of shots) {
      if (t < view || t > view + span) continue;
      g.beginPath();
      g.moveTo(x(t) + 0.5, 14);
      g.lineTo(x(t) + 0.5, HEIGHT);
      g.stroke();
    }
    g.setLineDash([]);
    g.globalAlpha = 1;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wave, cues, selected, view, span, width, drag, shots, theme, HEIGHT]);

  const edgeAt = (px: number): { index: number; kind: 'start' | 'end' } | null => {
    let best: { index: number; kind: 'start' | 'end'; d: number } | null = null;
    cues.forEach((c, i) => {
      for (const kind of ['start', 'end'] as const) {
        const d = Math.abs(x(c[kind]) - px);
        if (d <= EDGE_PX && (!best || d < best.d)) best = { index: i, kind, d };
      }
    });
    return best ? { index: (best as { index: number }).index, kind: (best as { kind: 'start' | 'end' }).kind } : null;
  };

  const pos = (e: React.MouseEvent) => e.clientX - (canvas.current?.getBoundingClientRect().left ?? 0);

  const onDown = (e: React.MouseEvent) => {
    const px = pos(e);
    const edge = edgeAt(px);
    if (edge) {
      const c = cues[edge.index];
      setDrag({ kind: edge.kind, index: edge.index, start: c.start, end: c.end });
      return;
    }
    const t = ms(px);
    const i = cues.findIndex((c) => c.start <= t && t < c.end);
    if (e.button === 1 || (e.shiftKey && i < 0)) {
      setDrag({ kind: 'pan', x0: px, view0: view });
      return;
    }
    if (i >= 0 && i !== selected) P.selectCue(i);
    P.seekTo(t);
    if (i >= 0 && e.button === 0) setDrag({ kind: 'move', index: i, x0: px, after: e.shiftKey, moved: false, d: 0 });
  };

  const onMove = (e: React.MouseEvent) => {
    const px = pos(e);
    if (!drag) {
      const edge = !!edgeAt(px);
      setHoverEdge(edge);
      const t = ms(px);
      setHoverBody(!edge && cues.some((c) => c.start <= t && t < c.end));
      return;
    }
    if (drag.kind === 'pan') {
      setView(Math.max(0, drag.view0 - ((px - drag.x0) / width) * span));
      return;
    }
    if (drag.kind === 'move') {
      if (!drag.moved && Math.abs(px - drag.x0) < MOVE_PX) return;
      const want = Math.round((((px - drag.x0) / width) * span) / 10) * 10;
      const r = nudgeCues(cues, drag.index, want, drag.after ? 'after' : 'line');
      setDrag({ ...drag, moved: true, d: r.applied });
      return;
    }
    const t = Math.max(0, Math.round(ms(px)));
    const prev = cues[drag.index - 1];
    const next = cues[drag.index + 1];
    if (drag.kind === 'start') setDrag({ ...drag, start: Math.min(Math.max(t, prev ? prev.end : 0), drag.end - 200) });
    else setDrag({ ...drag, end: Math.max(Math.min(t, next ? next.start : Infinity), drag.start + 200) });
  };

  const onUp = () => {
    if (drag && drag.kind === 'move') {
      if (drag.moved && drag.d) {
        const { index, d, after } = drag;
        E.editCues(after ? 'Move lines from here' : 'Move line', (c) => nudgeCues(c, index, d, after ? 'after' : 'line').cues);
      }
      setDrag(null);
      return;
    }
    if (drag && drag.kind !== 'pan') {
      const c = cues[drag.index];
      if (c && (c.start !== drag.start || c.end !== drag.end)) E.setTimes(drag.index, drag.start, drag.end);
    }
    setDrag(null);
  };

  const onWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      const t = ms(pos(e));
      const next = Math.min(300_000, Math.max(3_000, span * (e.deltaY > 0 ? 1.25 : 0.8)));
      setView(Math.max(0, t - ((t - view) / span) * next));
      setSpan(next);
    } else {
      setView(Math.max(0, view + ((e.deltaY + e.deltaX) / width) * span * 0.5));
    }
  };

  return (
    <div className={`waveform ${audio ? '' : 'empty'}`} ref={box} style={audio ? { height: HEIGHT } : undefined} title={
        audio
          ? 'Click to seek · Drag a line to move it (Shift: this line and all after) · Drag line edges to retime · Wheel: scroll · Ctrl+Wheel: zoom · Middle-drag: pan'
          : undefined
      }>
      {!audio ? (
        <div className={mediaPath ? 'waveform-empty' : ''}>
          {mediaPath ? (
            <>
              <span>Extract the audio to see the waveform.</span>
              <button className="btn small" disabled={busy} onClick={() => void extractAudio()}>
                {t('Extract Audio')}
              </button>
            </>
          ) : null}
        </div>
      ) : (
        <canvas
          ref={canvas}
          style={{
            width,
            height: HEIGHT,
            cursor:
              drag?.kind === 'move' && drag.moved ? 'grabbing' : drag && drag.kind !== 'pan' && drag.kind !== 'move' ? 'ew-resize' : hoverEdge ? 'ew-resize' : hoverBody ? 'grab' : 'pointer',
          }}
          onMouseDown={onDown}
          onMouseMove={onMove}
          onMouseUp={onUp}
          onMouseLeave={onUp}
          onWheel={onWheel}
          aria-label={t('Waveform')}
        />
      )}
      {audio && <Playhead view={view} span={span} width={width} />}
    </div>
  );
}

const NO_SHOTS: number[] = [];

function Playhead({ view, span, width }: { view: number; span: number; width: number }) {
  const ms = useStore((s) => s.playerMs);
  const left = ((ms - view) / span) * width;
  if (left < -2 || left > width + 2) return null;
  return <div className="wave-playhead" style={{ transform: `translateX(${left - 0.75}px)` }} />;
}
