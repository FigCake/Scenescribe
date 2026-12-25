import * as native from '../lib/native';
import { newId, type AsrSettings } from '../lib/project';
import { buildAsrHints } from '../lib/seriesFile';
import { applySeriesRulesAfterTranscribe } from './seriesRules';
import { formatDuration, uiLocale } from '../lib/format';
import { whisperLanguageName } from '../lib/languages';
import { alertError, ask, get, notify, set, setStatus, updateProject, updateSettings } from './store';
import { CLOUD_CHECKED_AT, CLOUD_SENT_ITEMS, cloudCost, cloudModel, cloudService, isCloudModel, type CloudModel, type CloudService } from '../lib/cloudAsr';
import { audioReady, extractAudio, isCancel, newJob } from './audio';
import { editCues } from './edit';
import { saveKey } from './engine';
import { downloadCuda, effectiveModelId, ensureModel, isParakeet, loadCuda, loadGpu, parakeetLanguage, resolveAccel, VAD_MODEL_ID, type Accel } from './models';

export function setAsr(patch: Partial<AsrSettings>) {
  updateProject((p) => ({ ...p, asr: { ...p.asr, ...patch } }));
}

const FLAG_LABEL: Record<string, string> = {
  uncertain: 'Low recognition confidence',
  stock: 'Common filler phrase (possible hallucination)',
  fast: 'Too much text for the duration (possible hallucination)',
  repeat: 'Repeated text was trimmed',
};
export function flagLabel(flag: string | undefined): string | null {
  return flag ? (FLAG_LABEL[flag] ?? flag) : null;
}

export async function cloudKeyStatus(): Promise<Record<string, boolean>> {
  try {
    return await native.llmKeyStatus(['openai', 'groq']);
  } catch {
    return {};
  }
}

export function saveCloudKey(service: CloudService, key: string): Promise<boolean> {
  return saveKey(service, key);
}

export async function ensureCloudAgreed(m: CloudModel, durationMs: number): Promise<boolean> {
  const svc = cloudService(m.service);
  const max = cloudCost(m, durationMs);
  const answer = await ask({
    title: `Before Transcribing with ${svc.name}`,
    message: `The following is sent to ${svc.name}'s servers:
${CLOUD_SENT_ITEMS.map((x) => `· ${x}`).join('\n')}

${svc.name} data policy (checked ${CLOUD_CHECKED_AT}, subject to change):
${svc.policy.map((x) => `· ${x}`).join('\n')}
Details: ${svc.policyUrl}

Estimated cost: up to $${max.toFixed(2)} for ${formatDuration(durationMs)} (${m.model}, $${m.perHour}/h). Usually less, since only speech is sent.
The API key is stored only in this computer's secure storage (Windows Credential Manager).`,
    buttons: [
      { label: 'Continue', value: 'ok', kind: 'primary' },
      { label: 'Cancel', value: 'cancel' },
    ],
    cancelValue: 'cancel',
  });
  if (answer !== 'ok') return false;
  updateSettings((s) => ({ ...s, engine: { ...s.engine, asrAgreed: [...s.engine.asrAgreed, m.service] } }));
  return true;
}

export async function startTranscribe() {
  if (get().job) return;
  const p0 = get().project;
  if (!p0.media.path) {
    await alertError('No Media', new Error('Open a video, audio file, or DVD folder first.'));
    return;
  }
  if (p0.cues.length > 0) {
    const translated = p0.cues.filter((c) => c.tr.trim()).length;
    const answer = await ask({
      title: 'Replace Subtitles?',
      message: `This project has ${p0.cues.length.toLocaleString(uiLocale())} lines${translated ? ` (${translated.toLocaleString(uiLocale())} translated)` : ''}. Transcribing replaces them.`,
      buttons: [
        { label: 'Replace', value: 'go', kind: 'danger' },
        { label: 'Cancel', value: 'cancel' },
      ],
      cancelValue: 'cancel',
    });
    if (answer !== 'go') return;
  }
  set({ flow: 'transcribe' });
  try {
    await runTranscribe();
  } finally {
    set({ flow: null });
  }
}

