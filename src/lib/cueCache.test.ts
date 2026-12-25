import { describe, expect, it } from 'vitest';
import { perCueCache } from './cueCache';
import type { Cue } from './project';

describe('Per-line cache', () => {
  it('Same line and same rules are not recomputed; a changed line or rule is', () => {
    const memo = perCueCache<number>();
    let calls = 0;
    const f = () => ++calls;
    const a: Cue = { id: 'a', start: 0, end: 1000, text: 'x', tr: 'y' };
    expect(memo(a, 'k1', f)).toBe(1);
    expect(memo(a, 'k1', f)).toBe(1);
    expect(memo({ ...a, tr: 'z' }, 'k1', f)).toBe(2);
    expect(memo(a, 'k2', f)).toBe(3);
    expect(calls).toBe(3);
  });
});
