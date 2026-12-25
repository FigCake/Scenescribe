import { LABELS } from './i18n-labels';

export type UiLang = 'en' | 'fr' | 'de' | 'ja' | 'zh' | 'ko';

export const UI_LANGS: { code: UiLang; name: string }[] = [
  { code: 'en', name: 'English' },
  { code: 'fr', name: 'Français' },
  { code: 'de', name: 'Deutsch' },
  { code: 'ja', name: '日本語' },
  { code: 'zh', name: '中文' },
  { code: 'ko', name: '한국어' },
];

const COLUMN: Record<Exclude<UiLang, 'en'>, number> = { fr: 0, de: 1, ja: 2, zh: 3, ko: 4 };

let current: UiLang = 'en';

export function isUiLang(v: unknown): v is UiLang {
  return typeof v === 'string' && UI_LANGS.some((l) => l.code === v);
}

export function setUiLang(lang: UiLang) {
  current = lang;
  if (typeof document !== 'undefined') document.documentElement.lang = lang === 'zh' ? 'zh-CN' : lang;
}

export function uiLang(): UiLang {
  return current;
}

export function t(en: string): string {
  if (current === 'en') return en;
  return LABELS[en]?.[COLUMN[current]] ?? en;
}

export function langFromInstaller(id: string | null | undefined): UiLang | null {
  const n = Number(String(id ?? '').trim());
  const map: Record<number, UiLang> = { 1033: 'en', 1036: 'fr', 1031: 'de', 1041: 'ja', 2052: 'zh', 1028: 'zh', 1042: 'ko' };
  return map[n] ?? null;
}
