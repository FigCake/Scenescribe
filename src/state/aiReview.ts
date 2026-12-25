import { changedSince } from '../lib/cues';
import { lineKind, translatesKind } from '../lib/lineKinds';
import { buildReviewMessage, buildReviewSystem, mergeDecisions, parseReviewReply, REVIEW_BATCH, type CueReview } from '../lib/aiReview';
import { lengthBudget, rulesFor } from '../lib/readability';
import { tidyLines } from '../lib/linebreak';
import type { ProviderId } from '../lib/engines';
import { get, set, setStatus, updateProject } from './store';
import { editCues } from './edit';
import { engineConfig, ensureAgreed } from './engine';
import { meteredJob } from './receipt';
import { missedNote, runBatches } from './batches';
import { uiLocale } from '../lib/format';

export type ReviewScope = 'all' | 'fromSelected';

export function reviewTargets(scope: ReviewScope): number[] {
  const { cues, characters, lineTypes } = get().project;
  const from = scope === 'fromSelected' ? Math.max(0, get().selectedCue) : 0;
  return cues
    .map((_, i) => i)
    .filter((i) => i >= from && cues[i].text.trim() && cues[i].tr.trim() && translatesKind(lineKind(cues[i], characters, lineTypes), lineTypes));
}

export function openReviewResults() {
  set({ modal: 'aiReview' });
}

export async function startAiReview(scope: ReviewScope = 'all') {
  if (get().job) return;
  const cfg = engineConfig();
  if (!cfg || !cfg.model) {
    set({ modal: 'engine' });
    setStatus('Choose a translation engine and model first. AI review uses the same engine.', 'warn');
    return;
  }
  if (!(await ensureAgreed(cfg.provider as ProviderId))) return;
  const p0 = get().project;
  const targets = reviewTargets(scope);
  if (!targets.length) {
    setStatus('Nothing to review. Translate first.', 'warn');
    return;
  }
  const src = p0.sourceLanguage !== 'auto' ? p0.sourceLanguage : p0.detectedLanguage;
  const system = buildReviewSystem(p0, src);
  const rules = rulesFor(p0);
  const ids = targets.map((i) => p0.cues[i].id);
  let done = 0;
  let found = 0;
  let decisions: string[] = p0.registerNotes;
  await meteredJob(
    'review',
    cfg,
    {
      kind: 'translate',
      label: 'AI Review',
      stage: 'review',
      onCancel: () => `AI review stopped (${done.toLocaleString(uiLocale())} lines checked, ${found} issues).`,
      errorTitle: 'AI Review Failed',
    },
    async (run, m) => {
      const missed = await runBatches(run, {
        ids,
        size: REVIEW_BATCH,
        usable: (c) => !!c.tr.trim(),
        ask: (cues, batch) => m.complete(run.job.id, cfg, system, buildReviewMessage(cues, batch, get().project.characters, decisions, (c) => lengthBudget(c.end - c.start, rules), get().project.lineTypes)),
        apply: (cues, batch, text) => {
          m.addLines(batch.length);
          const reply = parseReviewReply(text);
          decisions = mergeDecisions(decisions, reply.decisions);
          const want = new Set(batch.map((i) => i + 1));
          const got = new Map<string, CueReview>();
          for (const [n, issue] of reply.issues) if (want.has(n)) got.set(cues[n - 1].id, issue);
          found += got.size;
          const sent = new Map(batch.map((i) => [cues[i].id, cues[i]]));
          updateProject((p) => ({
            ...p,
            cues: p.cues.map((c) => {
              if (changedSince(c, sent.get(c.id))) return c;
              if (got.has(c.id)) return { ...c, review: got.get(c.id) };
              if (!c.review) return c;
              const { review: _r, ...rest } = c;
              return rest;
            }),
          }));
        },
        progress: (n) => {
          done = n;
          run.progress({ fraction: done / ids.length, detail: `${done.toLocaleString(uiLocale())} / ${ids.length.toLocaleString(uiLocale())} · ${found} issues` });
        },
      });
      if (decisions.length) updateProject((p) => ({ ...p, registerNotes: decisions }));
      const cost = m.cost();
      const fee = cost !== null ? ` · about $${cost.toFixed(2)} (see Tools → AI Usage)` : ' · no price data';
      setStatus(`AI review: ${found ? `${found.toLocaleString(uiLocale())} lines to fix` : 'nothing to fix'}${missedNote(missed)}${fee}`, found || missed ? 'warn' : 'ok');
      if (found && !get().modal) openReviewResults();
    },
  );
}

export function applyReviews(ids: string[]) {
  const want = new Set(ids);
  const tidy = get().settings.autoLineBreak;
  let n = 0;
  editCues('Apply AI review', (cues) => {
    const p = get().project;
    const rules = rulesFor(p);
    return cues.map((c) => {
      if (!want.has(c.id) || !c.review?.fix) return c;
      n++;
      const tr = tidy ? tidyLines(c.review.fix, c.text, rules, p.targetLanguage) : c.review.fix;
      const { review: _r, memory: _m, ...rest } = c;
      return { ...rest, tr };
    });
  });
  setStatus(`Applied ${n} AI review fixes. Undo with Ctrl+Z.`, 'ok');
}

export function dismissReviews(ids: string[]) {
  const want = new Set(ids);
  updateProject((p) => ({
    ...p,
    cues: p.cues.map((c) => {
      if (!want.has(c.id) || !c.review) return c;
      const { review: _r, ...rest } = c;
      return rest;
    }),
  }));
}
