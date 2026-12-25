import { describe, expect, it } from 'vitest';
import { nudgeCues } from './syncMath';

const cue = (id: string, start: number, end: number) => ({ id, start, end, text: id, tr: '' });

describe('nudgeCues', () => {
  it('never moves a line before zero, even when lines are out of order', () => {
    const cues = [cue('a', 285, 865), cue('b', 81, 2330), cue('c', 3095, 5673)];
    const r = nudgeCues(cues, 0, -500, 'after');
    expect(r.applied).toBe(-81);
    expect(r.hit).toBe('zero');
    expect(r.cues.map((c) => c.start)).toEqual([204, 0, 3014]);
  });
});