async function runTranscribe() {
  if (!audioReady(get().project) && !(await extractAudio())) return;
  if (!get().gpu) await loadGpu();
  const p = get().project;
  const modelId = effectiveModelId(p.asr);
  const cloud = cloudModel(modelId);
  const parakeetLang = isParakeet(modelId) ? parakeetLanguage(p) : null;
  if (isParakeet(modelId) && !parakeetLang) {
    await alertError(
      'Language Not Supported by Parakeet',
      new Error('Parakeet supports 25 European languages only. Choose the language manually or switch to a Whisper model.'),
    );
    return;
  }
  let accel: Accel;
  if (isCloudModel(modelId)) {
    if (!cloud) {
      await alertError('Model Not Found', new Error(`Unknown model: ${modelId}`));
      return;
    }
    const svc = cloudService(cloud.service);
    if (!(await cloudKeyStatus())[cloud.service]) {
      await alertError(`No ${svc.name} API Key`, new Error(`Enter and save a key in the ${svc.name} API Key field under Transcription.`));
      return;
    }
    if (!get().settings.engine.asrAgreed.includes(cloud.service) && !(await ensureCloudAgreed(cloud, p.audioResult?.durationMs ?? 0))) return;
    if (!(await ensureModel(VAD_MODEL_ID))) return;
    accel = { device: 'cpu', fallbackGpu: null, label: `${svc.name} server` };
  } else {
    if (!(await ensureModel(VAD_MODEL_ID)) || !(await ensureModel(modelId))) return;
    if (get().gpu?.note && get().gpu?.devices.length === 0) await loadGpu();
    if (!get().cuda) await loadCuda();
    accel = parakeetLang ? { device: 'cpu', fallbackGpu: null, label: 'CPU' } : resolveAccel(get().gpu, get().cuda, p.asr.device);
    if (accel.device.startsWith('cuda:') && !get().cuda?.installed && !(await downloadCuda())) {
      accel = resolveAccel(get().gpu, null, 'auto');
    }
  }
  const job = newJob('transcribe', 'Transcription');
  set({ job });
  setStatus(`Transcribing (${modelId}, ${accel.label})…`);
  const started = Date.now();
  try {
    const r = await native.transcribe(job.id, {
      wavPath: p.audioResult!.wavPath,
      modelId,
      language: parakeetLang ?? (p.sourceLanguage || 'auto'),
      prompt: buildAsrHints(p),
      device: accel.device,
      fallbackGpu: accel.fallbackGpu,
      beamSize: p.asr.beamSize,
      vadThreshold: p.asr.vadThreshold,
      multiLanguage: p.asr.multiLanguage && !cloud && !parakeetLang,
      keepSounds: p.asr.keepSounds && !cloud && !parakeetLang,
    });
    if (get().project.media.path !== p.media.path) return;
    editCues('Transcribe', () =>
      r.cues.map((c) => ({ id: newId(), start: c.start, end: c.end, text: c.text, heard: c.text, tr: '', ...(c.flag ? { flag: c.flag } : {}), ...(c.lang ? { lang: c.lang } : {}) })),
    );
    updateProject((cur) => ({
      ...cur,
      voices: [],
      detectedLanguage: r.detected ? r.language : cur.detectedLanguage,
    }));
    set({ selectedCue: r.cues.length ? 0 : -1 });
    const seriesNote = applySeriesRulesAfterTranscribe();
    const others = otherLanguages(r.cues);
    const parts = [
      `Created ${r.cues.length.toLocaleString(uiLocale())} lines`,
      others ? `other languages: ${others}` : null,
      seriesNote,
      r.detected ? `language: ${whisperLanguageName(r.language)}${r.languageProb > 0 ? ` (${Math.round(r.languageProb * 100)}%)` : ''}` : null,
      r.stats.suspect ? `${r.stats.suspect} to check` : null,
      r.stats.removedSilence + r.stats.removedRepeats ? `${r.stats.removedSilence + r.stats.removedRepeats} hallucinations removed` : null,
      cloud && r.sentAudioMs > 0 ? `sent ${formatDuration(r.sentAudioMs)} · about $${cloudCost(cloud, r.sentAudioMs, r.totalBatches - r.resumedBatches).toFixed(3)}` : null,
      `took ${formatDuration(Date.now() - started)}`,
    ].filter(Boolean);
    setStatus(parts.join(' · '), 'ok');
    if (r.fallback === 'vulkan') {
      await notify(
        'Used Vulkan Instead of CUDA',
        'CUDA failed, so the same GPU finished the job with Vulkan. Updating the NVIDIA driver may enable CUDA next time.',
      );
    } else if (r.fellBackToCpu) {
      await notify(
        'Used CPU Instead of GPU',
        'GPU acceleration failed, so the CPU finished the job. Updating the graphics driver may help next time.',
      );
    }
  } catch (e) {
    if (isCancel(e)) setStatus('Transcription stopped. Run again to resume.', 'warn');
    else await alertError('Transcription Failed', e);
  } finally {
    set({ job: null });
  }
}

export function otherLanguages(cues: { lang?: string }[]): string {
  const count = new Map<string, number>();
  for (const c of cues) if (c.lang) count.set(c.lang, (count.get(c.lang) ?? 0) + 1);
  return [...count]
    .sort((a, b) => b[1] - a[1])
    .map(([l, n]) => `${whisperLanguageName(l)} ${n}`)
    .join(', ');
}
