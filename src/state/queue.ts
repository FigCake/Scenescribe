import * as native from '../lib/native';
import { projectSwitched } from './session';
import { buildExport, encodeForFile, kindInfo } from '../lib/exportSubs';
import { addPaths, freePath, moveItem, pausesAfter, projectFromTemplate, queueSummary, resetFailed, type QueueItem, type QueueOptions } from '../lib/queue';
import { newId, parseProject, PROJECT_EXT, serializeProject, type Project } from '../lib/project';
import { AUDIO_EXTS, baseName, mediaTitle, VIDEO_EXTS } from '../lib/paths';
import { applyFixes, fixHits, fixKey, learnFixes, type BatchFixAnswer } from '../lib/batchFixes';
import { mergeSpellings, type Spelling } from '../lib/sourceReview';
import type { ProviderId } from '../lib/engines';
import { generalDefault, get, set, setErrorSink, setStatus, updateProject, updateSettings, useStore } from './store';
import { confirmDiscard, openProject, setLeaveHook, writeProject } from './projectFile';
import { editCues } from './edit';
import { setMedia } from './media';
import { addEpisodeToSeries } from './seriesLink';
import { cancelJob } from './audio';
import { startTranscribe } from './asr';
import { batchSizeNow, startTranslate } from './translate';
import { engineConfig, ensureAgreed } from './engine';
import { folderOf, suggestedPath } from './exportSubs';
import { uiLocale } from '../lib/format';

const exists = (p: string) =>
  native.pathInfo(p).then(
    (i) => i.exists,
    () => true,
  );

function setItems(fn: (items: QueueItem[]) => QueueItem[]) {
  const items = fn(get().queue.items);
  set({ queue: { ...get().queue, items } });
  updateSettings((s) => ({ ...s, queueItems: items }));
}

function patchItem(id: string, patch: Partial<QueueItem>) {
  setItems((items) => items.map((x) => (x.id === id ? { ...x, ...patch } : x)));
}

export function initQueue() {
  setLeaveHook(async () => {
    await offerFixes();
  });
  useStore.subscribe((s, prev) => {
    if (s.queue.stopping && !prev.queue.stopping) resumeQueue();
  });
}

export async function openQueue() {
  if (!get().queue.running) await offerFixes();
  set({ modal: 'queue' });
}

export function setQueueOptions(patch: Partial<QueueOptions>) {
  updateSettings((s) => ({ ...s, queueOptions: { ...s.queueOptions, ...patch } }));
}

export function addToQueue(paths: string[]) {
  const before = get().queue.items.length;
  setItems((items) => addPaths(items, paths, newId));
  const added = get().queue.items.length - before;
  if (added < paths.length) setStatus(`Skipped ${paths.length - added} files already in the queue.`, 'info');
}

export async function addFilesDialog() {
  const paths = await native.pickFiles('Batch Queue: Choose Video or Audio', [
    { name: 'Video and Audio', extensions: [...VIDEO_EXTS, ...AUDIO_EXTS] },
    { name: 'All Files', extensions: ['*'] },
  ]);
  if (paths.length) addToQueue(paths);
}

export function removeFromQueue(id: string) {
  const q = get().queue;
  if (q.running && (q.items.find((x) => x.id === id)?.status === 'run' || q.paused === id)) return;
  setItems((items) => items.filter((x) => x.id !== id));
}

export function moveInQueue(id: string, delta: -1 | 1) {
  setItems((items) => moveItem(items, id, delta));
}

export function tidyQueue() {
  if (get().queue.running) return;
  setItems((items) => resetFailed(items.filter((x) => x.status !== 'done')));
}

export async function openQueueEpisode(id: string) {
  const item = get().queue.items.find((x) => x.id === id);
  if (!item?.projectPath || get().queue.running) return;
  if (item.projectPath === get().path) {
    set({ modal: null });
    return;
  }
  if (!(await confirmDiscard('opening another episode'))) return;
  if (await openProject(item.projectPath)) set({ modal: null });
}

export async function stopQueue() {
  if (!get().queue.running) return;
  set({ queue: { ...get().queue, stopping: true } });
  resumeQueue();
  await cancelJob();
}

let resume: (() => void) | null = null;

function resumeQueue() {
  const r = resume;
  resume = null;
  r?.();
}

export function continueQueue() {
  if (!get().queue.paused || get().job) return;
  resumeQueue();
}

let template: Project | null = null;

