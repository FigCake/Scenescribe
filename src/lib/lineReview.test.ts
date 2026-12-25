import { describe, expect, it } from 'vitest';
import { checkedCount, nextUnchecked } from './lineReview';

describe('Line-by-line review', () => {
  it('Next unchecked line: searches forward, wraps to the start, -1 when all are done', () => {
    const c = [{ checked: true as const }, {}, { checked: true as const }, {}];
    expect(nextUnchecked(c, 0)).toBe(1);
    expect(nextUnchecked(c, 1)).toBe(3);
    expect(nextUnchecked(c, 3)).toBe(1);
    expect(nextUnchecked(c, -1)).toBe(1);
    expect(nextUnchecked([{ checked: true as const }], 0)).toBe(-1);
    expect(checkedCount(c)).toBe(2);
  });
});
