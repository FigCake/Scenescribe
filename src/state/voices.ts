import * as native from '../lib/native';
import { newId, type Cue, type Project, type Voice, type VoiceSettings } from '../lib/project';
import { formatDuration } from '../lib/format';
import { alertError, ask, get, set, setStatus, updateProject } from './store';
import { audioReady, extractAudio, isCancel, newJob } from './audio';
import { ensureModel } from './models';

export const VOICE_MODEL_ID = 'campplus-zh-en-advanced';
const LABELS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export const VOICE_COLORS = ['#009246', '#CE2B37', '#2F6FD0', '#C98A00', '#7A4CC2', '#0E8C8C', '#B5487E', '#6B7A2A', '#8C5A2B', '#4A5C7A'];

export function voiceColor(p: Pick<Project, 'voices'>, id: string | undefined): string | null {
  if (!id) return null;
  const i = p.voices.findIndex((v) => v.id === id);
  return i < 0 ? null : VOICE_COLORS[i % VOICE_COLORS.length];
}

export function voiceName(v: Voice): string {
  return v.name.trim() || `Voice ${v.label}`;
}

export function setVoiceSettings(patch: Partial<VoiceSettings>) {
  updateProject((p) => ({ ...p, voiceSettings: { ...p.voiceSettings, ...patch } }));
}

export function applyVoiceResult(p: Project, r: native.VoiceResult): Project {
  const voices: Voice[] = r.voices.map((_, i) => ({ id: newId(), label: LABELS[i] ?? String(i + 1), name: '' }));
  const named = new Map(p.voices.filter((v) => v.name.trim() || v.characterId).map((v) => [v.id, v]));
  if (named.size) {
    const overlap = voices.map(() => new Map<string, number>());
    p.cues.forEach((c, i) => {
      const nv = r.cues[i]?.voice;
      if (nv !== null && nv !== undefined && c.voice && named.has(c.voice)) {
        overlap[nv].set(c.voice, (overlap[nv].get(c.voice) ?? 0) + 1);
      }
    });
    const pairs: { nv: number; old: string; n: number }[] = [];
    overlap.forEach((m, nv) => m.forEach((n, old) => pairs.push({ nv, old, n })));
    pairs.sort((a, b) => b.n - a.n);
    const usedNew = new Set<number>();
    const usedOld = new Set<string>();
    for (const { nv, old } of pairs) {
      if (usedNew.has(nv) || usedOld.has(old)) continue;
      usedNew.add(nv);
      usedOld.add(old);
      const { name, characterId } = named.get(old)!;
      voices[nv] = { ...voices[nv], name, ...(characterId ? { characterId } : {}) };
    }
  }
  const cues: Cue[] = p.cues.map((c, i) => {
    const cv = r.cues[i];
    const { voice: _v, voiceFlag: _f, ...rest } = c;
    if (!cv || cv.voice === null || !voices[cv.voice]) return rest;
    const flag = cv.mixed.length > 1 ? 'mixed' : cv.conf < 0.4 ? 'unsure' : undefined;
    return { ...rest, voice: voices[cv.voice].id, ...(flag ? { voiceFlag: flag } : {}) };
  });
  return { ...p, voices, cues };
}

export function mergeVoices(p: Project, from: string, into: string): Project {
  if (from === into || !p.voices.some((v) => v.id === into)) return p;
  const src = p.voices.find((v) => v.id === from);
  const inherit = (v: Voice): Voice => (v.id === into && src ? { ...v, name: v.name.trim() ? v.name : src.name, characterId: v.characterId ?? src.characterId } : v);
  return {
    ...p,
    voices: p.voices.filter((v) => v.id !== from).map((v, i) => ({ ...inherit(v), label: LABELS[i] ?? String(i + 1) })),
    cues: p.cues.map((c) => (c.voice === from ? { ...c, voice: into } : c)),
  };
}

export function renameVoice(id: string, name: string) {
  updateProject((p) => ({ ...p, voices: p.voices.map((v) => (v.id === id ? { ...v, name } : v)) }));
}

export function mergeVoice(from: string, into: string) {
  updateProject((p) => mergeVoices(p, from, into));
}

export function clearVoices() {
  updateProject((p) => ({
    ...p,
    voices: [],
    cues: p.cues.map(({ voice: _v, voiceFlag: _f, ...rest }) => rest),
  }));
}

export interface VoiceStat {
  voice: Voice;
  color: string;
  cueCount: number;
  speechMs: number;
  samples: number[];
}

