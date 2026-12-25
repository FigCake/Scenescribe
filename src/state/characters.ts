import { newId, type Character, type Cue, type Project } from '../lib/project';
import { get, set, setStatus, updateProject } from './store';
import { buildSpeakerMessage, buildSpeakerSystem, parseSpeakerReply, speakerTargets } from '../lib/speakerAi';
import { engineConfig, ensureAgreed } from './engine';
import { meteredJob } from './receipt';
import { missedNote, runBatches } from './batches';
import { checkpoint } from './edit';
import type { ProviderId } from '../lib/engines';
import { editCues, editProject } from './edit';
import { VOICE_COLORS, voiceName } from './voices';
import { uiLocale } from '../lib/format';

export function characterName(c: Character | undefined): string {
  return c ? c.name.trim() || 'Unnamed' : '';
}

function nextColor(p: Project): string {
  const used = new Set(p.characters.map((c) => c.color.toUpperCase()));
  return VOICE_COLORS.find((c) => !used.has(c.toUpperCase())) ?? VOICE_COLORS[p.characters.length % VOICE_COLORS.length];
}

export function newCharacter(p: Project, name = ''): Character {
  return { id: newId(), name, kind: 'dialogue', color: nextColor(p), bold: false, italic: false, position: 'bottom', effect: 'none' };
}

export function addCharacter(name = ''): string {
  const c = newCharacter(get().project, name);
  editProject('Add character', (p) => ({ ...p, characters: [...p.characters, c] }));
  return c.id;
}

export function updateCharacter(id: string, patch: Partial<Character>) {
  editProject('Edit character', (p) => ({ ...p, characters: p.characters.map((c) => (c.id === id ? { ...c, ...patch } : c)) }), `character:${id}:${Object.keys(patch).join(',')}`);
}

export function removeCharacter(id: string) {
  editProject('Delete character', (p) => ({
    ...p,
    cues: p.cues.some((c) => c.speaker === id) ? p.cues.map((c) => (c.speaker === id ? clearSpeaker(c) : c)) : p.cues,
    characters: p.characters.filter((c) => c.id !== id),
    voices: p.voices.map((v) => (v.characterId === id ? { ...v, characterId: undefined } : v)),
  }));
}

export function moveCharacter(id: string, delta: number) {
  editProject('Reorder characters', (p) => {
    const i = p.characters.findIndex((c) => c.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= p.characters.length) return p;
    const list = [...p.characters];
    [list[i], list[j]] = [list[j], list[i]];
    return { ...p, characters: list };
  });
}

function clearSpeaker(c: Cue): Cue {
  const { speaker: _s, speakerState: _st, ...rest } = c;
  return rest;
}

export function setSpeaker(i: number, id: string | null) {
  editCues('Set speaker', (cues) => {
    const c = cues[i];
    if (!c) return cues;
    if (c.speaker === (id ?? undefined) && !c.speakerState) return cues;
    const next = id ? { ...clearSpeaker(c), speaker: id } : clearSpeaker(c);
    return cues.map((x, k) => (k === i ? next : x));
  });
}

export function speakerKey(n: number) {
  const s = get();
  const i = s.selectedCue;
  if (i < 0 || i >= s.project.cues.length) return;
  if (n === 0) setSpeaker(i, null);
  else {
    const c = s.project.characters[n - 1];
    if (!c) {
      setStatus(`No character ${n}. Add characters under Reference Info.`, 'warn');
      return;
    }
    setSpeaker(i, c.id);
  }
  set({ selectedCue: Math.min(i + 1, get().project.cues.length - 1) });
}

export function linkVoice(voiceId: string, characterId: string | 'new' | null) {
  const p = get().project;
  const v = p.voices.find((x) => x.id === voiceId);
  if (!v) return;
  let cid = characterId;
  if (cid === 'new') {
    const name = v.name.trim() || voiceName(v);
    cid = p.characters.find((c) => c.name.trim() === name)?.id ?? addCharacter(name);
  }
  editProject('Link voice', (cur) => ({ ...cur, voices: cur.voices.map((x) => (x.id === voiceId ? { ...x, characterId: cid ?? undefined } : x)) }));
}

