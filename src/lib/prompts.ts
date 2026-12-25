import type { Project, Prompts } from './project';
import { lineTypesBlock, type LineTypeSettings } from './lineKinds';
import { countingNote, lengthUnit, rulesFor, type SubtitleRules, type TranslationStyle } from './readability';

export const DEFAULT_GENERAL = `You are a professional subtitle translator. The source subtitles were made by speech recognition.

- Speech recognition may mishear words, drop words or split sentences in odd places. Infer the intended meaning from the surrounding lines.
- Once you choose how to render a name or a form of address, keep it the same to the end.
- For period pieces, use vocabulary that fits the era but stays readable for today's audience.
- Song lyrics, on-screen text and sound descriptions may be mixed in. Handle them naturally and keep them distinct from dialogue.`;

export const PROMPT_PLACEHOLDERS: Record<Exclude<keyof Prompts, 'general'>, string> = {
  work: 'Year, genre, setting, tone, social context',
  characters: 'A — quiet lead\nMother → Son: casual\nSon → Mother: formal\nEveryone calls B "Sir"',
  notes: 'Name spellings, profanity level, expressions to avoid',
};

export function englishLanguageName(code: string): string {
  if (code === 'zh') return 'Simplified Chinese';
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function styleBlock(style: TranslationStyle, lang: string): string {
  const L = englishLanguageName(lang);
  switch (style) {
    case 'faithful':
      return `## Translation style: faithful to the source
- Preserve the original's nuance, tone, register, imagery and wording as closely as ${L} allows. Do not add, soften or leave out meaning.
- Reflect the social, historical and cultural background of the source country and era: forms of address, class and social relations, customs, institutions, period vocabulary.
- Keep culture-specific references (food, titles, places, money, institutions) instead of swapping in ${L} equivalents. Use the standard ${L} rendering, or transliterate if there is none.
- Keep the original image of idioms and wordplay where possible. If a pun cannot carry over, keep its literal sense rather than inventing a new joke.
- Readability comes second, but stay within the length limits.`;
    case 'balanced':
      return `## Translation style: balanced
- Keep the original nuance, tone and cultural background where they matter to the content; simplify elsewhere so the subtitles stay easy to read.
- Keep culture-specific references when viewers can follow them from context; otherwise use a short natural ${L} equivalent.
- Translate idioms naturally, keeping their original image when it reads well in ${L}.`;
    default:
      return `## Translation style: readable (for watching)
- Subtitles are read at a glance. Keep the meaning, but write short, natural ${L}.
- Render idioms, jokes, puns and profanity with ${L} expressions that land the same way, not word for word.
- Drop fillers, hesitations and repetitions that add nothing.`;
  }
}

export function conventionsBlock(lang: string, rules: SubtitleRules): string {
  const L = englishLanguageName(lang);
  const len = `- Max ${rules.perLine}${lengthUnit(lang)} per line, ${rules.maxLines} line${rules.maxLines > 1 ? 's' : ''}.`;
  switch (lang) {
    case 'ko':
      return `## Korean subtitle conventions (한국어 자막)
- Choose 반말 or 존댓말 for each pair of characters by their relationship (age, status, closeness), and keep it consistent unless the relationship changes in the story.
- Keep 호칭 (형, 언니, 선배, 선생님, 씨 …) consistent once chosen.
- When someone speaks to the viewers, choose 해요체 or 합니다체 to suit the video and keep it to the end.
${len}`;
    case 'ja':
      return `## Japanese subtitle conventions (日本語字幕)
- Choose 敬語 or タメ口 for each pair of characters by their relationship (age, status, closeness), and keep it consistent unless the relationship changes in the story.
- When someone speaks to the viewers, choose です・ます調 or だ・である調 to suit the video and keep it to the end.
- Use natural 字幕 style: short phrases, no sentence-final 。.
${len}`;
    case 'zh':
    case 'yue':
      return `## Chinese subtitle conventions (中文字幕)
- Write ${lang === 'yue' ? 'Cantonese in Traditional characters' : '简体中文'}. Show politeness (您/你, titles) according to the relationship and keep it consistent.
- When someone speaks to the viewers, choose one tone to suit the video and keep it to the end.
- Use spaces instead of commas and full stops within a subtitle line, as in standard 字幕 style.
${len}`;
    case 'en':
      return `## English subtitle conventions
- Write natural, idiomatic English. Show politeness and closeness through word choice and tone; keep source honorifics (e.g. -san, Monsieur) only when they carry meaning.
- When someone speaks to the viewers, choose one tone to suit the video and keep it to the end.
- Use standard spelling consistently; keep profanity at the source's level.
${len}`;
    default:
      return `## ${L} subtitle conventions
- Write natural, idiomatic ${L}. Match formality to the characters' relationships and keep it consistent.
- When someone speaks to the viewers, choose one tone to suit the video and keep it to the end.
${len}`;
  }
}

export type PromptSource = Pick<Project, 'prompts' | 'glossary' | 'targetLanguage' | 'translationStyle' | 'subtitleRules'> & { registerNotes?: string[]; asr?: { keepSounds?: boolean }; lineTypes?: LineTypeSettings };

export function buildSystemPrompt(src: PromptSource, opts: { lengthLimits?: boolean } = {}): string {
  const lang = src.targetLanguage || 'ko';
  const parts = contextParts(src);
  parts.push(`## Output format
- For each "[n] source" line under [Translate], output exactly one line "[n] translation".
- Never skip, merge or split numbers. Output translations only: no explanations, headers or quotes.
- " / " inside a source line marks a subtitle line break. If a translation needs two lines, split it with " / ".
- Lines starting with "- " under [Before] and [After] are context only; do not output them. "source → translation" pairs are already translated: continue their tone and terms.
- 「Name」 before a source line marks the speaker. Do not put it in the translation; use it to choose the register. A {tag} after it marks the line type (see Line types).
- Some lines may be in another language than the main source language (e.g. English or French). Translate them too; never leave them untranslated.`);
  if (opts.lengthLimits !== false) parts.push(lengthBlock(lang));
  if (src.asr?.keepSounds) parts.push(SDH_BLOCK);
  return parts.filter(Boolean).join('\n\n');
}

export const SDH_BLOCK = `## Sound descriptions (subtitles for the deaf and hard of hearing)
- Lines or parts in [brackets] or (parentheses) describe sounds, not speech, e.g. [door slams], (laughs), ♪ music ♪.
- Translate them inside the same kind of brackets, short and plain, in the style of SDH subtitles in the target language. Never drop them.
- Keep ♪ marks around song lyrics.`;

export function lengthBlock(lang: string): string {
  return `## Length limits
- "(≤N)" after a line number is the most this translation may hold, computed from how long the line stays on screen. Stay within it while keeping the meaning.
- Count length as: ${countingNote(lang)}.
- Do not copy "(≤N)" into the translation.`;
}

export function contextParts(src: PromptSource): string[] {
  const p = src.prompts;
  const lang = src.targetLanguage || 'ko';
  const rules = rulesFor(src);
  const parts: string[] = [p.general.trim()];
  if (p.general.trim() && p.general.trim() !== DEFAULT_GENERAL) {
    parts.push('If anything above conflicts with the sections below (translation style, subtitle conventions, length limits), follow the sections below.');
  }
  const add = (title: string, body: string) => {
    if (body.trim()) parts.push(`## ${title}\n${body.trim()}`);
  };
  parts.push(styleBlock(src.translationStyle, lang));
  parts.push(conventionsBlock(lang, rules));
  add('Overview', p.work);
  add('Characters and relationships (use for speech register)', p.characters);
  add('Notes', p.notes);
  parts.push(lineTypesBlock(src.lineTypes));
  const terms = src.glossary.filter((g) => g.source.trim() && g.target.trim());
  if (terms.length) {
    add('Glossary (source → translation, always use exactly)', terms.map((g) => `${g.source.trim()} → ${g.target.trim()}`).join('\n'));
  }
  if (src.registerNotes?.length) add('Speech register already decided (keep to it)', src.registerNotes.map((d) => d.replace(/^@\s*/, '')).join('\n'));
  return parts.filter(Boolean);
}
