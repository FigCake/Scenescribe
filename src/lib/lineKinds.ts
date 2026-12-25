import type { Character, Cue } from './project';

export type LineKind = 'dialogue' | 'thought' | 'monologue' | 'narration' | 'commentary' | 'onscreen' | 'song' | 'music';

export type SpecialKind = Exclude<LineKind, 'dialogue'>;

export const LINE_KINDS: { value: LineKind; label: string }[] = [
  { value: 'dialogue', label: 'Dialogue' },
  { value: 'thought', label: 'Inner Thought' },
  { value: 'monologue', label: 'Monologue' },
  { value: 'narration', label: 'Narration' },
  { value: 'commentary', label: 'Commentary' },
  { value: 'onscreen', label: 'On-screen Text' },
  { value: 'song', label: 'Song Lyrics' },
  { value: 'music', label: 'Music Info' },
];

export const SPECIAL_KINDS = LINE_KINDS.filter((k): k is { value: SpecialKind; label: string } => k.value !== 'dialogue');

export interface LineTypeOption {
  use: boolean;
  italic: boolean;
  translate: boolean;
  guide: string;
}

export interface LineTypeSettings {
  autoLyrics: boolean;
  kinds: Record<SpecialKind, LineTypeOption>;
}

export const DEFAULT_GUIDES: Record<SpecialKind, string> = {
  thought:
    "The speaker's unspoken inner thought. Write it in the speaker's own voice and register (see the character notes), as they would talk to themselves: first person, usually plainer and more casual than their speech to others.",
  monologue: 'The speaker talks aloud to themselves or to no one (soliloquy). Keep their usual voice, directed at themselves.',
  narration: 'Voice-over narration. Use the register of film or documentary narration in the target language and keep it the same throughout.',
  commentary: 'Live commentary or a broadcast (sports, events, news). Lively, concise, present tense, in broadcast style.',
  onscreen: 'Text shown on screen (signs, captions, letters, messages). Translate it as written text, short and without conversational endings; keep proper nouns.',
  song: "Song lyrics. Translate them as lyrics: natural, rhythmic lines that keep the song's feeling and imagery, not word for word. Keep ♪ at the start and end.",
  music:
    'The "♪ Artist - Title ♪" line shown when a song plays. Keep exactly that shape. Write the artist name the way it is usually written in the target language (keep it as is if that is the custom). Use the song\'s official or widely known title in the target language if there is one; otherwise keep the original title.',
};

export function defaultLineTypes(): LineTypeSettings {
  const kinds = {} as Record<SpecialKind, LineTypeOption>;
  for (const k of SPECIAL_KINDS) kinds[k.value] = { use: true, italic: k.value === 'thought' || k.value === 'monologue', translate: true, guide: DEFAULT_GUIDES[k.value] };
  return { autoLyrics: true, kinds };
}

export function sanitizeLineTypes(raw: unknown): LineTypeSettings {
  const d = defaultLineTypes();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as { autoLyrics?: unknown; kinds?: Record<string, Partial<LineTypeOption>> };
  const kinds = { ...d.kinds };
  for (const k of SPECIAL_KINDS) {
    const x = r.kinds?.[k.value];
    if (!x || typeof x !== 'object') continue;
    kinds[k.value] = {
      use: typeof x.use === 'boolean' ? x.use : d.kinds[k.value].use,
      italic: typeof x.italic === 'boolean' ? x.italic : d.kinds[k.value].italic,
      translate: typeof x.translate === 'boolean' ? x.translate : d.kinds[k.value].translate,
      guide: typeof x.guide === 'string' ? x.guide.slice(0, 2000) : d.kinds[k.value].guide,
    };
  }
  return { autoLyrics: typeof r.autoLyrics === 'boolean' ? r.autoLyrics : d.autoLyrics, kinds };
}

export function isLineKind(v: unknown): v is LineKind {
  return typeof v === 'string' && LINE_KINDS.some((k) => k.value === v);
}

export function kindInUse(kind: LineKind, lt?: LineTypeSettings): boolean {
  return kind === 'dialogue' || !lt || lt.kinds[kind].use;
}

export function lineKind(c: Cue, characters?: Map<string, Character> | Character[], lt?: LineTypeSettings): LineKind {
  const inUse = (k: LineKind) => (kindInUse(k, lt) ? k : null);
  if (c.kind) return inUse(c.kind) ?? 'dialogue';
  if (c.speaker && characters) {
    const ch = Array.isArray(characters) ? characters.find((x) => x.id === c.speaker) : characters.get(c.speaker);
    if (ch && ch.kind !== 'dialogue') return inUse(ch.kind) ?? 'dialogue';
  }
  if ((lt?.autoLyrics ?? true) && /^\s*[♪♫]/.test(c.text)) return inUse('song') ?? 'dialogue';
  return 'dialogue';
}

export function italicKinds(lt?: LineTypeSettings): Set<LineKind> {
  const t = lt ?? defaultLineTypes();
  return new Set(SPECIAL_KINDS.filter((k) => t.kinds[k.value].use && t.kinds[k.value].italic).map((k) => k.value));
}

export function checksFor(kind: LineKind, lt?: LineTypeSettings): { leftover: boolean; glossary: boolean } {
  const translated = translatesKind(kind, lt);
  return { leftover: translated && kind !== 'music', glossary: translated };
}

export function translatesKind(kind: LineKind, lt?: LineTypeSettings): boolean {
  return kind === 'dialogue' || !lt || lt.kinds[kind].translate;
}

export const KIND_TAGS: Record<LineKind, string> = {
  dialogue: '',
  thought: '{thought}',
  monologue: '{monologue}',
  narration: '{narration}',
  commentary: '{commentary}',
  onscreen: '{on-screen}',
  song: '{lyrics}',
  music: '{music info}',
};

export function lineTypesBlock(lt: LineTypeSettings = defaultLineTypes()): string {
  const rows = SPECIAL_KINDS.filter((k) => lt.kinds[k.value].use && lt.kinds[k.value].translate).map((k) => {
    const guide = lt.kinds[k.value].guide.trim() || DEFAULT_GUIDES[k.value];
    return `- ${KIND_TAGS[k.value]}: ${guide.replace(/\s*\n\s*/g, ' ')}`;
  });
  if (!rows.length) return '';
  return `## Line types
A tag in braces after the speaker says what kind of line it is. Never copy the tag into the translation. Lines without a tag are ordinary dialogue.
${rows.join('\n')}
- Do not add italics or other markup; the app formats these lines itself.`;
}

export function lyricLine(text: string): string {
  const v = text.trim().replace(/^[♪♫]+\s*/, '').replace(/\s*[♪♫]+$/, '').trim();
  return v ? `♪ ${v} ♪` : '';
}

export function musicInfoText(input: string): string {
  return lyricLine(input);
}
