import { uiLang, type UiLang } from './i18n';

const LOCALES: Record<UiLang, string> = { en: 'en-US', fr: 'fr-FR', de: 'de-DE', ja: 'ja-JP', zh: 'zh-CN', ko: 'ko-KR' };

export function uiLocale(): string {
  return LOCALES[uiLang()];
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—';
  const t = Math.round(ms / 1000);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

export function parseClock(text: string): number | null {
  const parts = text.trim().split(':').map((x) => x.trim());
  if (parts.length === 0 || parts.length > 3 || parts.some((x) => !/^\d+(\.\d+)?$/.test(x))) return null;
  let sec = 0;
  for (const x of parts) sec = sec * 60 + Number(x);
  return Math.round(sec * 1000);
}

export function formatBytes(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}GB`;
  if (n >= 1e6) return `${Math.round(n / 1e6)}MB`;
  return `${Math.round(n / 1e3)}KB`;
}

const displayNames = new Map<string, Intl.DisplayNames | null>();
function namesFor(lang: string): Intl.DisplayNames | null {
  if (!displayNames.has(lang)) {
    try {
      displayNames.set(lang, new Intl.DisplayNames([lang], { type: 'language' }));
    } catch {
      displayNames.set(lang, null);
    }
  }
  return displayNames.get(lang) ?? null;
}

export function languageName(code: string | null | undefined): string | null {
  if (!code) return null;
  try {
    const n = namesFor(uiLang())?.of(code);
    return n && n.toLowerCase() !== code.toLowerCase() ? n : code;
  } catch {
    return code;
  }
}

export function channelLabel(n: number): string {
  if (n === 1) return 'Mono';
  if (n === 2) return 'Stereo';
  if (n === 6) return '5.1';
  if (n === 8) return '7.1';
  return `${n} ch`;
}