export function voiceStats(p: Project): VoiceStat[] {
  return p.voices.map((voice, vi) => {
    const idx = p.cues.map((c, i) => (c.voice === voice.id ? i : -1)).filter((i) => i >= 0);
    const good = idx.filter((i) => !p.cues[i].voiceFlag).sort((a, b) => p.cues[b].end - p.cues[b].start - (p.cues[a].end - p.cues[a].start));
    return {
      voice,
      color: VOICE_COLORS[vi % VOICE_COLORS.length],
      cueCount: idx.length,
      speechMs: idx.reduce((n, i) => n + Math.max(0, p.cues[i].end - p.cues[i].start), 0),
      samples: (good.length ? good : idx).slice(0, 5),
    };
  });
}

export async function startVoices() {
  if (get().job) return;
  const p0 = get().project;
  if (p0.cues.length === 0) {
    await alertError('No Subtitles', new Error('Voices are detected per subtitle line. Transcribe or import a source .srt first.'));
    return;
  }
  if (p0.voices.some((v) => v.name.trim())) {
    const answer = await ask({
      title: 'Detect Voices Again?',
      message: 'Voice names move to the closest new voices. Per-line voice choices are replaced.',
      buttons: [
        { label: 'Detect Again', value: 'go', kind: 'primary' },
        { label: 'Cancel', value: 'cancel' },
      ],
      cancelValue: 'cancel',
    });
    if (answer !== 'go') return;
  }
  set({ flow: 'voice' });
  try {
    await runVoices();
  } finally {
    set({ flow: null });
  }
}

async function runVoices() {
  if (!audioReady(get().project) && !(await extractAudio())) return;
  if (!(await ensureModel(VOICE_MODEL_ID))) return;
  const p = get().project;
  const job = newJob('voice', 'Voice Detection');
  set({ job });
  setStatus('Detecting voices…');
  const started = Date.now();
  try {
    const r = await native.separateVoices(job.id, {
      wavPath: p.audioResult!.wavPath,
      cues: p.cues.map((c) => ({ start: Math.max(0, Math.round(c.start)), end: Math.max(0, Math.round(c.end)) })),
      numVoices: p.voiceSettings.numVoices,
      threshold: p.voiceSettings.threshold,
    });
    const cur = get().project;
    if (cur.media.path !== p.media.path || cur.cues.length !== p.cues.length || cur.cues.some((c, i) => c.start !== p.cues[i].start || c.end !== p.cues[i].end)) {
      setStatus('Subtitles changed during detection, so the results were discarded. Run again.', 'warn');
      return;
    }
    updateProject((x) => applyVoiceResult(x, r));
    const after = get().project;
    const unsure = after.cues.filter((c) => c.voiceFlag === 'unsure').length;
    const mixed = after.cues.filter((c) => c.voiceFlag === 'mixed').length;
    setStatus(
      [
        `Found ${r.voices.length} voices`,
        unsure ? `${unsure} uncertain` : null,
        mixed ? `${mixed} mixed` : null,
        `took ${formatDuration(Date.now() - started)}`,
      ]
        .filter(Boolean)
        .join(' · '),
      'ok',
    );
  } catch (e) {
    if (isCancel(e)) setStatus('Voice detection stopped. Run again to resume.', 'warn');
    else await alertError('Voice Detection Failed', e);
  } finally {
    set({ job: null });
  }
}

export async function playVoice(voiceId: string, n: number) {
  const s = get();
  if (s.job) return;
  const p = s.project;
  if (!p.audioResult) return;
  const stat = voiceStats(p).find((x) => x.voice.id === voiceId);
  if (!stat || stat.samples.length === 0) return;
  const cue = p.cues[stat.samples[n % stat.samples.length]];
  const job = newJob('sample', 'Voice Sample');
  set({ job });
  try {
    const path = await native.makeAudioSample(job.id, {
      basePath: p.audioResult.basePath,
      startMs: Math.max(0, cue.start - 150),
      lengthMs: Math.min(8000, cue.end - cue.start + 300),
      cleanup: null,
    });
    const old = get().voiceSample?.url;
    if (old?.startsWith('blob:')) URL.revokeObjectURL(old);
    set({ voiceSample: { voiceId, text: cue.text, url: await native.smallFileUrl(path, 'audio/wav'), n } });
  } catch (e) {
    if (!isCancel(e)) await alertError("Couldn't Prepare the Clip", e);
  } finally {
    set({ job: null });
  }
}
