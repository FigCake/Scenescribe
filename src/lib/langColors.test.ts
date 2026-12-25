import { describe, expect, it } from 'vitest';
import { languageColors } from './langColors';

describe('Source language color slots', () => {
  it('Picks by language code and shows nothing when unknown', () => {
    expect(languageColors('it')).toEqual(['#009246', '#f4f4f2', '#ce2b37']);
    expect(languageColors('pt-BR')?.[0]).toBe('#006600');
    expect(languageColors('auto')).toBeNull();
    expect(languageColors(null)).toBeNull();
    expect(languageColors('xx')).toBeNull();
  });
});
