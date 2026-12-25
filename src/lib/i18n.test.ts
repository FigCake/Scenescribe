import { describe, expect, it } from 'vitest';
import { LABELS } from './i18n-labels';
import { langFromInstaller, setUiLang, t } from './i18n';
import { uiLocale } from './format';

const SOURCES = import.meta.glob(['../**/*.ts', '../**/*.tsx', '!../**/*.test.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

describe('Interface language', () => {
  it('Every label passed to t() is in the dictionary', () => {
    const missing = new Set<string>();
    for (const text of Object.values(SOURCES)) {
      for (const m of text.matchAll(/\bt[l]?\(\s*'((?:[^'\\]|\\.)+)'\s*\)/g)) {
        const key = m[1].replace(/\\'/g, "'");
        if (!LABELS[key]) missing.add(key);
      }
    }
    expect([...missing]).toEqual([]);
  });

  it('Dialog titles and button labels are in the dictionary too (ask() translates them with t())', () => {
    const missing = new Set<string>();
    for (const [file, text] of Object.entries(SOURCES)) {
      if (file.includes('mock') || file.includes('syncMath')) continue;
      for (const m of text.matchAll(/\btitle:\s*'((?:[^'\\]|\\.)+)'/g)) if (!LABELS[m[1]] && !m[1].startsWith('Scenescribe')) missing.add(m[1]);
      for (const m of text.matchAll(/\{\s*label:\s*'((?:[^'\\]|\\.)+)',\s*value:/g)) if (!LABELS[m[1]]) missing.add(m[1]);
    }
    expect([...missing]).toEqual([]);
  });

  it('Every dictionary label is filled in for all five languages', () => {
    for (const [k, v] of Object.entries(LABELS)) expect(v.every((x) => x.trim()), k).toBe(true);
  });

  it('Switches to the chosen language, falling back to English when missing', () => {
    setUiLang('ko');
    expect(t('Save')).toBe('저장');
    expect(t('Not in dictionary')).toBe('Not in dictionary');
    setUiLang('ja');
    expect(t('Translate')).toBe('翻訳');
    setUiLang('en');
    expect(t('Save')).toBe('Save');
  });

  it('Numbers use the interface language\'s grouping (English stays 1,234)', () => {
    setUiLang('en');
    expect((12345).toLocaleString(uiLocale())).toBe('12,345');
    setUiLang('de');
    expect((12345).toLocaleString(uiLocale())).toBe('12.345');
    setUiLang('ko');
    expect((12345).toLocaleString(uiLocale())).toBe('12,345');
    setUiLang('en');
  });

  it('Maps the installer\'s language id to the interface language', () => {
    expect(langFromInstaller('1042')).toBe('ko');
    expect(langFromInstaller('2052\n')).toBe('zh');
    expect(langFromInstaller('9999')).toBeNull();
    expect(langFromInstaller(null)).toBeNull();
  });
});