export async function runQueue() {
  const q = get().queue;
  if (q.running || get().job) return;
  if (!q.items.some((x) => x.status === 'wait')) {
    setStatus('No files waiting. Add files, or use Reset to retry failed ones.', 'warn');
    return;
  }
  const o = get().settings.queueOptions;
  if (o.translate) {
    const cfg = engineConfig();
    if (!cfg || !cfg.model) {
      set({ modal: 'engine' });
      setStatus('Choose a translation engine and model first.', 'warn');
      return;
    }
    if (!(await ensureAgreed(cfg.provider as ProviderId))) return;
  }
  if (!(await confirmDiscard('starting the batch queue'))) return;
  template = get().project;
  set({ queue: { ...get().queue, running: true, stopping: false, paused: null } });
  let notes: string[] = [];
  const sink = (title: string, message?: string) => notes.push(message ? `${title}: ${message.split('\n')[0]}` : title);
  setErrorSink(sink);
  try {
    for (let n = 0; ; n++) {
      const item = get().queue.items.find((x) => x.status === 'wait');
      if (!item || get().queue.stopping) break;
      notes = [];
      patchItem(item.id, { status: 'run', note: '', outputs: [] });
      let r: Partial<QueueItem>;
      try {
        r = await runOne(item, o, () => notes, pausesAfter(o.review, n), sink);
      } catch (e) {
        set({ queue: { ...get().queue, paused: null } });
        setErrorSink(sink);
        r = { status: get().queue.stopping ? 'stop' : 'fail', note: notes[0] ?? (e instanceof Error ? e.message : String(e)) };
      }
      patchItem(item.id, r);
    }
  } finally {
    setErrorSink(null);
    template = null;
    resume = null;
    const stopped = get().queue.stopping;
    set({ queue: { ...get().queue, running: false, stopping: false, paused: null } });
    setStatus(`Batch queue ${stopped ? 'stopped' : 'finished'}: ${queueSummary(get().queue.items)}`, stopped ? 'warn' : 'ok');
  }
}

async function runOne(item: QueueItem, o: QueueOptions, notes: () => string[], pause: boolean, sink: (title: string, message?: string) => void): Promise<Partial<QueueItem>> {
  const fail = (why: string): Partial<QueueItem> => ({ status: get().queue.stopping ? 'stop' : 'fail', note: notes()[0] ?? why });
  const resumed = !!item.projectPath && (await exists(item.projectPath)) && (await openProject(item.projectPath));
  if (!resumed) {
    set({ project: projectFromTemplate(template!), path: null, dirty: false, savedAt: null, selectedCue: -1, sample: null, editing: null, revision: get().revision + 1 });
    projectSwitched();
    if (!(await setMedia(item.path))) return fail("Couldn't open the file.");
    await startTranscribe();
    if (get().queue.stopping) return { status: 'stop', note: 'Stopped during transcription. Restart to resume.' };
  }
  const n = get().project.cues.length;
  if (!n) return fail('No lines were transcribed.');
  const parts = [`${n.toLocaleString(uiLocale())} lines`];
  if (resumed) parts.push('reviewed');

  const p0 = get().project;
  let projectPath = resumed ? item.projectPath! : await freePath(`${folderOf(p0.media.path!)}${mediaTitle(p0.media.path!, p0.media.kind)}.${PROJECT_EXT}`, exists);

  if (pause && !resumed) {
    if (!(await writeProject(projectPath, { quiet: true }))) return { status: 'fail', note: notes()[0] ?? "Couldn't save the project." };
    patchItem(item.id, { projectPath, note: 'Waiting for your review' });
    set({ queue: { ...get().queue, paused: item.id }, modal: null });
    setErrorSink(null);
    setStatus(`Batch queue paused: fix the transcription of ${baseName(item.path, true)}, then click Continue.`, 'info');
    await new Promise<void>((r) => (resume = r));
    set({ queue: { ...get().queue, paused: null } });
    projectPath = get().path ?? projectPath;
    const answer = get().queue.stopping ? null : await offerFixes();
    const cur = get().project;
    const notForWaiting = new Set(answer && !answer.waiting ? answer.fixes.map(fixKey) : []);
    template = { ...cur, spellingRules: cur.spellingRules.filter((s) => !notForWaiting.has(fixKey(s))) };
    setErrorSink(sink);
    if (get().queue.stopping) {
      await writeProject(projectPath, { quiet: true });
      return { status: 'stop', note: 'Stopped after review. Restart to continue without transcribing again.', projectPath, outputs: [baseName(projectPath, true)] };
    }
    parts.push('reviewed');
  }

  let failed = false;
  if (o.translate) {
    const errors = notes().length;
    await startTranslate({ scope: 'empty', batchSize: batchSizeNow() });
    const left = get().project.cues.filter((c) => c.text.trim() && !c.tr.trim()).length;
    failed = left > 0 && notes().length > errors;
    parts.push(left ? `${left} untranslated` : 'translated');
  }

  const outputs: string[] = [];
  if (await writeProject(projectPath, { quiet: true })) {
    outputs.push(projectPath);
    if (get().project.seriesPath) await addEpisodeToSeries(projectPath);
  } else return { status: 'fail', note: notes()[0] ?? "Couldn't save the project." };

  if (o.exportKind && !failed && !get().queue.stopping) {
    const r = buildExport(get().project, o.exportKind, get().settings.exportOptions);
    if (r.lines) {
      const file = await freePath(suggestedPath(o.exportKind), exists);
      try {
        await native.writeTextFile(file, encodeForFile(r.text, get().settings.exportOptions));
        outputs.push(file);
      } catch (e) {
        parts.push(`${kindInfo(o.exportKind).label} failed (${e instanceof Error ? e.message : String(e)})`);
      }
    }
  }
  const stopped = get().queue.stopping;
  if (notes().length) parts.push(notes().join(' / '));
  return { status: stopped ? 'stop' : failed ? 'fail' : 'done', note: parts.join(' · '), projectPath, outputs: outputs.map((x) => baseName(x, true)) };
}

