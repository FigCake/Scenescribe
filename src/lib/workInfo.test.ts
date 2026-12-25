import { describe, expect, it } from 'vitest';
import { buildWorkInfoSystem, buildWorkInfoUser, mergeGlossary, mergeText, parseWorkInfo } from './workInfo';

describe('Finding reference info', () => {
  it('The request contains only the entered info', () => {
    const q = { title: ' Sample & Title ', extra: '2020, 한국', sourceLanguage: '영어', targetLanguage: '한국어' };
    expect(buildWorkInfoUser(q)).toBe('Title: Sample & Title\nNotes from the user: 2020, 한국\nSource language: 영어\nTranslate into: 한국어');
    expect(buildWorkInfoSystem(q)).toContain('JSON');
  });

  it('Reads JSON from replies with code fences or explanations', () => {
    const d = parseWorkInfo(
      '찾았어요.\n```json\n{"found":true,"identified":"예시 영화 (2020)","work":"작은 항구 마을","characters":"클라라 → 메이슨: 존댓말","notes":"","people":[{"name":"클라라","original":"Clara","note":"주인공"},{"name":""}],"glossary":[{"source":"Oakfield","target":"오크필드"},{"source":"x"}],"sources":["https://a.example/1","javascript:x"]}\n```',
    )!;
    expect(d.found).toBe(true);
    expect(d.people).toEqual([{ name: '클라라', original: 'Clara', note: '주인공' }]);
    expect(d.glossary).toEqual([{ source: 'Oakfield', target: '오크필드' }]);
    expect(d.sources).toEqual(['https://a.example/1']);
    expect(parseWorkInfo('{"found": false, "caution": "없음"}')!.found).toBe(false);
    expect(parseWorkInfo('모르겠어요')).toBeNull();
  });

  it('Appends without deleting existing text and glossary entries', () => {
    expect(mergeText('', '새 글')).toBe('새 글');
    expect(mergeText('내 글', '새 글')).toBe('내 글\n\n새 글');
    expect(mergeText('내 글\n\n새 글', '새 글')).toBe('내 글\n\n새 글');
    const r = mergeGlossary(
      [
        { source: 'Mason', target: '메이슨' },
        { source: '', target: '' },
      ],
      [
        { source: 'mason', target: '다시' },
        { source: 'Parker', target: '파커' },
        { source: 'Parker', target: '파커스' },
      ],
    );
    expect(r.added).toBe(1);
    expect(r.list).toEqual([
      { source: 'Mason', target: '메이슨' },
      { source: 'Parker', target: '파커' },
    ]);
  });
});
