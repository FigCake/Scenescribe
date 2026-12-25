export function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export const WORD_CHARS = "\\p{L}\\p{M}\\p{N}'’-";

export function wholeWord(s: string): string {
  return `(?<![\\p{L}\\p{N}])${escapeRe(s)}(?![\\p{L}\\p{N}])`;
}

const KANA = '\\p{Script=Katakana}ー';
const UNSPACED = `\\p{Script=Han}\\p{Script=Hiragana}${KANA}\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}`;
const SPACED_CHAR = `(?![${UNSPACED}\\p{Script=Hangul}])[\\p{L}\\p{N}]`;
const KO_ENDINGS =
  '에게서|한테서|에서|에게|한테|께서|께|으로|로|이랑|랑|하고|부터|까지|처럼|보다|마저|조차|밖에|이라고|라고|이라는|라는|입니다|이에요|예요|이다|인데|이야|이여|선생님|아저씨|아줌마|오빠|언니|누나|형|씨|님|군|양|네|들|뿐|만|도|의|은|는|이|가|을|를|과|와|에|아|야|여';
const is = (set: string, ch: string) => new RegExp(`^[${set}]$`, 'u').test(ch);

function nameInText(s: string): string {
  const chars = [...s];
  if (chars.length < 2) return wholeWord(s);
  const first = chars[0];
  const last = chars[chars.length - 1];
  const before = is(KANA, first) ? `[${KANA}]` : is(UNSPACED, first) ? '' : is('\\p{Script=Hangul}', first) ? '[\\p{L}\\p{N}]' : SPACED_CHAR;
  const after = is(KANA, last)
    ? `(?![${KANA}])`
    : is(UNSPACED, last)
      ? ''
      : is('\\p{Script=Hangul}', last)
        ? `(?=(?:${KO_ENDINGS})*(?![\\p{L}\\p{N}]))`
        : `(?!${SPACED_CHAR})`;
  return `${before && `(?<!${before})`}${escapeRe(s)}${after}`;
}

const cache = new Map<string, RegExp>();

export function nameRe(name: string, flags: string): RegExp {
  const key = `${flags}:${name}`;
  let re = cache.get(key);
  if (!re) {
    if (cache.size > 5000) cache.clear();
    re = new RegExp(nameInText(name), flags);
    cache.set(key, re);
  }
  re.lastIndex = 0;
  return re;
}

export function replaceUnlessDone(text: string, re: RegExp, from: string, to: string): string {
  const inside: number[] = [];
  for (let k = to.indexOf(from); k >= 0; k = to.indexOf(from, k + 1)) inside.push(k);
  return text.replace(re, (m, at: number) => (inside.some((k) => at >= k && text.startsWith(to, at - k)) ? m : to));
}

export function isUnspaced(s: string): boolean {
  return new RegExp(`[${UNSPACED}]`, 'u').test(s);
}
