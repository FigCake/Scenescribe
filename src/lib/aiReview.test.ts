import { describe, expect, it } from 'vitest';
import { buildReviewMessage, buildReviewSystem, mergeDecisions, parseReviewReply, sanitizeReview } from './aiReview';
import { DEFAULT_GENERAL, type PromptSource } from './prompts';
import type { Cue } from './project';

const src: PromptSource = {
  prompts: { general: DEFAULT_GENERAL, work: '', characters: 'Marco → Anna: 반말', notes: '' },
  glossary: [{ source: 'Roma', target: '로마' }],
  targetLanguage: 'ko',
  translationStyle: 'readable',
  subtitleRules: null,
};

describe('AI review', () => {
  it('Prompt includes translation guidelines and glossary; register terms follow the target language', () => {
    const s = buildReviewSystem(src, 'it');
    expect(s).toContain('senior subtitle editor');
    expect(s).toContain('from Italian');
    expect(s).toContain('반말/존댓말 and 호칭');
    expect(s).toContain('Roma → 로마');
    expect(s).toContain('Marco → Anna: 반말');
    expect(s).not.toContain('[Translate]');
    expect(buildReviewSystem({ ...src, targetLanguage: 'en' }, null)).not.toContain('반말/존댓말 and');
  });

  it('Request text: earlier register decisions, speaker, length limit, source ⇒ translation', () => {
    const cues: Cue[] = [
      { id: 'a', start: 0, end: 2000, text: 'Ciao Anna', tr: '안녕, 안나', speaker: 'm' },
      { id: 'b', start: 2000, end: 4000, text: 'Two\nrows', tr: '두\n줄' },
    ];
    const msg = buildReviewMessage(
      cues,
      [0, 1],
      [{ id: 'm', name: 'Marco', kind: 'dialogue', color: '#fff', bold: false, italic: false, position: 'bottom', effect: 'none' }],
      ['@ Marco → Anna: 반말'],
      () => 20,
    );
    expect(msg).toBe('[Decisions so far]\n@ Marco → Anna: 반말\n[Review]\n[1] (≤20) 「Marco」 Ciao Anna ⇒ 안녕, 안나\n[2] (≤20) Two / rows ⇒ 두 / 줄');
  });

  it('Reply parsing: problem lines, line breaks in fixed translations, register decisions; unknown kinds are dropped', () => {
    const r = parseReviewReply(
      '설명\n[3] register | 존댓말이었는데 반말 | 그렇습니까? / 몰랐어요\n[5] meaning | 뜻이 반대예요 | (≤12) 안 갈래\n[7] taste | 취향 | x\n[9] spelling | 띄어쓰기\n@ Marco -> Anna: 반말\nNONE',
    );
    expect(r.issues.get(3)).toEqual({ kind: 'register', note: '존댓말이었는데 반말', fix: '그렇습니까?\n몰랐어요' });
    expect(r.issues.get(5)?.fix).toBe('안 갈래');
    expect(r.issues.has(7)).toBe(false);
    expect(r.issues.get(9)).toEqual({ kind: 'spelling', note: '띄어쓰기', fix: '' });
    expect(r.decisions).toEqual(['@ Marco → Anna: 반말']);
    expect(parseReviewReply('NONE').issues.size).toBe(0);
  });

  it('A register decision for the same two people replaces the old one', () => {
    expect(mergeDecisions(['@ Marco → Anna: 반말', '@ Anna → Marco: 존댓말'], ['@ Marco → Anna: 존댓말'])).toEqual(['@ Marco → Anna: 존댓말', '@ Anna → Marco: 존댓말']);
  });

  it('Review results in the project file', () => {
    expect(sanitizeReview({ kind: 'name', note: '표기', fix: 'x' })).toEqual({ kind: 'name', note: '표기', fix: 'x' });
    expect(sanitizeReview({ kind: 'nope', note: 'x' })).toBeUndefined();
    expect(sanitizeReview(null)).toBeUndefined();
  });
});
