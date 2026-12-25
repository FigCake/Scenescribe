import { buildAltMessage, parseAlternatives } from '../lib/alternatives';
import { buildSystemPrompt } from '../lib/prompts';
import { lengthBudget, rulesFor } from '../lib/readability';
import { tidyLines } from '../lib/linebreak';
import type { ProviderId } from '../lib/engines';
import { get, set, setStatus } from './store';
import { editCues } from './edit';
import { engineConfig, ensureAgreed } from './engine';
import { meteredJob } from './receipt';

export function canAskAlternatives(): boolean {
  const s = get();
  const c = s.project.cues[s.selectedCue];
  return !!c && !!c.text.trim() && !s.job;
}

export async function askAlternatives() {
  if (!canAskAlternatives()) return;
  const cfg = engineConfig();
  if (!cfg || !cfg.model) {
    set({ modal: 'engine' });
    setStatus('Choose a translation engine and model first.', 'warn');
    return;
  }
  if (!(await ensureAgreed(cfg.provider as ProviderId))) return;
  const p = get().project;
  const index = get().selectedCue;
  const cue = p.cues[index];
  const rules = rulesFor(p);
  const options = await meteredJob(
    'alternatives',
    cfg,
    { kind: 'translate', label: 'Other Translations', stage: 'translate', onCancel: 'Stopped.', errorTitle: "Couldn't Get Other Translations" },
    async (run, m) => {
      const msg = buildAltMessage(p.cues, index, p.characters, (c) => lengthBudget(c.end - c.start, rules), p.lineTypes);
      const r = await m.complete(run.job.id, cfg, buildSystemPrompt(p), msg);
      m.addLines(1);
      return parseAlternatives(r.text, cue.tr);
    },
  );
  if (options === null) return;
  if (!options.length) {
    setStatus('The engine gave no usable alternatives. Try again.', 'warn');
    return;
  }
  set({ alternatives: { cueId: cue.id, options }, modal: 'alternatives' });
}

export function applyAlternative(text: string) {
  const a = get().alternatives;
  if (!a) return;
  const p = get().project;
  const rules = rulesFor(p);
  const tidy = get().settings.autoLineBreak;
  editCues('Use other translation', (cues) =>
    cues.map((c) => {
      if (c.id !== a.cueId) return c;
      const { review: _r, memory: _m, ...rest } = c;
      return { ...rest, tr: tidy ? tidyLines(text, c.text, rules, p.targetLanguage) : text };
    }),
  );
  set({ modal: null, alternatives: null });
  setStatus('Translation replaced. Undo with Ctrl+Z.', 'ok');
}
