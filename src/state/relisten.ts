import * as native from '../lib/native';
import type { Cue } from '../lib/project';
import { buildAsrHints } from '../lib/seriesFile';
import { whisperLanguageName } from '../lib/languages';
import { alertError, ask, get, set, setStatus } from './store';
import { cloudModel, isCloudModel } from '../lib/cloudAsr';
import { audioReady } from './audio';
import { editCues } from './edit';
import { runJob } from './jobs';
import { cloudKeyStatus, ensureCloudAgreed } from './asr';
import { effectiveModelId, ensureModel, isParakeet, loadCuda, loadGpu, resolveAccel, VAD_MODEL_ID } from './models';

function clipModelId(): string | null {
  const id = effectiveModelId(get().project.asr);
  if (!isParakeet(id)) return id;
  const got = (get().models ?? []).filter((m) => m.asr && m.engine === 'whisper' && m.downloaded).sort((a, b) => b.accuracy - a.accuracy);
  return got[0]?.id ?? null;
}

export async function prepareClip(modelOverride: string | null, durationMs: number): Promise<{ modelId: string; device: string; fallbackGpu: number | null } | null> {
  const p = get().project;
  if (!audioReady(p) || !p.audioResult) {
    await alertError('Extract Audio First', new Error('Re-transcription uses the extracted audio.'));
    return null;
  }
  const modelId = modelOverride || clipModelId();
  if (!modelId || isParakeet(modelId)) {
    await alertError('Whisper Model Required', new Error("Parakeet can't re-transcribe with a chosen language. Download a Whisper model in Speech Models."));
    return null;
  }
  if (isCloudModel(modelId)) {
    const cloud = cloudModel(modelId);
    if (!cloud || !(await cloudKeyStatus())[cloud.service]) {
      await alertError('No API Key', new Error('Enter and save a cloud transcription API key under Transcription.'));
      return null;
    }
    if (!get().settings.engine.asrAgreed.includes(cloud.service) && !(await ensureCloudAgreed(cloud, durationMs))) return null;
    return { modelId, device: 'cpu', fallbackGpu: null };
  }
  if (!(await ensureModel(VAD_MODEL_ID)) || !(await ensureModel(modelId))) return null;
  if (!get().gpu) await loadGpu();
  if (!get().cuda) await loadCuda();
  let accel = resolveAccel(get().gpu, get().cuda, p.asr.device);
  if (accel.device.startsWith('cuda:') && !get().cuda?.installed) accel = resolveAccel(get().gpu, null, 'auto');
  return { modelId, device: accel.device, fallbackGpu: accel.fallbackGpu };
}

export function clipArgs(prep: { modelId: string; device: string; fallbackGpu: number | null }, language: string): native.TranscribeArgs {
  const p = get().project;
  return {
    wavPath: p.audioResult!.wavPath,
    modelId: prep.modelId,
    language,
    prompt: buildAsrHints(p),
    device: prep.device,
    fallbackGpu: prep.fallbackGpu,
    beamSize: p.asr.beamSize,
    vadThreshold: p.asr.vadThreshold,
    keepSounds: p.asr.keepSounds && !prep.modelId.startsWith('cloud:'),
  };
}

export function mainLanguage(): string | null {
  const p = get().project;
  return p.sourceLanguage !== 'auto' ? p.sourceLanguage : p.detectedLanguage;
}

function relistened(c: Cue, text: string, language: string): Cue {
  const main = mainLanguage();
  const lang = language && language !== 'auto' && language !== main ? language : undefined;
  const { flag: _f, srcReview: _s, lang: _l, ...rest } = c;
  return { ...rest, text, heard: text, tr: text === c.text ? c.tr : '', ...(lang ? { lang } : {}) };
}

export async function relistenCue(index: number, language: string, modelOverride: string | null = null) {
  if (get().job) return;
  const cue = get().project.cues[index];
  if (!cue) return;
  const prep = await prepareClip(modelOverride, cue.end - cue.start);
  if (!prep) return;
  await runJob(
    { kind: 'transcribe', label: 'Re-transcribe Line', stage: 'transcribe', errorTitle: 'Re-transcription Failed', onCancel: () => 'Re-transcription stopped.' },
    async (run) => {
      const r = await native.transcribeClip(run.job.id, clipArgs(prep, language), cue.start, cue.end);
      const at = get().project.cues.findIndex((c) => c.id === cue.id);
      if (at < 0) return;
      if (r.suspect) {
        const answer = await ask({
          title: 'Check This Result',
          message: `Heard: "${r.text}"\n${
            r.suspect === 'stock' ? 'This is a phrase the engine often invents when there is little speech.' : 'The engine has low confidence.'
          } Replace the line anyway?`,
          buttons: [
            { label: 'Replace', value: 'go', kind: 'primary' },
            { label: 'Keep', value: 'keep' },
          ],
          cancelValue: 'keep',
        });
        if (answer !== 'go') {
          setStatus(`Line ${at + 1} kept.`, 'info');
          return;
        }
      }
      editCues('Re-transcribe', (cues) => cues.map((c) => (c.id === cue.id ? relistened(c, r.text, r.language) : c)));
      const name = r.language && r.language !== 'auto' ? whisperLanguageName(r.language) : '';
      setStatus(
        `Re-transcribed line ${at + 1}${name ? ` (${name}${language === 'auto' && r.languageProb > 0 ? `, ${Math.round(r.languageProb * 100)}%` : ''})` : ''}${r.text !== cue.text && cue.tr ? ' · translation cleared' : ''}. Undo with Ctrl+Z.`,
        'ok',
      );
    },
  );
}

export interface RelistenItem {
  id: string;
  before: string;
  after: string;
  language: string;
  suspect: string;
}

export async function relistenMany(ids: string[], language: string, modelOverride: string | null = null) {
  if (get().job || !ids.length) return;
  const { cues } = get().project;
  const want = new Set(ids);
  const list = cues.filter((c) => want.has(c.id));
  const prep = await prepareClip(
    modelOverride,
    list.reduce((n, c) => n + c.end - c.start, 0),
  );
  if (!prep) return;
  await runJob(
    { kind: 'transcribe', label: 'Re-transcribe Lines', stage: 'transcribe', errorTitle: 'Re-transcription Failed', onCancel: () => 'Re-transcription stopped.' },
    async (run) => {
      const out = await native.transcribeClips(
        run.job.id,
        clipArgs(prep, language),
        list.map((c) => [c.start, c.end] as [number, number]),
      );
      const items: RelistenItem[] = list.map((c, k) => ({ id: c.id, before: c.text, after: out[k]?.text ?? '', language: out[k]?.language ?? language, suspect: out[k]?.suspect ?? 'empty' }));
      const changed = items.filter((x) => x.after && x.after !== x.before).length;
      set({ relistenResults: items, modal: 'relistenResults' });
      setStatus(`Re-transcribed ${items.length} lines. ${changed} changed — choose which to apply.`, 'info');
    },
  );
}

export function applyRelisten(ids: string[]) {
  const results = new Map((get().relistenResults ?? []).map((r) => [r.id, r]));
  const want = new Set(ids);
  let n = 0;
  editCues('Re-transcribe lines', (cues) =>
    cues.map((c) => {
      const r = results.get(c.id);
      if (!r || !want.has(c.id) || !r.after) return c;
      n++;
      return relistened(c, r.after, r.language);
    }),
  );
  set({ relistenResults: null, modal: null });
  setStatus(`Applied ${n} re-transcribed lines (translations of changed lines were cleared). Undo with Ctrl+Z.`, 'ok');
}
