import { describe, expect, it } from 'vitest';
import { buildSystemPrompt, DEFAULT_GENERAL, type PromptSource } from './prompts';
import { condenseRules } from './batch';
import { defaultRules } from './readability';
import { createProject } from './project';
import { recommendBatchSize } from './engines';

const base: PromptSource = {
  prompts: { general: DEFAULT_GENERAL, work: '', characters: '', notes: '' },
  glossary: [{ source: 'Roma', target: '로마' }],
  targetLanguage: 'ko',
  translationStyle: 'readable',
  subtitleRules: null,
};

describe('Translation prompt', () => {
  it('Written in English, with Korean subtitle terms kept as is', () => {
    const s = buildSystemPrompt(base);
    expect(s).toContain('You are a professional subtitle translator');
    expect(s).toContain('Choose 반말 or 존댓말');
    expect(s).toContain('Max 16자 per line, 2 lines.');
    expect(s).toContain('Translation style: readable');
    expect(s).toContain('Roma → 로마');
    expect(s).toContain('(≤N)');
    const hangul = s.replace(/반말|존댓말|호칭|형|언니|선배|선생님|씨|한국어 자막|해요체|합니다체|자|로마/g, '');
    expect(hangul).not.toMatch(/[가-힣]/);
  });

  it('Changing the target language switches to that language\'s subtitle terms', () => {
    const en = buildSystemPrompt({ ...base, targetLanguage: 'en' });
    expect(en).toContain('English subtitle conventions');
    expect(en).toContain('Max 42 characters per line');
    expect(en).not.toContain('반말');
    const ja = buildSystemPrompt({ ...base, targetLanguage: 'ja' });
    expect(ja).toContain('敬語 or タメ口');
    expect(ja).toContain('Max 13文字 per line');
    expect(condenseRules('ko')).toContain('반말/존댓말');
    expect(condenseRules('en')).not.toContain('반말');
  });

  it('Works for any video: one tone for speech to the viewers, in every language', () => {
    for (const targetLanguage of ['ko', 'ja', 'zh', 'yue', 'en', 'fr']) {
      const s = buildSystemPrompt({ ...base, targetLanguage });
      expect(s).toContain('speaks to the viewers');
      expect(s).not.toContain('film subtitle');
    }
  });

  it('Translation style: faithful is 32 characters, balanced is 24 (Korean, 2 lines)', () => {
    expect(defaultRules('ko', 'faithful')).toMatchObject({ perLine: 32, maxLines: 2 });
    expect(defaultRules('ko', 'balanced')).toMatchObject({ perLine: 24, maxLines: 2 });
    const f = buildSystemPrompt({ ...base, translationStyle: 'faithful' });
    expect(f).toContain('Translation style: faithful');
    expect(f).toContain('social, historical and cultural background of the source country and era');
    expect(f).toContain('Max 32자 per line');
    expect(buildSystemPrompt({ ...base, translationStyle: 'balanced' })).toContain('Max 24자 per line');
    expect(buildSystemPrompt({ ...base, translationStyle: 'faithful', subtitleRules: { perLine: 20, maxLines: 2, cps: 14 } })).toContain('Max 20자 per line');
  });

  it('Lines per request suited to the model', () => {
    expect(recommendBatchSize('claude-haiku-5-5')).toBe(40);
    expect(recommendBatchSize('gemini-2.5-flash')).toBe(40);
    expect(recommendBatchSize('gpt-5-mini')).toBe(40);
    expect(recommendBatchSize('llama3:8b')).toBe(40);
    expect(recommendBatchSize('claude-opus-5-5')).toBe(80);
    expect(recommendBatchSize('gemini-2.5-pro')).toBe(80);
    expect(recommendBatchSize('claude-sonnet-5-5')).toBe(60);
    expect(recommendBatchSize('')).toBe(40);
  });
});

describe('Edited guidelines', () => {
  it('Adds a line to follow the rules below when they differ from the defaults', () => {
    const mine = { ...base, prompts: { ...base.prompts, general: `${DEFAULT_GENERAL}
- 내 규칙` }, translationStyle: 'faithful' as const };
    expect(buildSystemPrompt(mine)).toContain('follow the sections below');
    expect(buildSystemPrompt(base)).not.toContain('follow the sections below');
  });
});

describe('SDH prompt', () => {
  it('Adds sound description rules only when keeping sound descriptions is on', () => {
    const p = createProject('G');
    expect(buildSystemPrompt(p)).not.toContain('Sound descriptions');
    expect(buildSystemPrompt({ ...p, asr: { ...p.asr, keepSounds: true } })).toContain('Sound descriptions');
  });
});