function inBatch(): boolean {
  const { queue, path } = get();
  return !!queue.paused || (!!path && queue.items.some((x) => x.projectPath === path));
}

export async function offerFixes(opts: { manual?: boolean } = {}): Promise<BatchFixAnswer | null> {
  const s = get();
  if (s.batchFixes || (!opts.manual && !inBatch())) return null;
  const p = s.project;
  const fixes = learnFixes(p.cues, p.spellingRules, p.fixesAsked);
  const tell = (msg: string) => {
    if (opts.manual) setStatus(msg, 'info');
    return null;
  };
  if (!fixes.length) return tell('No new fixes found. Fix words in the source text of a transcribed line first.');
  const here = s.path;
  const donePaths = s.queue.items.filter((x) => x.projectPath && x.projectPath !== here && x.id !== s.queue.paused).map((x) => x.projectPath!);
  const waiting = s.queue.items.filter((x) => x.status === 'wait' && !x.projectPath).length;
  const hereHits = fixes.map((f) => fixHits(p.cues, f));
  if (!donePaths.length && !waiting && !hereHits.some(Boolean)) return tell('There are no other episodes in the batch queue.');

  const prevModal = s.modal;
  const answer = await new Promise<BatchFixAnswer | null>((resolve) => set({ batchFixes: { fixes, hereHits, donePaths, waiting, resolve }, modal: 'batchFixes' }));
  set({ batchFixes: null, modal: get().modal === 'batchFixes' ? prevModal : get().modal });
  if (!answer) return null;

  const asked = (list: string[]) => [...new Set([...list, ...fixes.map(fixKey)])].slice(-500);
  const chosen = answer.fixes;
  updateProject((cur) => ({ ...cur, fixesAsked: asked(cur.fixesAsked), spellingRules: chosen.length ? mergeSpellings(cur.spellingRules, chosen) : cur.spellingRules }));
  if (!chosen.length) {
    setStatus('Fixes not applied to other episodes.', 'info');
    return answer;
  }

  const report: string[] = [];
  if (answer.here) {
    let lines = 0;
    editCues('Apply fixes to this episode', (cues) => {
      const r = applyFixes(cues, chosen);
      lines = r.lines;
      return r.cues;
    });
    if (lines) report.push(`${lines.toLocaleString(uiLocale())} more lines here`);
  }
  if (answer.done && donePaths.length) {
    const r = await applyToEpisodes(donePaths, chosen);
    report.push(`${r.lines.toLocaleString(uiLocale())} lines in ${r.files} episodes${r.translated ? ` (${r.translated} already translated; check them with AI Review)` : ''}`);
    if (r.failed.length) report.push(`couldn't update ${r.failed.join(', ')}`);
  }
  if (answer.waiting && waiting) {
    if (template) template = { ...template, spellingRules: mergeSpellings(template.spellingRules, chosen), fixesAsked: asked(template.fixesAsked) };
    report.push(`${waiting} episodes still to transcribe`);
  }
  setStatus(`Applied ${chosen.length} ${chosen.length === 1 ? 'fix' : 'fixes'}: ${report.join(' · ') || 'nothing matched'}.`, 'ok');
  return answer;
}

async function applyToEpisodes(paths: string[], fixes: Spelling[]): Promise<{ files: number; lines: number; translated: number; failed: string[] }> {
  let files = 0;
  let lines = 0;
  let translated = 0;
  const failed: string[] = [];
  for (const path of paths) {
    try {
      const { text } = await native.readTextFile(path);
      const ep = parseProject(text, generalDefault(get().settings));
      const r = applyFixes(ep.cues, fixes);
      const next: Project = {
        ...ep,
        cues: r.cues,
        spellingRules: mergeSpellings(ep.spellingRules, fixes),
        fixesAsked: [...new Set([...ep.fixesAsked, ...fixes.map(fixKey)])].slice(-500),
        updatedAt: new Date().toISOString(),
      };
      await native.backupProject(path).catch((e) => native.logMessage('warn', `Couldn't back up ${path}: ${e instanceof Error ? e.message : String(e)}`));
      await native.writeTextFile(path, serializeProject(next));
      files++;
      lines += r.lines;
      translated += r.translated;
    } catch {
      failed.push(baseName(path, true));
    }
  }
  return { files, lines, translated, failed };
}

export async function previewFixHits(paths: string[], fixes: Spelling[]): Promise<number[]> {
  const total = fixes.map(() => 0);
  for (const path of paths) {
    try {
      const { text } = await native.readTextFile(path);
      const ep = parseProject(text, generalDefault(get().settings));
      fixes.forEach((f, i) => (total[i] += fixHits(ep.cues, f)));
    } catch {
    }
  }
  return total;
}
