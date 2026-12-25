export interface SubtitleRules {
  perLine: number;
  maxLines: number;
  cps: number;
}

export type TranslationStyle = 'readable' | 'balanced' | 'faithful';

export const TRANSLATION_STYLES: { value: TranslationStyle; label: string; note: string }[] = [
  { value: 'readable', label: 'Readable', note: 'Short and natural. Idioms and jokes are adapted.' },
  { value: 'balanced', label: 'Balanced', note: 'Keeps key nuance and cultural context; otherwise easy to read.' },
  { value: 'faithful', label: 'Faithful', note: 'Preserves tone, expressions, and period context. Allows longer lines.' },
];

export function isTranslationStyle(v: unknown): v is TranslationStyle {
  return v === 'readable' || v === 'balanced' || v === 'faithful';
}

const RULES: Record<string, [SubtitleRules, SubtitleRules, SubtitleRules]> = {
  ko: [
    { perLine: 16, maxLines: 2, cps: 12 },
    { perLine: 24, maxLines: 2, cps: 15 },
    { perLine: 32, maxLines: 2, cps: 18 },
  ],
  ja: [
    { perLine: 13, maxLines: 2, cps: 4 },
    { perLine: 20, maxLines: 2, cps: 5 },
    { perLine: 26, maxLines: 2, cps: 6 },
  ],
  zh: [
    { perLine: 16, maxLines: 2, cps: 9 },
    { perLine: 24, maxLines: 2, cps: 11 },
    { perLine: 32, maxLines: 2, cps: 13 },
  ],
  other: [
    { perLine: 42, maxLines: 2, cps: 17 },
    { perLine: 50, maxLines: 2, cps: 20 },
    { perLine: 60, maxLines: 2, cps: 23 },
  ],
};

export function defaultRules(lang: string, style: TranslationStyle = 'readable'): SubtitleRules {
  const set = RULES[lang === 'yue' ? 'zh' : lang] ?? RULES.other;
  return { ...set[style === 'faithful' ? 2 : style === 'balanced' ? 1 : 0] };
}

function isWide(ch: string): boolean {
  return /[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303F\uFF00-\uFFEF]/u.test(ch);
}

export function textLength(text: string, lang: string): number {
  const cjk = isCjk(lang);
  let n = 0;
  for (const ch of text.replace(/\r?\n/g, '')) n += !cjk || isWide(ch) ? 1 : 0.5;
  return n;
}

export interface Readability {
  length: number;
  longest: number;
  lines: number;
  cps: number;
  fast: boolean;
  long: boolean;
}

export function readability(text: string, durationMs: number, rules: SubtitleRules, lang: string): Readability {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const length = textLength(text.trim(), lang);
  const longest = Math.max(0, ...lines.map((l) => textLength(l.trim(), lang)));
  const sec = Math.max(0.1, durationMs / 1000);
  const cps = length / sec;
  return {
    length,
    longest,
    lines: lines.length,
    cps,
    fast: cps > rules.cps + 0.05,
    long: lines.length > rules.maxLines || longest > rules.perLine || length > rules.perLine * rules.maxLines,
  };
}

export function lengthBudget(durationMs: number, rules: SubtitleRules): number {
  return Math.max(4, Math.floor(Math.min((rules.cps * durationMs) / 1000, rules.perLine * rules.maxLines)));
}

export function readabilityNote(r: Readability, rules: SubtitleRules): string {
  const parts: string[] = [];
  if (r.fast) parts.push(`Reading speed ${r.cps.toFixed(1)} CPS (limit ${rules.cps})`);
  if (r.longest > rules.perLine) parts.push(`Line length ${r.longest} (limit ${rules.perLine})`);
  if (r.lines > rules.maxLines) parts.push(`${r.lines} lines (limit ${rules.maxLines})`);
  else if (r.length > rules.perLine * rules.maxLines && r.longest <= rules.perLine) parts.push(`Total ${r.length} (limit ${rules.perLine * rules.maxLines})`);
  return parts.join(' · ');
}

export function rulesFor(p: { subtitleRules: SubtitleRules | null; targetLanguage: string; translationStyle?: TranslationStyle }): SubtitleRules {
  return p.subtitleRules ?? defaultRules(p.targetLanguage, p.translationStyle);
}

export function countingNote(lang: string): string {
  return isCjk(lang) ? 'Hangul, Hanzi and Kana count as 1; Latin letters, digits, spaces and punctuation count as 0.5' : 'every character and space counts as 1';
}

export function lengthUnit(lang: string): string {
  return lang === 'ko' ? '자' : lang === 'ja' ? '文字' : lang === 'zh' || lang === 'yue' ? '字' : ' characters';
}

function isCjk(lang: string): boolean {
  return lang === 'ko' || lang === 'ja' || lang === 'zh' || lang === 'yue';
}

export function sanitizeRules(v: unknown, fallback: SubtitleRules): SubtitleRules {
  const o = (v && typeof v === 'object' ? v : {}) as Partial<SubtitleRules>;
  const n = (x: unknown, d: number, lo: number, hi: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d);
  return { perLine: Math.round(n(o.perLine, fallback.perLine, 6, 80)), maxLines: Math.round(n(o.maxLines, fallback.maxLines, 1, 3)), cps: n(o.cps, fallback.cps, 2, 40) };
}