export function fillFromVoices(p: Project): { cues: Cue[]; filled: number } {
  const map = new Map(p.voices.filter((v) => v.characterId).map((v) => [v.id, v.characterId!]));
  let filled = 0;
  const cues = p.cues.map((c) => {
    if (c.speaker && !c.speakerState) return c;
    const cid = c.voice && !c.voiceFlag ? map.get(c.voice) : undefined;
    if (!cid) return c;
    if (c.speaker === cid && c.speakerState === 'suggested') return c;
    filled++;
    return { ...c, speaker: cid, speakerState: 'suggested' as const };
  });
  return { cues: filled ? cues : p.cues, filled };
}

export function applyVoiceSpeakers() {
  const { cues, filled } = fillFromVoices(get().project);
  if (!filled) {
    setStatus('Nothing to fill. Link voices to characters first.', 'warn');
    return;
  }
  editCues('Fill speakers from voices', () => cues);
  setStatus(`Suggested speakers for ${filled.toLocaleString(uiLocale())} lines. Confirm with a number key or the Speaker cell.`, 'ok');
}

export async function aiSpeakers(mode: 'suggest' | 'auto') {
  if (get().job) return;
  const p0 = get().project;
  if (p0.characters.length === 0) {
    setStatus('No characters. Add characters under Reference Info first.', 'warn');
    return;
  }
  const cfg = engineConfig();
  if (!cfg || !cfg.model) {
    set({ modal: 'engine' });
    setStatus('Choose a translation engine and model first. Speaker assignment uses the same engine.', 'warn');
    return;
  }
  if (!(await ensureAgreed(cfg.provider as ProviderId))) return;
  const targets = speakerTargets(p0.cues);
  if (!targets.length) {
    setStatus('All speakers are already confirmed.', 'ok');
    return;
  }
  checkpoint(mode === 'auto' ? 'AI speakers' : 'AI speaker suggestions');
  const system = buildSpeakerSystem(p0.prompts, p0.characters);
  let filled = 0;
  const targetIds = targets.map((i) => p0.cues[i].id);
  await meteredJob('speaker', cfg, { kind: 'translate', label: 'AI Speakers', stage: 'speakers', onCancel: 'Speaker assignment stopped.', errorTitle: 'Speaker Assignment Failed' }, async (run, m) => {
    const missed = await runBatches(run, {
      ids: targetIds,
      size: 60,
      ask: (cues, batch) => m.complete(run.job.id, cfg, system, buildSpeakerMessage(cues, batch, get().project.characters, get().project.voices), 8000),
      apply: (cues, batch, text) => {
        m.addLines(batch.length);
        const reply = parseSpeakerReply(text, get().project.characters);
        const got = new Map<string, string>();
        for (const i of batch) {
          const who = reply.get(i + 1);
          if (who) got.set(cues[i].id, who);
        }
        updateProject((p) => {
          const alive = new Set(p.characters.map((ch) => ch.id));
          return {
            ...p,
            cues: p.cues.map((c) => {
              const id = got.get(c.id);
              if (!id || !alive.has(id) || (c.speaker && !c.speakerState)) return c;
              filled++;
              const { speakerState: _s, ...rest } = c;
              return mode === 'auto' ? { ...rest, speaker: id } : { ...rest, speaker: id, speakerState: 'suggested' as const };
            }),
          };
        });
      },
      progress: (done) => run.progress({ fraction: done / targets.length, detail: `${done} / ${targets.length} · ${filled} assigned` }),
    });
    setStatus(`AI ${mode === 'auto' ? 'assigned' : 'suggested'} speakers for ${filled.toLocaleString(uiLocale())} lines${mode === 'auto' ? '' : ' (confirm with a number key or the Speaker cell)'}. ${(targets.length - filled).toLocaleString(uiLocale())} unknown lines left unchanged${missedNote(missed)}.`, missed ? 'warn' : 'ok');
  });
}
