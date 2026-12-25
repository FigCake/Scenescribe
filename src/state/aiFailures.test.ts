import { beforeEach, expect, it, vi } from 'vitest';

let reply: (user: string, call: number) => { text: string; truncated?: boolean };
let calls = 0;
let spellFails = false;
let spellCalls = 0;
vi.mock('../lib/native', async (orig) => ({
  ...(await orig<typeof import('../lib/native')>()),
  spellCheck: vi.fn(async (_lang: string, texts: string[]) => {
    spellCalls++;
    if (spellFails) throw new Error('spell checker stopped');
    return texts.map(() => []);
  }),
  llmComplete: vi.fn(async (_job: string, _cfg: unknown, _system: string, user: string) => {
    const r = reply(user, calls++);
    return { text: r.text, truncated: !!r.truncated, model: 'm', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, webSearches: 0, thinkingTokens: 0 } };
  }),
}));

import { createProject, type Cue } from '../lib/project';
import { get, set, updateProject } from './store';
import { startTranslate } from './translate';
import { startAiReview } from './aiReview';
import { checkSpelling, startSpellingFollow } from './spelling';

const cues = (n: number, tr: (i: number) => string): Cue[] => Array.from({ length: n }, (_, i) => ({ id: `c${i + 1}`, start: i * 1000, end: i * 1000 + 900, text: `line ${i + 1}`, tr: tr(i + 1) }));
const load = (list: Cue[]) => set({ project: { ...createProject('G'), cues: list }, path: null, spelling: null });
const translations = () => get().project.cues.map((c) => c.tr);
const answer = async (value: string) => {
  await vi.waitFor(() => expect(get().dialog).not.toBeNull());
  get().dialog!.resolve(value);
  await new Promise((r) => setTimeout(r, 0));
};

beforeEach(() => {
  calls = 0;
  const s = get().settings;
  set({ modal: null, dialog: null, job: null, settings: { ...s, showReceipt: false, autoLineBreak: false, engine: { ...s.engine, provider: 'anthropic', agreed: ['anthropic'] } } });
});

it('A translation cut off by the engine is asked for again instead of keeping half a sentence', async () => {
  load(cues(2, () => ''));
  reply = (_u, n) => (n === 0 ? { text: '[1] 온전한 문장.\n[2] 잘린 문', truncated: true } : { text: '[2] 다시 받은 문장.' });
  await startTranslate({ scope: 'empty', batchSize: 30 });
  expect(translations()).toEqual(['온전한 문장.', '다시 받은 문장.']);
});

it('Retranslating keeps the old translations when nothing could be translated', async () => {
  load(cues(2, (i) => `기존 ${i}`));
  reply = () => {
    throw new Error('The API key is invalid');
  };
  const done = startTranslate({ scope: 'all', batchSize: 30 });
  await answer('go');
  await answer('ok');
  await done;
  expect(translations()).toEqual(['기존 1', '기존 2']);
  expect(get().status?.text).toContain('old translations were kept');
});

it('Retranslating that stops partway says how to continue or go back', async () => {
  load(cues(2, (i) => `기존 ${i}`));
  reply = (_u, n) => {
    if (n) throw new Error('out of credits');
    return { text: '[1] 새 번역' };
  };
  const done = startTranslate({ scope: 'all', batchSize: 1 });
  await answer('go');
  await answer('ok');
  await done;
  expect(translations()).toEqual(['새 번역', '']);
  expect(get().status?.text).toContain('Ctrl+Z');
});

it('A review reply that was cut off is split and asked again, and lines still not covered are reported', async () => {
  load(cues(4, () => '번역'));
  reply = (_u, n) => (n === 0 ? { text: '', truncated: true } : { text: '' });
  await startAiReview('all');
  expect(calls).toBe(3);
  expect(get().status?.kind).toBe('ok');

  calls = 0;
  reply = () => ({ text: '', truncated: true });
  await startAiReview('all');
  expect(calls).toBe(3);
  expect(get().status?.text).toContain("4 lines couldn't be processed");
  expect(get().status?.kind).toBe('warn');
});

it('A refused part is skipped and the rest is still reviewed', async () => {
  load(cues(200, () => '번역'));
  reply = (_u, n) => {
    if (n === 0) throw new Error('REFUSED:The engine declined to translate this part.');
    return { text: '' };
  };
  await startAiReview('all');
  expect(calls).toBeGreaterThan(1);
  expect(get().status?.text).toContain("couldn't be processed");
});

it('A failed spelling recheck waits for the next edit instead of repeating', async () => {
  load(cues(1, () => '하나'));
  startSpellingFollow();
  await checkSpelling();
  spellFails = true;
  spellCalls = 0;
  updateProject((p) => ({ ...p, cues: cues(1, () => '둘') }));
  await new Promise((r) => setTimeout(r, 1700));
  expect(spellCalls).toBe(1);
});
