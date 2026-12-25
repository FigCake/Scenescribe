import { changedSince } from '../lib/cues';
import { lineKind, translatesKind } from '../lib/lineKinds';
import { buildBatchMessage, buildCondenseMessage, condenseRules, parseBatchReply, planBatches } from '../lib/batch';
import { buildSystemPrompt } from '../lib/prompts';
import { recommendBatchSize } from '../lib/engines';
import { lengthBudget, readability, rulesFor, textLength, type TranslationStyle } from '../lib/readability';
import { formatDuration, uiLocale } from '../lib/format';
import type { ProviderId } from '../lib/engines';
import type { Cue, Project } from '../lib/project';
import { ask, get, set, setStatus, updateProject } from './store';
import { isCancel, isRefused } from './jobs';
import { meteredJob } from './receipt';
import { missedNote, runBatches } from './batches';
import { checkpoint, editCues, editProject } from './edit';
import { tidyLines } from '../lib/linebreak';
import { engineConfig, ensureAgreed } from './engine';
import { perCueCache } from '../lib/cueCache';

const untidyMemo = perCueCache<boolean>();
const longMemo = perCueCache<boolean>();

export type Scope = 'empty' | 'fromSelected' | 'all';

export interface TranslateOptions {
  scope: Scope;
  batchSize: number;
}

export function targetIndexes(cues: Cue[], scope: Scope, selected: number): number[] {
  const idx = cues.map((_, i) => i).filter((i) => cues[i].text.trim());
  if (scope === 'all') return idx;
  if (scope === 'fromSelected') return idx.filter((i) => i >= Math.max(0, selected));
  return idx.filter((i) => !cues[i].tr.trim());
}

function applyTranslations(got: Map<string, string>, sent: Cue[]) {
  if (!got.size) return;
  const tidy = get().settings.autoLineBreak;
  const before = new Map(sent.map((c) => [c.id, c]));
  updateProject((p) => {
    const rules = rulesFor(p);
    return {
      ...p,
      cues: p.cues.map((c) => {
        if (!got.has(c.id) || changedSince(c, before.get(c.id))) return c;
        const { review: _r, checked: _c, memory: _m, ...rest } = c;
        return { ...rest, tr: tidy ? tidyLines(got.get(c.id)!, c.text, rules, p.targetLanguage) : got.get(c.id)! };
      }),
    };
  });
}

export function untidyCount(p: Pick<Project, 'cues' | 'subtitleRules' | 'targetLanguage' | 'translationStyle'>): number {
  const rules = rulesFor(p);
  const key = JSON.stringify([rules, p.targetLanguage]);
  return p.cues.reduce((n, c) => n + (c.tr.trim() && untidyMemo(c, key, () => tidyLines(c.tr, c.text, rules, p.targetLanguage) !== c.tr) ? 1 : 0), 0);
}

export function tidyAll() {
  const p = get().project;
  const rules = rulesFor(p);
  let changed = 0;
  editCues('Fix line breaks', (cues) => {
    const next = cues.map((c) => {
      if (!c.tr.trim()) return c;
      const t = tidyLines(c.tr, c.text, rules, p.targetLanguage);
      if (t === c.tr) return c;
      changed++;
      return { ...c, tr: t };
    });
    return changed ? next : cues;
  });
  setStatus(changed ? `Fixed line breaks in ${changed.toLocaleString(uiLocale())} lines. Undo with Ctrl+Z.` : 'Nothing to fix.', changed ? 'ok' : 'info');
}

