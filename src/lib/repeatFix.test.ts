import { describe, expect, it } from 'vitest';
import { applyFix, fixOf, linesWithFix } from './repeatFix';

describe('Repeated fixes', () => {
  it('Finds the changed words in an edit', () => {
    expect(fixOf('I saw teh car.', 'I saw the car.')).toEqual({ from: 'teh', to: 'the' });
    expect(fixOf('Mr. Mayson is here.', 'Mr. Mason is here.')).toEqual({ from: 'Mayson', to: 'Mason' });
    expect(fixOf('Go to the old house.', 'Go to the new big house.')).toEqual({ from: 'old', to: 'new big' });
  });

  it('Ignores rewrites, deletions, additions and punctuation-only changes', () => {
    expect(fixOf('Hello.', 'Hello!')).toBeNull();
    expect(fixOf('A b c d e.', 'V w x y z.')).toBeNull();
    expect(fixOf('Go home now.', 'Go home.')).toBeNull();
    expect(fixOf('Go home.', 'Go home now.')).toBeNull();
  });

  it('Replaces whole words only', () => {
    const fix = { from: 'teh', to: 'the' };
    expect(linesWithFix(['teh end', 'tehran', 'all teh teh'], fix)).toEqual([0, 2]);
    expect(applyFix('all teh teh', fix)).toBe('all the the');
    expect(applyFix('cost $1', { from: 'cost', to: '$& price' })).toBe('$& price $1');
  });
});
