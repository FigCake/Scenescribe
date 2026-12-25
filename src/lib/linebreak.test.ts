import { describe, expect, it } from 'vitest';
import { bestBreak, tidyLines } from './linebreak';
import { defaultRules, textLength } from './readability';

const ko = defaultRules('ko');

describe('Line breaks', () => {
  it('A line over 16 characters is split at a space into two lines of similar length', () => {
    const t = tidyLines('오늘 밤 해가 지기 전에 우리는 이 마을을 떠나야 해', 'x', ko, 'ko');
    const [a, b] = t.split('\n');
    expect(t.split('\n')).toHaveLength(2);
    expect(Math.abs(textLength(a, 'ko') - textLength(b, 'ko'))).toBeLessThanOrEqual(3);
  });

  it('Prefers a break after punctuation among the places within the limit', () => {
    const t = tidyLines('알았어, 지금 바로 그쪽으로 갈 테니까 기다려', 'x', ko, 'ko').split('\n');
    expect(t).toHaveLength(2);
    expect(t.every((l) => textLength(l, 'ko') <= 16)).toBe(true);
    const at = bestBreak('그래. 그럼 내일 아침 일찍 역에서 만나', 'ko');
    expect('그래. 그럼 내일 아침 일찍 역에서 만나'.slice(0, at)).toBe('그래.');
  });

  it('Joins lines that fit on one line; two speakers get a dash per line', () => {
    expect(tidyLines('어디 가?\n집에', 'Where? / Home', ko, 'ko')).toBe('어디 가? 집에');
    expect(tidyLines('어디 가?\n집에', '-Where are you going?\n-Home.', ko, 'ko')).toBe('- 어디 가?\n- 집에');
    expect(tidyLines('-어디 가?\n- 집에', 'x', ko, 'ko')).toBe('- 어디 가?\n- 집에');
  });

  it('Leaves it as is when it cannot be split or is within the limit', () => {
    expect(tidyLines('짧은 말', 'x', ko, 'ko')).toBe('짧은 말');
    expect(tidyLines('가'.repeat(20), 'x', ko, 'ko')).toBe('가'.repeat(20));
    expect(tidyLines('', 'x', ko, 'ko')).toBe('');
  });
});
