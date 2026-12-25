import * as native from '../lib/native';
import type { SpellMiss } from '../lib/spelling';
import { alertError, get, set, setStatus, useStore } from './store';
import { reviewCounts } from './review';
import { uiLocale } from '../lib/format';

function translated(): string[] {
  return [...new Set(get().project.cues.map((c) => c.tr).filter((t) => t.trim()))];
}

async function check(lang: string, texts: string[]): Promise<Record<string, SpellMiss[]>> {
  const found = await native.spellCheck(lang, texts);
  return Object.fromEntries(texts.map((t, i) => [t, found[i] ?? []]));
}

export async function checkSpelling() {
  const lang = get().project.targetLanguage;
  const texts = translated();
  if (!texts.length) {
    setStatus('There are no translated lines to check.', 'warn');
    return;
  }
  setStatus('Checking spelling…');
  try {
    set({ spelling: { lang, byText: await check(lang, texts) } });
  } catch (e) {
    set({ status: null });
    alertError('Check Spelling', e);
    return;
  }
  const n = reviewCounts(get().project, get().spelling).spell.length;
  setStatus(n ? `${n.toLocaleString(uiLocale())} lines may have typos. Press F8 to go through them.` : 'No spelling issues found.', n ? 'warn' : 'ok');
}

let timer: ReturnType<typeof setTimeout> | undefined;
let busy = false;

async function checkChanged() {
  const s = get().spelling;
  if (!s || busy) return;
  const texts = translated();
  const fresh = texts.filter((t) => !(t in s.byText));
  const keep = Object.fromEntries(texts.filter((t) => t in s.byText).map((t) => [t, s.byText[t]]));
  busy = true;
  try {
    const add = fresh.length ? await check(s.lang, fresh) : {};
    if (get().spelling === s) set({ spelling: { lang: s.lang, byText: { ...keep, ...add } } });
  } catch (e) {
    native.logMessage('warn', `Spelling recheck: ${e instanceof Error ? e.message : String(e)}`);
    return;
  } finally {
    busy = false;
  }
  const now = get().spelling;
  if (now && translated().some((t) => !(t in now.byText))) timer = setTimeout(() => void checkChanged(), 500);
}

export function startSpellingFollow() {
  useStore.subscribe((s, prev) => {
    if (!s.spelling) return;
    if (s.project.targetLanguage !== s.spelling.lang) {
      set({ spelling: null });
      return;
    }
    if (s.project.cues === prev.project.cues) return;
    clearTimeout(timer);
    timer = setTimeout(() => void checkChanged(), 500);
  });
}
