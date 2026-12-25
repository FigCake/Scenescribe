import { providerInfo, type ProviderId } from '../lib/engines';
import { whisperLanguageName } from '../lib/languages';
import { buildWorkInfoSystem, buildWorkInfoUser, mergeGlossary, mergeText, parseWorkInfo, type WorkDraft, type WorkQuery } from '../lib/workInfo';
import type { GlossaryEntry, Prompts } from '../lib/project';
import { get, set, setStatus } from './store';
import { meteredJob } from './receipt';
import { englishLanguageName } from '../lib/prompts';
import { engineConfig, ensureAgreed } from './engine';
import { newCharacter } from './characters';
import { editProject } from './edit';

export function defaultQuery(title: string, extra: string): WorkQuery {
  const p = get().project;
  const src = p.sourceLanguage !== 'auto' ? p.sourceLanguage : p.detectedLanguage;
  const target = p.targetLanguage || 'ko';
  return {
    title,
    extra,
    sourceLanguage: src ? whisperLanguageName(src) : '',
    targetLanguage: whisperLanguageName(target),
    sourceEnglish: src ? englishLanguageName(src) : '',
    targetEnglish: englishLanguageName(target),
    targetCode: target,
  };
}

export function canSearch(provider: ProviderId | null): boolean {
  return !!provider && provider !== 'compatible';
}

export async function findWorkInfo(q: WorkQuery): Promise<WorkDraft | null> {
  if (get().job) return null;
  const cfg = engineConfig();
  if (!cfg || !cfg.model) {
    set({ modal: 'engine' });
    setStatus('Choose a translation engine and model first.', 'warn');
    return null;
  }
  if (!(await ensureAgreed(cfg.provider as ProviderId))) return null;
  const name = providerInfo(cfg.provider as ProviderId)?.name ?? cfg.provider;
  const search = canSearch(cfg.provider as ProviderId);
  const options = {
    kind: 'translate' as const,
    label: 'Find Reference Info',
    stage: 'search',
    detail: search ? `${name} is searching the web (1–3 minutes).` : `Asking ${name} (no web search).`,
    onCancel: 'Reference info search stopped.',
    errorTitle: 'Reference Info Search Failed',
  };
  return meteredJob('workinfo', cfg, options, async (run, m) => {
    const r = await m.complete(run.job.id, cfg, buildWorkInfoSystem(q), buildWorkInfoUser(q), 16000, search);
    const draft = parseWorkInfo(r.text);
    if (!draft) throw new Error(`Couldn't read the AI response. Try again.\n\nResponse start:\n${r.text.slice(0, 300)}`);
    const total = m.cost();
    setStatus(
      [
        draft.found ? `Found reference info${draft.identified ? `: ${draft.identified}` : ''}` : 'Nothing found',
        r.usage.webSearches ? `${r.usage.webSearches} web searches` : search ? null : 'written from model knowledge only',
        total !== null ? `about $${total.toFixed(2)}` : null,
      ]
        .filter(Boolean)
        .join(' · '),
      draft.found ? 'ok' : 'warn',
    );
    return draft;
  });
}

export interface DraftChoice {
  work: string | null;
  characters: string | null;
  notes: string | null;
  people: string[];
  glossary: GlossaryEntry[];
}

export function applyWorkDraft(c: DraftChoice) {
  let addedPeople = 0;
  let addedTerms = 0;
  editProject('Insert reference info', (p) => {
    const prompts: Prompts = { ...p.prompts };
    if (c.work !== null) prompts.work = mergeText(prompts.work, c.work);
    if (c.characters !== null) prompts.characters = mergeText(prompts.characters, c.characters);
    if (c.notes !== null) prompts.notes = mergeText(prompts.notes, c.notes);
    const have = new Set(p.characters.map((x) => x.name.trim().toLowerCase()));
    const characters = [...p.characters];
    for (const name of c.people) {
      const k = name.trim().toLowerCase();
      if (!k || have.has(k)) continue;
      have.add(k);
      characters.push(newCharacter({ ...p, characters }, name.trim()));
      addedPeople++;
    }
    const g = mergeGlossary(p.glossary, c.glossary);
    addedTerms = g.added;
    return { ...p, prompts, characters, glossary: g.list };
  });
  const parts = ['Reference info inserted', addedPeople ? `${addedPeople} characters` : null, addedTerms ? `${addedTerms} terms` : null].filter(Boolean);
  setStatus(parts.join(' · '), 'ok');
}