export async function startTranslate(opts: TranslateOptions) {
  if (get().job) return;
  const cfg = engineConfig();
  if (!cfg || !cfg.model) {
    set({ modal: 'engine' });
    setStatus('Choose a translation engine and model first.', 'warn');
    return;
  }
  if (!(await ensureAgreed(cfg.provider as ProviderId))) return;
  const p0 = get().project;
  const all = targetIndexes(p0.cues, opts.scope, get().selectedCue);
  const keepSource = all.filter((i) => !translatesKind(lineKind(p0.cues[i], p0.characters, p0.lineTypes), p0.lineTypes));
  const keepSet = new Set(keepSource);
  const indexes = all.filter((i) => !keepSet.has(i));
  const keepIds = new Set(keepSource.map((i) => p0.cues[i].id));
  const copySource = () => {
    if (keepSource.some((i) => p0.cues[i].tr !== p0.cues[i].text)) {
      editCues('Copy source for untranslated line types', (cues) => cues.map((c) => (keepIds.has(c.id) && c.tr !== c.text ? { ...c, tr: c.text } : c)));
    }
  };
  if (indexes.length === 0) {
    if (keepSource.length) {
      copySource();
      setStatus(`Copied the source text for ${keepSource.length.toLocaleString(uiLocale())} lines whose type is set not to be translated.`, 'ok');
      return;
    }
    setStatus(opts.scope === 'empty' ? 'No untranslated lines. Set Range to All to retranslate.' : 'No lines to translate.', 'warn');
    return;
  }
  const targetSet = new Set(indexes);
  const already = p0.cues.filter((c, i) => c.tr.trim() && targetSet.has(i)).length;
  if (opts.scope !== 'empty' && already > 0) {
    const answer = await ask({
      title: 'Retranslate?',
      message: `${already.toLocaleString(uiLocale())} existing translations will be replaced. You can undo this.`,
      buttons: [
        { label: 'Retranslate', value: 'go', kind: 'danger' },
        { label: 'Cancel', value: 'cancel' },
      ],
      cancelValue: 'cancel',
    });
    if (answer !== 'go') return;
  }
  copySource();
  checkpoint('Translate');
  if (already > 0) {
    const targetIds = new Set(indexes.map((i) => p0.cues[i].id));
    updateProject((p) => ({ ...p, cues: p.cues.map((c) => (targetIds.has(c.id) ? { ...c, tr: '' } : c)) }));
  }
  const rules = rulesFor(p0);
  const system = buildSystemPrompt(p0);
  const budget = (c: Cue) => lengthBudget(c.end - c.start, rules);
  const cues0 = get().project.cues;
  const batches = planBatches(cues0, indexes, opts.batchSize).map((b) => b.map((i) => cues0[i].id));
  setStatus(`Translating ${indexes.length.toLocaleString(uiLocale())} lines in ${batches.length} batches…`);
  const started = Date.now();
  let done = 0;
  let failed = 0;
  let refused = 0;
  let written = 0;
  const finished = await meteredJob(
    'translate',
    cfg,
    {
      kind: 'translate',
      label: 'Translation',
      stage: 'translate',
      onCancel: () => `Translation stopped (${done.toLocaleString(uiLocale())} done). Run again to continue.`,
      errorTitle: 'Translation Failed',
    },
    async (run, m) => {
      const progress = () => {
        const cost = m.cost();
        run.progress({
          fraction: done / indexes.length,
          detail: `${done.toLocaleString(uiLocale())} / ${indexes.length.toLocaleString(uiLocale())}${cost !== null ? ` · about $${cost.toFixed(2)}` : ''}${failed ? ` · ${failed} failed` : ''}`,
        });
      };
      progress();

      const request = async (ids: string[]): Promise<{ got: Map<string, string>; sent: Cue[] }> => {
        const { cues, characters } = get().project;
        const pos = new Map(cues.map((c, i) => [c.id, i]));
        const want = ids
          .map((id) => pos.get(id))
          .filter((i): i is number => i !== undefined && !!cues[i].text.trim())
          .sort((x, y) => x - y);
        if (!want.length) return { got: new Map(), sent: [] };
        const r = await m.complete(run.job.id, cfg, system, buildBatchMessage(cues, want, characters, budget, get().project.lineTypes));
        const wantNo = new Set(want.map((i) => i + 1));
        const out = new Map<string, string>();
        for (const [n, text] of parseBatchReply(r.text, characters.map((c) => c.name))) if (wantNo.has(n)) out.set(cues[n - 1].id, text);
        return { got: out, sent: want.map((i) => cues[i]) };
      };

      for (const batch of batches) {
        run.stopIfCancelled();
        let got = new Map<string, string>();
        try {
          const r = await request(batch);
          got = r.got;
          written += got.size;
          applyTranslations(got, r.sent);
        } catch (e) {
          if (isCancel(e)) throw e;
          if (!isRefused(e)) throw e;
          refused++;
        }
        let missing = batch.filter((id) => !got.has(id));
        if (missing.length && !run.cancelled()) {
          try {
            const again = await request(missing);
            written += again.got.size;
            applyTranslations(again.got, again.sent);
            missing = missing.filter((id) => !again.got.has(id));
          } catch (e) {
            if (isCancel(e)) throw e;
          }
        }
        const alive = new Set(get().project.cues.map((c) => c.id));
        failed += missing.filter((id) => alive.has(id)).length;
        done += batch.length;
        m.addLines(batch.length);
        progress();
      }
      const cost = m.cost();
      setStatus(
        [
          `Translated ${(done - failed).toLocaleString(uiLocale())} lines`,
          failed ? `${failed} failed (run again to fill empty lines)` : null,
          refused ? `${refused} batches refused` : null,
          cost !== null ? `about $${cost.toFixed(2)}` : 'no price data',
          `took ${formatDuration(Date.now() - started)}`,
        ]
          .filter(Boolean)
          .join(' · '),
        failed ? 'warn' : 'ok',
      );
      return true;
    },
  );
  if (already > 0 && (!finished || !written)) {
    if (!written) {
      const old = new Map(indexes.map((i) => [p0.cues[i].id, p0.cues[i].tr]));
      updateProject((p) => ({ ...p, cues: p.cues.map((c) => (old.has(c.id) && !c.tr ? { ...c, tr: old.get(c.id)! } : c)) }));
    }
    setStatus(written ? 'Translation stopped partway. Run again with empty lines only to continue, or press Ctrl+Z to bring back the old translations.' : 'Nothing was translated. The old translations were kept.', 'warn');
  }
}

