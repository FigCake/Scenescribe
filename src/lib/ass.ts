import type { Character, Cue, EffectId, Project } from './project';
import { italicKinds, lineKind, type LineTypeSettings } from './lineKinds';
import { safeMs } from './srt';

export const PLAY_W = 1920;
export const PLAY_H = 1080;
const FONT = 'Pretendard';
const SIZE = 64;
const MARGIN_V = 60;

export interface AssOptions {
  text: 'src' | 'tr';
  font?: string;
}

export function assColor(hex: string, alpha = 0): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex) ?? ['', 'FF', 'FF', 'FF'];
  const h = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');
  return `&H${h(alpha)}${m[3].toUpperCase()}${m[2].toUpperCase()}${m[1].toUpperCase()}`;
}

export function assTime(ms: number): string {
  const cs = Math.round(safeMs(ms) / 10);
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const r = cs % 100;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${h}:${p(m)}:${p(s)}.${p(r)}`;
}

export function assEscape(text: string): string {
  return text.replace(/\\/g, '\\\u200B').replace(/\{/g, '｛').replace(/\}/g, '｝').replace(/\r?\n/g, '\\N');
}

function styleName(c: Character | undefined, index: number): string {
  return c ? `C${index + 1}` : 'Default';
}

function styleLine(name: string, color: string, bold: boolean, italic: boolean, top: boolean, font: string): string {
  return `Style: ${name},${font},${SIZE},${assColor(color)},${assColor(color)},&H00000000,&H80000000,${bold ? -1 : 0},${italic ? -1 : 0},0,0,100,100,0,0,1,3,1,${top ? 8 : 2},80,80,${MARGIN_V},1`;
}

export function applyEffect(effect: EffectId, text: string, durMs: number, top: boolean, color: string): string {
  const esc = assEscape(text);
  const x = PLAY_W / 2;
  const y = top ? MARGIN_V : PLAY_H - MARGIN_V;
  switch (effect) {
    case 'fade':
      return `{\\fad(250,250)}${esc}`;
    case 'float':
      return `{\\an${top ? 8 : 2}\\move(${x},${y + (top ? -40 : 40)},${x},${y},0,400)\\fad(200,200)}${esc}`;
    case 'glow':
      return `{\\blur8\\bord5\\3c${assColor(color)}\\t(0,600,\\blur2\\bord3\\3c&H000000&)\\fad(150,200)}${esc}`;
    case 'shake': {
      let t = '';
      for (let k = 0; k < 8; k++) t += `\\t(${k * 70},${k * 70 + 70},\\frz${k % 2 ? -3 : 3})`;
      return `{\\org(${x},${y})${t}\\t(560,600,\\frz0)}${esc}`;
    }
    case 'typewriter': {
      const chars = [...text];
      const span = Math.min(durMs * 0.7, chars.length * 70);
      const step = chars.length ? span / chars.length : 0;
      return chars
        .map((ch, i) => (ch === '\n' ? '\\N' : `{\\alpha&HFF&\\t(${Math.round(i * step)},${Math.round(i * step) + 1},\\alpha&H00&)}${assEscape(ch)}`))
        .join('');
    }
    case 'scatter': {
      const chars = [...text];
      const t0 = Math.max(0, durMs - 400);
      return chars
        .map((ch, i) => {
          if (ch === '\n') return '\\N';
          const a = ((i * 137) % 360) * (Math.PI / 180);
          const dx = Math.round(Math.cos(a) * 60);
          const dy = Math.round(Math.sin(a) * 40);
          return `{\\t(${t0},${durMs},\\fscx150\\fscy150\\alpha&HFF&\\frz${dx > 0 ? 20 : -20}\\fsp${Math.abs(dy) / 4})}${assEscape(ch)}`;
        })
        .join('');
    }
    default:
      return esc;
  }
}

export function cueEffect(c: Cue, ch: Character | undefined): EffectId {
  return c.effect ?? ch?.effect ?? 'none';
}

export function buildAss(p: Pick<Project, 'characters' | 'cues'> & { lineTypes?: LineTypeSettings }, opts: AssOptions): string {
  const italicSet = italicKinds(p.lineTypes);
  const font = opts.font ?? FONT;
  const chars = new Map(p.characters.map((c, i) => [c.id, { c, i }]));
  const styles = [styleLine('Default', '#FFFFFF', false, false, false, font), ...p.characters.map((c, i) => styleLine(styleName(c, i), c.color, c.bold, c.italic, c.position === 'top', font))];
  const events = p.cues
    .map((c) => {
      const body = opts.text === 'tr' ? c.tr.trim() || c.text : c.text;
      if (!body.trim()) return null;
      const info = c.speaker ? chars.get(c.speaker) : undefined;
      const style = styleName(info?.c, info?.i ?? 0);
      const effect = cueEffect(c, info?.c);
      const plain = applyEffect(effect, body.trim(), c.end - c.start, info?.c.position === 'top', info?.c.color ?? '#FFFFFF');
      const italic = !info?.c.italic && italicSet.has(lineKind(c, p.characters, p.lineTypes));
      const text = italic ? `{\\i1}${plain}` : plain;
      return `Dialogue: 0,${assTime(c.start)},${assTime(c.end)},${style},${info ? (info.c.name || '').replace(/[,\r\n]/g, ' ') : ''},0,0,0,,${text}`;
    })
    .filter(Boolean);
  return [
    '[Script Info]',
    '; Made with Scenescribe',
    'ScriptType: v4.00+',
    `PlayResX: ${PLAY_W}`,
    `PlayResY: ${PLAY_H}`,
    'ScaledBorderAndShadow: yes',
    'WrapStyle: 0',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ...styles,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events,
    '',
  ].join('\n');
}
