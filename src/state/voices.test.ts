import { describe, expect, it } from 'vitest';
import { createProject, parseProject, serializeProject, type Project } from '../lib/project';
import { applyVoiceResult, mergeVoices, voiceStats } from './voices';
import { parakeetLanguage, resolveAccel } from './models';
import { fillFromVoices, newCharacter } from './characters';

function withCues(n: number): Project {
  const p = createProject('G');
  p.cues = Array.from({ length: n }, (_, i) => ({ id: `c${i}`, start: i * 3000, end: i * 3000 + 2000, text: `t${i}`, tr: '' }));
  return p;
}

const result = (assign: (number | null)[], k: number) => ({
  voices: Array.from({ length: k }, () => ({ cueCount: 0, speechMs: 0, samples: [] })),
  cues: assign.map((v, i) => ({ voice: v, conf: i === 1 ? 0.1 : 0.9, mixed: i === 2 ? [0, 1] : [] })),
  reused: 0,
});

describe('voices', () => {
  it('applies a result with labels and flags', () => {
    const p = applyVoiceResult(withCues(5), result([0, 1, 0, null, 1], 2));
    expect(p.voices.map((v) => v.label)).toEqual(['A', 'B']);
    expect(p.cues[0].voice).toBe(p.voices[0].id);
    expect(p.cues[1].voiceFlag).toBe('unsure');
    expect(p.cues[2].voiceFlag).toBe('mixed');
    expect(p.cues[3].voice).toBeUndefined();
    const st = voiceStats(p);
    expect(st[0].cueCount).toBe(2);
    expect(st[1].speechMs).toBe(4000);
  });

  it('keeps names when separating again', () => {
    let p = applyVoiceResult(withCues(6), result([0, 0, 0, 1, 1, 1], 2));
    p = { ...p, voices: p.voices.map((v, i) => ({ ...v, name: i === 0 ? 'Anna' : 'Boris' })) };
    const q = applyVoiceResult(p, result([1, 1, 1, 0, 0, 2], 3));
    expect(q.voices[1].name).toBe('Anna');
    expect(q.voices[0].name).toBe('Boris');
    expect(q.voices[2].name).toBe('');
  });

  it('merges voices and relabels', () => {
    let p = applyVoiceResult(withCues(6), result([0, 1, 2, 2, 1, 0], 3));
    p.voices[2].name = 'Carla';
    const before = p;
    p = mergeVoices(p, p.voices[2].id, p.voices[1].id);
    expect(before.voices[1].name).toBe('');
    expect(p.voices.map((v) => v.label)).toEqual(['A', 'B']);
    expect(p.voices[1].name).toBe('Carla');
    expect(p.cues.filter((c) => c.voice === p.voices[1].id).length).toBe(4);
  });

  it('survives saving and drops unknown voice ids', () => {
    const p = applyVoiceResult(withCues(3), result([0, 1, 0], 2));
    p.voiceSettings = { numVoices: 4, threshold: 0.65 };
    const raw = JSON.parse(serializeProject(p));
    raw.cues[1].voice = 'nope';
    const back = parseProject(JSON.stringify(raw), 'G');
    expect(back.version).toBe(3);
    expect(back.voices.length).toBe(2);
    expect(back.cues[0].voice).toBe(p.voices[0].id);
    expect(back.cues[1].voice).toBeUndefined();
    expect(back.voiceSettings).toEqual({ numVoices: 4, threshold: 0.65 });
    const old = parseProject('{"format":"scenescribe-project","version":1,"cues":[{"id":"a","start":0,"end":1,"text":"x","tr":""}]}', 'G');
    expect(old.voices).toEqual([]);
    expect(old.voiceSettings.numVoices).toBeNull();
  });
});

describe('parakeet language', () => {
  it('uses the chosen or detected language only when supported', () => {
    expect(parakeetLanguage({ sourceLanguage: 'it', detectedLanguage: null })).toBe('it');
    expect(parakeetLanguage({ sourceLanguage: 'auto', detectedLanguage: 'ru' })).toBe('ru');
    expect(parakeetLanguage({ sourceLanguage: 'auto', detectedLanguage: null })).toBeNull();
    expect(parakeetLanguage({ sourceLanguage: 'ko', detectedLanguage: 'it' })).toBeNull();
  });
});

describe('processing device', () => {
  const gpu = {
    adapters: [],
    devices: [
      { index: 0, name: 'Intel(R) UHD Graphics', integrated: true },
      { index: 1, name: 'NVIDIA GeForce RTX 3060', integrated: false },
    ],
    cuda: [{ index: 0, name: 'NVIDIA GeForce RTX 3060', vramMb: 12288, computeCap: 8.6 }],
    note: null,
  };
  const st = (installed: boolean, bundled = true) => ({ bundled, installed, downloadSize: 1, installedSize: 0, licenseUrl: '' });
  it('prefers CUDA automatically only after it is downloaded', () => {
    expect(resolveAccel(gpu, st(true), 'auto')).toMatchObject({ device: 'cuda:0', fallbackGpu: 1 });
    expect(resolveAccel(gpu, st(false), 'auto').device).toBe('gpu:1');
    expect(resolveAccel(gpu, st(true, false), 'auto').device).toBe('gpu:1');
  });
  it('honours explicit choices', () => {
    expect(resolveAccel(gpu, st(false), 'cuda:0').device).toBe('cuda:0');
    expect(resolveAccel(gpu, st(true, false), 'cuda:0').device).toBe('gpu:1');
    expect(resolveAccel(gpu, st(true), 'gpu:0').device).toBe('gpu:0');
    expect(resolveAccel(gpu, st(true), 'cpu').device).toBe('cpu');
    expect(resolveAccel(null, null, 'auto').device).toBe('cpu');
  });
});

describe('characters and speakers', () => {
  it('fills speakers from linked voices as suggestions without touching confirmed ones', () => {
    let p = applyVoiceResult(withCues(4), result([0, 1, 0, 1], 2));
    const anna = newCharacter(p, 'Anna');
    p = { ...p, characters: [anna], voices: p.voices.map((v, i) => (i === 0 ? { ...v, characterId: anna.id } : v)) };
    p.cues[2] = { ...p.cues[2], speaker: 'someone-else' };
    const { cues, filled } = fillFromVoices(p);
    expect(filled).toBe(1);
    expect(cues[0]).toMatchObject({ speaker: anna.id, speakerState: 'suggested' });
    expect(cues[1].speaker).toBeUndefined();
    expect(cues[2].speaker).toBe('someone-else');
    expect(fillFromVoices({ ...p, cues }).filled).toBe(0);
  });

  it('keeps characters and speakers when saving, dropping broken links', () => {
    const p = withCues(2);
    const c = newCharacter(p, 'Boris');
    p.characters = [{ ...c, bold: true, position: 'top' }];
    p.cues[0] = { ...p.cues[0], speaker: c.id, speakerState: 'suggested' };
    p.cues[1] = { ...p.cues[1], speaker: 'gone' };
    const back = parseProject(serializeProject(p), 'G');
    expect(back.characters[0]).toMatchObject({ name: 'Boris', bold: true, position: 'top', kind: 'dialogue' });
    expect(back.cues[0]).toMatchObject({ speaker: c.id, speakerState: 'suggested' });
    expect(back.cues[1].speaker).toBeUndefined();
  });
});
