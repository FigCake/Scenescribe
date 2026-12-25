import { describe, expect, it } from 'vitest';
import { addHints, applySpelling, buildSourceReviewMessage, buildSourceReviewSystem, mergeSpellings, parseSourceReviewReply, spellingCount } from './sourceReview';
import type { Cue } from './project';

describe('Source AI review', () => {
  it('Prompt: source language name, known spellings (glossary sources, recognition hints), no translating', () => {
    const s = buildSourceReviewSystem(
      {
        prompts: { general: '', work: 'A small seaside town', characters: '', notes: '' },
        characters: [],
        glossary: [{ source: 'Trastevere', target: '트라스테베레' }],
        recognitionHints: 'John, Marco\nAnna',
      },
      'it',
    );
    expect(s).toContain('Italian speech transcribed');
    expect(s).toContain('Known spellings (correct original spellings)\nTrastevere, John, Marco, Anna');
    expect(s).toContain('Do not translate');
  });

  it('Request text and reply parsing', () => {
    const cues: Cue[] = [
      { id: 'a', start: 0, end: 1, text: 'Hi Jon', tr: '' },
      { id: 'b', start: 1, end: 2, text: 'the bear\nmarket', tr: '' },
    ];
    expect(buildSourceReviewMessage(cues, [0, 1], [{ from: 'Jonn', to: 'John' }])).toBe('[Spellings so far]\n= Jonn → John\n[Transcript]\n[1] Hi Jon\n[2] the bear / market');
    const r = parseSourceReviewReply('= Jon → John\n= "Marko" -> Marco\n= Same → Same\n[2] misheard | 맥락상 맥주 | the beer / market\n[3] style | x | y\nNONE');
    expect(r.spellings).toEqual([
      { from: 'Jon', to: 'John' },
      { from: 'Marko', to: 'Marco' },
    ]);
    expect(r.issues.get(2)).toEqual({ kind: 'misheard', note: '맥락상 맥주', fix: 'the beer\nmarket' });
    expect(r.issues.has(3)).toBe(false);
  });

  it('Name spellings change only whole words (Jonathan stays)', () => {
    expect(applySpelling('Jon, Jonathan and jon. Jon!', { from: 'Jon', to: 'John' })).toBe('John, Jonathan and jon. John!');
    const cues: Cue[] = [
      { id: 'a', start: 0, end: 1, text: 'Jon', tr: '' },
      { id: 'b', start: 0, end: 1, text: 'Jonathan', tr: '' },
      { id: 'c', start: 0, end: 1, text: 'Ciao Jon.', tr: '' },
    ];
    expect(spellingCount(cues, { from: 'Jon', to: 'John' })).toBe(2);
    expect(applySpelling('Ça va, Zoë?', { from: 'Zoë', to: 'Zoé' })).toBe('Ça va, Zoé?');
  });

  it('Merging spelling rules and adding to recognition hints', () => {
    expect(
      mergeSpellings(
        [{ from: 'Jon', to: 'John' }],
        [
          { from: 'jon', to: 'Jean' },
          { from: 'Marko', to: 'Marco' },
        ],
      ),
    ).toEqual([
      { from: 'jon', to: 'Jean' },
      { from: 'Marko', to: 'Marco' },
    ]);
    expect(addHints('Marco, Anna', ['John', 'anna', 'John'])).toBe('Marco, Anna, John');
    expect(addHints('', ['John'])).toBe('John');
  });
});

describe('names in languages written without spaces', () => {
  const fix = (text: string, from: string, to: string) => applySpelling(text, { from, to });

  it('are fixed in Japanese, Chinese and Korean text', () => {
    expect(fix('ジャンは来ない', 'ジャン', 'ジョン')).toBe('ジョンは来ない');
    expect(fix('约汉在哪里', '约汉', '约翰')).toBe('约翰在哪里');
    expect(fix('제임쓰가 왔어', '제임쓰', '제임스')).toBe('제임스가 왔어');
    expect(fix('Jonさんが来た', 'Jon', 'John')).toBe('Johnさんが来た');
  });

  it('are not fixed inside a longer name', () => {
    expect(fix('ジョンソンさん', 'ジョン', 'ジャン')).toBe('ジョンソンさん');
    expect(fix('존제임쓰가', '제임쓰', '제임스')).toBe('존제임쓰가');
    expect(fix('제인스가 왔다', '제인', '제니')).toBe('제인스가 왔다');
    expect(fix('제인한테서 왔다', '제인', '제니')).toBe('제니한테서 왔다');
    expect(fix('나는데', '나는', '너는')).toBe('나는데');
    expect(fix('Jonathan', 'Jon', 'John')).toBe('Jonathan');
    expect(fix('森林', '林', '森')).toBe('森林');
  });

  it('do not grow when the new name contains the old one', () => {
    for (const [text, from, to] of [['東京へ', '東京', '東京都'], ['제인이', '제인', '제인아'], ['Jon came', 'Jon', 'Jon Smith'], ['スミスさん', 'スミス', 'ジョン・スミス']]) {
      const once = fix(text, from, to);
      expect(once).toContain(to);
      expect(fix(once, from, to)).toBe(once);
      expect(spellingCount([{ id: 'a', start: 0, end: 1, text: once, tr: '' }], { from, to })).toBe(0);
    }
  });
});
