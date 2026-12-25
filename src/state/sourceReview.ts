import { isUnspaced } from '../lib/regex';
import { changedSince } from '../lib/cues';
import {
  addHints,
  applySpelling,
  buildSourceReviewMessage,
  buildSourceReviewSystem,
  mergeSpellings,
  parseSourceReviewReply,
  SOURCE_REVIEW_BATCH,
  type SourceReview,
  type Spelling,
} from '../lib/sourceReview';
import type { Cue } from '../lib/project';
import { phraseDiff } from '../lib/seriesFile';
import type { ProviderId } from '../lib/engines';
import { get, set, setStatus, updateProject } from './store';
import { editProject } from './edit';
import { engineConfig, ensureAgreed } from './engine';
import { meteredJob } from './receipt';
import { missedNote, runBatches } from './batches';
import { uiLocale } from '../lib/format';

export function openSourceReview() {
  set({ modal: 'sourceReview' });
}

export async function startSourceReview() {
  if (get().job) return;
  const cfg = engineConfig();
  if (!cfg || !cfg.model) {
    set({ modal: 'engine' });
    setStatus('Choose a translation engine and model first. Source review uses the same engine.', 'warn');
    return;
  }
  if (!(await ensureAgreed(cfg.provider as ProviderId))) return;
  const p0 = get().project;
  const ids = p0.cues.filter((c) => c.text.trim()).map((c) => c.id);
  if (!ids.length) {
    setStatus('No source text to review. Transcribe first.', 'warn');
    return;
  }
  const src = p0.sourceLanguage !== 'auto' ? p0.sourceLanguage : p0.detectedLanguage;
  const system = buildSourceReviewSystem(p0, src);
  let done = 0;
  let found = 0;
  let spellings: Spelling[] = [];
  const known = p0.spellingRules;
  const knownFrom = new Set(known.map((s) => s.from.toLowerCase()));
  await meteredJob(
    'srcReview',
    cfg,
    { kind: 'translate', label: 'Source Review', stage: 'review', onCancel: () => `Source review stopped (${done.toLocaleString(uiLocale())} lines checked).`, errorTitle: 'Source Review Failed' },
    async (run, m) => {
      const missed = await runBatches(run, {
        ids,
        size: SOURCE_REVIEW_BATCH,
        ask: (cues, batch) => m.complete(run.job.id, cfg, system, buildSourceReviewMessage(cues, batch, mergeSpellings(known, spellings))),
        apply: (cues, batch, text) => {
          m.addLines(batch.length);
          const reply = parseSourceReviewReply(text);
          spellings = mergeSpellings(
            spellings,
            reply.spellings.filter((s) => !knownFrom.has(s.from.toLowerCase())),
          );
          const want = new Set(batch.map((i) => i + 1));
          const got = new Map<string, SourceReview>();
          for (const [n, issue] of reply.issues) if (want.has(n) && issue.fix !== cues[n - 1].text) got.set(cues[n - 1].id, issue);
          found += got.size;
          const sent = new Map(batch.map((i) => [cues[i].id, cues[i]]));
          updateProject((p) => ({
            ...p,
            spellingSuggestions: spellings,
            cues: p.cues.map((c) => (changedSince(c, sent.get(c.id)) ? c : got.has(c.id) ? { ...c, srcReview: got.get(c.id) } : c.srcReview ? dropReview(c) : c)),
          }));
        },
        progress: (n) => {
          done = n;
          run.progress({ fraction: done / ids.length, detail: `${done.toLocaleString(uiLocale())} / ${ids.length.toLocaleString(uiLocale())} · ${spellings.length} names · ${found} suspect` });
        },
      });
      const cost = m.cost();
      const fee = cost !== null ? ` · about $${cost.toFixed(2)}` : ' · no price data';
      const any = found + spellings.length;
      setStatus(
        any ? `Source review: ${spellings.length} name spellings, ${found} possibly misheard lines${missedNote(missed)}${fee}` : `Source review: nothing to fix${missedNote(missed)}${fee}`,
        any || missed ? 'warn' : 'ok',
      );
      if (any && !get().modal) openSourceReview();
    },
  );
}

function dropReview(c: Cue): Cue {
  const { srcReview: _r, ...rest } = c;
  return rest;
}

function withText(c: Cue, text: string, clearTr: boolean): Cue {
  const { flag: _f, srcReview: _r, ...rest } = c;
  return { ...rest, text, tr: clearTr && text !== c.text ? '' : c.tr };
}

export function applySourceFixes(ids: string[], clearTr: boolean) {
  const want = new Set(ids);
  let n = 0;
  editProject('Apply source review', (p) => {
    const learned: Spelling[] = [];
    const cues = p.cues.map((c) => {
      if (!want.has(c.id) || !c.srcReview) return c;
      n++;
      const d = phraseDiff(c.text, c.srcReview.fix);
      if (d && !isUnspaced(d.from)) learned.push(d);
      return withText(c, c.srcReview.fix, clearTr);
    });
    return { ...p, cues, mishearings: learned.length ? mergeSpellings(p.mishearings, learned).slice(-200) : p.mishearings };
  });
  setStatus(`Fixed ${n} source lines${clearTr ? ' (translations cleared; retranslate with Untranslated Only)' : ''}. Undo with Ctrl+Z.`, 'ok');
}

export function dismissSourceFixes(ids: string[]) {
  const want = new Set(ids);
  updateProject((p) => ({ ...p, cues: p.cues.map((c) => (want.has(c.id) && c.srcReview ? dropReview(c) : c)) }));
}

export function applySpellings(list: Spelling[], clearTr: boolean) {
  let lines = 0;
  const done = new Set(list.map((s) => s.from.toLowerCase()));
  editProject('Unify name spellings', (p) => ({
    ...p,
    recognitionHints: addHints(
      p.recognitionHints,
      list.map((s) => s.to),
    ),
    spellingRules: mergeSpellings(p.spellingRules, list),
    cues: p.cues.map((c) => {
      const text = list.reduce((t, s) => applySpelling(t, s), c.text);
      if (text === c.text) return c;
      lines++;
      const next = withText(c, text, clearTr);
      return { ...next, ...(c.flag ? { flag: c.flag } : {}), ...(c.srcReview ? { srcReview: { ...c.srcReview, fix: list.reduce((t, s) => applySpelling(t, s), c.srcReview.fix) } } : {}) };
    }),
    spellingSuggestions: p.spellingSuggestions.filter((s) => !done.has(s.from.toLowerCase())),
  }));
  setStatus(`Unified ${list.length} name spellings in ${lines.toLocaleString(uiLocale())} lines and added them to recognition hints. Undo with Ctrl+Z.`, 'ok');
}

export function dismissSpellings(list: Spelling[]) {
  const drop = new Set(list.map((s) => s.from.toLowerCase()));
  updateProject((p) => ({ ...p, spellingSuggestions: p.spellingSuggestions.filter((s) => !drop.has(s.from.toLowerCase())) }));
}