export function longIndexes(p: Pick<Project, 'cues' | 'subtitleRules' | 'targetLanguage' | 'translationStyle'> & Partial<Pick<Project, 'characters' | 'lineTypes'>>): number[] {
  const rules = rulesFor(p);
  const key = JSON.stringify([rules, p.targetLanguage]);
  const out: number[] = [];
  p.cues.forEach((c, i) => {
    if (!c.tr.trim()) return;
    if (!translatesKind(lineKind(c, p.characters, p.lineTypes), p.lineTypes)) return;
    const over = longMemo(c, key, () => {
      const r = readability(c.tr, c.end - c.start, rules, p.targetLanguage);
      return r.fast || r.long;
    });
    if (over) out.push(i);
  });
  return out;
}

export async function condenseLong() {
  if (get().job) return;
  const cfg = engineConfig();
  if (!cfg || !cfg.model) {
    set({ modal: 'engine' });
    setStatus('Choose a translation engine and model first.', 'warn');
    return;
  }
  if (!(await ensureAgreed(cfg.provider as ProviderId))) return;
  const p0 = get().project;
  const targets = longIndexes(p0);
  if (!targets.length) {
    setStatus('All lines are within the limit.', 'ok');
    return;
  }
  checkpoint('Shorten');
  const rules = rulesFor(p0);
  const system = `${buildSystemPrompt(p0)}\n\n${condenseRules(p0.targetLanguage)}`;
  const ids = targets.map((i) => p0.cues[i].id);
  let shorter = 0;
  await meteredJob('condense', cfg, { kind: 'translate', label: 'Shorten', stage: 'condense', onCancel: 'Shortening stopped.', errorTitle: 'Shortening Failed' }, async (run, m) => {
    const missed = await runBatches(run, {
      ids,
      size: 30,
      usable: (c) => !!c.tr.trim(),
      ask: (cues, batch) => m.complete(run.job.id, cfg, system, buildCondenseMessage(cues, batch.map((index) => ({ index, budget: lengthBudget(cues[index].end - cues[index].start, rules) })))),
      apply: (cues, batch, text) => {
        m.addLines(batch.length);
        const reply = parseBatchReply(text, get().project.characters.map((c) => c.name));
        const got = new Map<string, string>();
        for (const index of batch) {
          const t = reply.get(index + 1);
          const c = cues[index];
          if (t && textLength(t, p0.targetLanguage) < textLength(c.tr, p0.targetLanguage)) got.set(c.id, t);
        }
        shorter += got.size;
        applyTranslations(got, batch.map((index) => cues[index]));
      },
      progress: (done) => run.progress({ fraction: done / ids.length, detail: `${done} / ${ids.length} · ${shorter} shortened` }),
    });
    const left = longIndexes(get().project).length;
    setStatus(`Shortened ${shorter.toLocaleString(uiLocale())} lines${left ? ` · ${left} still over the limit` : ''}${missedNote(missed)}. Undo with Ctrl+Z.`, left ? 'warn' : 'ok');
  });
}

export function batchSizeNow(): number {
  return get().settings.batchSize ?? recommendBatchSize(engineConfig()?.model);
}

export function setTranslationTarget(patch: { targetLanguage?: string; translationStyle?: TranslationStyle }) {
  const had = !!get().project.subtitleRules;
  editProject('Translation style', (p) => ({ ...p, ...patch, subtitleRules: null }));
  const r = rulesFor(get().project);
  setStatus(`Line length: ${r.perLine} per line · ${r.maxLines} lines · ${r.cps} CPS${had ? ' (custom values reset to the style defaults)' : ''}`, 'info');
}
