import { describe, expect, it } from 'vitest';
import { defaultRules, lengthBudget, readability, readabilityNote, rulesFor, sanitizeRules, textLength } from './readability';
import { buildBatchMessage, buildCondenseMessage, parseBatchReply } from './batch';

const ko = defaultRules('ko');

describe('Readability rules', () => {
  it('Korean counts a Hangul character as 1 and Latin letters, spaces and punctuation as 0.5', () => {
    expect(textLength('안녕하세요', 'ko')).toBe(5);
    expect(textLength('OK 좋아!', 'ko')).toBe(2 * 0.5 + 0.5 + 2 + 0.5);
    expect(textLength('첫 줄\n둘째', 'ko')).toBe(1 + 0.5 + 1 + 2);
    expect(textLength('Hello there', 'en')).toBe(11);
  });

  it('Flags lines over the reading speed or line length', () => {
    expect(readability('가나다라마바사아자차카타', 1000, ko, 'ko').fast).toBe(false);
    const r = readability('가나다라마바사아자차카타파하', 1000, ko, 'ko');
    expect(r.fast).toBe(true);
    expect(readabilityNote(r, ko)).toContain('Reading speed 14.0 CPS');
    const long = readability('가'.repeat(17), 5000, ko, 'ko');
    expect([long.fast, long.long]).toEqual([false, true]);
    expect(readability('가'.repeat(10) + '\n' + '나'.repeat(10) + '\n다', 10_000, ko, 'ko').long).toBe(true);
  });

  it('Line length sets the translation character limit (32 per screen at most, 4 at least)', () => {
    expect(lengthBudget(2100, ko)).toBe(25);
    expect(lengthBudget(10_000, ko)).toBe(32);
    expect(lengthBudget(100, ko)).toBe(4);
  });

  it('Project rules and fixing invalid values', () => {
    expect(rulesFor({ subtitleRules: null, targetLanguage: 'en' })).toEqual({ perLine: 42, maxLines: 2, cps: 17 });
    expect(sanitizeRules({ perLine: 500, maxLines: 0, cps: 'x' }, ko)).toEqual({ perLine: 80, maxLines: 1, cps: 12 });
  });

  it('Adds character limits to translation requests and strips limits echoed in replies', () => {
    const cues = [{ id: 'a', start: 0, end: 2100, text: 'Hello there', tr: '' }];
    expect(buildBatchMessage(cues, [0], [], () => 25)).toContain('[1] (≤25) Hello there');
    expect(parseBatchReply('[1] (≤25자) 안녕').get(1)).toBe('안녕');
    expect(parseBatchReply('[1] (≤25) 안녕').get(1)).toBe('안녕');
    expect(buildCondenseMessage([{ id: 'a', start: 0, end: 1000, text: 'Hi', tr: '아주 긴 번역' }], [{ index: 0, budget: 12 }])).toBe('[1] (≤12) Hi ⇒ 아주 긴 번역');
  });
});
