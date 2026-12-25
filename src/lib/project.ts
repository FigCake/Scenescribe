import { extName } from './paths';
import { defaultLineTypes, isLineKind, LINE_KINDS, sanitizeLineTypes, type LineKind, type LineTypeSettings } from './lineKinds';
import { defaultRules, isTranslationStyle, sanitizeRules, type SubtitleRules, type TranslationStyle } from './readability';
import { sanitizeReceipts, type Receipt } from './receipt';
import { sanitizeReview, type CueReview } from './aiReview';
import { sanitizeSourceReview, sanitizeSpellings, type SourceReview, type Spelling } from './sourceReview';
export const PROJECT_EXT = 'scenescribe';
export const PROJECT_EXTS = [PROJECT_EXT];
export const PROJECT_FORMAT = 'scenescribe-project';

export function isProjectPath(path: string): boolean {
  return PROJECT_EXTS.includes(extName(path));
}
export const PROJECT_VERSION = 3;

export type MediaKind = 'video' | 'audio' | 'dvd';

export interface Cue {
  id: string;
  start: number;
  end: number;
  text: string;
  tr: string;
  flag?: string;
  lang?: string;
  review?: CueReview;
  srcReview?: SourceReview;
  voice?: string;
  voiceFlag?: 'unsure' | 'mixed';
  speaker?: string;
  speakerState?: 'suggested';
  effect?: EffectId;
  checked?: true;
  note?: string;
  memory?: true;
  kind?: LineKind;
  heard?: string;
}

export type EffectId = 'none' | 'fade' | 'typewriter' | 'shake' | 'float' | 'glow' | 'scatter';

export const EFFECTS: { value: EffectId; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'fade', label: 'Fade' },
  { value: 'typewriter', label: 'Typewriter' },
  { value: 'shake', label: 'Shake' },
  { value: 'float', label: 'Float' },
  { value: 'glow', label: 'Glow' },
  { value: 'scatter', label: 'Scatter' },
];

export type CharacterKind = Exclude<LineKind, 'music'>;

export const CHARACTER_KINDS: { value: CharacterKind; label: string }[] = LINE_KINDS.filter((k): k is { value: CharacterKind; label: string } => k.value !== 'music');

export interface Character {
  id: string;
  name: string;
  kind: CharacterKind;
  color: string;
  bold: boolean;
  italic: boolean;
  position: 'bottom' | 'top';
  effect: EffectId;
}

export interface Voice {
  id: string;
  label: string;
  name: string;
  characterId?: string;
}

export interface VoiceSettings {
  numVoices: number | null;
  threshold: number;
}

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = { numVoices: null, threshold: 0.6 };

export interface AsrSettings {
  modelId: string | null;
  device: string;
  beamSize: number;
  vadThreshold: number;
  multiLanguage: boolean;
  keepSounds: boolean;
}

export const DEFAULT_ASR: AsrSettings = { modelId: null, device: 'auto', beamSize: 5, vadThreshold: 0.5, multiLanguage: false, keepSounds: false };

export interface Prompts {
  general: string;
  work: string;
  characters: string;
  notes: string;
}

export interface GlossaryEntry {
  source: string;
  target: string;
}

export type Denoise = 'off' | 'light' | 'strong';

export interface AudioSettings {
  dvdTitle: number | null;
  track: number | null;
  channel: 'mix' | 'center';
  denoise: Denoise;
  bandpass: boolean;
  normalize: boolean;
}

export interface AudioResult {
  wavPath: string;
  basePath: string;
  durationMs: number;
  key: string;
  baseKey: string;
}

export const DEFAULT_AUDIO: AudioSettings = {
  dvdTitle: null,
  track: null,
  channel: 'mix',
  denoise: 'off',
  bandpass: false,
  normalize: false,
};

export function audioKey(mediaPath: string | null, a: AudioSettings): string {
  return JSON.stringify([mediaPath, a.dvdTitle, a.track, a.channel, a.denoise, a.bandpass, a.normalize]);
}

export function audioBaseKey(mediaPath: string | null, a: AudioSettings): string {
  return JSON.stringify([mediaPath, a.dvdTitle, a.track, a.channel]);
}

export interface Project {
  format: typeof PROJECT_FORMAT;
  version: number;
  createdAt: string;
  updatedAt: string;
  media: {
    path: string | null;
    kind: MediaKind | null;
    rel?: string;
  };
  audio: AudioSettings;
  audioResult: AudioResult | null;
  asr: AsrSettings;
  sourceLanguage: string;
  detectedLanguage: string | null;
  targetLanguage: string;
  recognitionHints: string;
  prompts: Prompts;
  lineTypes: LineTypeSettings;
  glossary: GlossaryEntry[];
  characters: Character[];
  voices: Voice[];
  voiceSettings: VoiceSettings;
  preview: { key: string; path: string } | null;
  subtitleRules: SubtitleRules | null;
  translationStyle: TranslationStyle;
  usage: Receipt[];
  spellingSuggestions: Spelling[];
  spellingRules: Spelling[];
  mishearings: Spelling[];
  registerNotes: string[];
  autoApplyRules: boolean;
  seriesPath: string | null;
  fixesAsked: string[];
  cues: Cue[];
}

export function newId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

export function createProject(general: string): Project {
  const now = new Date().toISOString();
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    createdAt: now,
    updatedAt: now,
    media: { path: null, kind: null },
    audio: { ...DEFAULT_AUDIO },
    audioResult: null,
    asr: { ...DEFAULT_ASR },
    sourceLanguage: 'auto',
    detectedLanguage: null,
    targetLanguage: 'ko',
    recognitionHints: '',
    prompts: { general, work: '', characters: '', notes: '' },
    lineTypes: defaultLineTypes(),
    glossary: [],
    characters: [],
    voices: [],
    voiceSettings: { ...DEFAULT_VOICE_SETTINGS },
    preview: null,
    subtitleRules: null,
    translationStyle: 'readable',
    usage: [],
    spellingSuggestions: [],
    spellingRules: [],
    mishearings: [],
    registerNotes: [],
    autoApplyRules: true,
    seriesPath: null,
    fixesAsked: [],
    cues: [],
  };
}

export function serializeProject(p: Project): string {
  return JSON.stringify({ ...p, updatedAt: new Date().toISOString() }, null, 2);
}

export function parseProject(text: string, fallbackGeneral: string): Project {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('The project file is damaged or not a Scenescribe project. Choose another file.');
  }
  if (!raw || typeof raw !== 'object' || !isProjectFormat((raw as { format?: unknown }).format)) {
    throw new Error('Not a Scenescribe project (.scenescribe). For subtitle files, use File → Import Source Subtitles.');
  }
  const r = raw as Partial<Project>;
  if (typeof r.version === 'number' && r.version > PROJECT_VERSION) {
    throw new Error('This project was made with a newer version of Scenescribe. Please update.');
  }
  return migrate(r, fallbackGeneral);
}

export function isProjectFormat(v: unknown): boolean {
  return v === PROJECT_FORMAT;
}

function str(v: unknown, d = ''): string {
  return typeof v === 'string' ? v : d;
}
function num(v: unknown, d = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : d;
}

function uniqueId(id: string, seen: Set<string>): string {
  const out = id && !seen.has(id) ? id : newId();
  seen.add(out);
  return out;
}

function migrate(r: Partial<Project>, fallbackGeneral: string): Project {
  const base = createProject(fallbackGeneral);
  const seenIds = new Set<string>();
  const characters = migrateCharacters(r.characters);
  const charIds = new Set(characters.map((c) => c.id));
  const voices = migrateVoices(r.voices).map((v) => (v.characterId && !charIds.has(v.characterId) ? { ...v, characterId: undefined } : v));
  const voiceIds = new Set(voices.map((v) => v.id));
  const prompts = (r.prompts ?? {}) as Partial<Prompts>;
  const media = (r.media ?? {}) as Partial<Project['media']>;
  const kind = media.kind === 'video' || media.kind === 'audio' || media.kind === 'dvd' ? media.kind : null;
  return {
    ...base,
    createdAt: str(r.createdAt, base.createdAt),
    updatedAt: str(r.updatedAt, base.updatedAt),
    media: { path: typeof media.path === 'string' ? media.path : null, kind, ...(typeof media.rel === 'string' && media.rel ? { rel: media.rel } : {}) },
    audio: migrateAudio(r.audio),
    audioResult: migrateAudioResult(r.audioResult),
    asr: migrateAsr(r.asr),
    sourceLanguage: str(r.sourceLanguage, 'auto'),
    detectedLanguage: typeof r.detectedLanguage === 'string' ? r.detectedLanguage : null,
    targetLanguage: str(r.targetLanguage, 'ko'),
    recognitionHints: str(r.recognitionHints),
    prompts: {
      general: typeof prompts.general === 'string' ? prompts.general : fallbackGeneral,
      work: str(prompts.work),
      characters: str(prompts.characters),
      notes: str(prompts.notes),
    },
    lineTypes: sanitizeLineTypes(r.lineTypes),
    glossary: Array.isArray(r.glossary)
      ? r.glossary
          .filter((g) => g && typeof g === 'object')
          .map((g) => ({ source: str(g.source), target: str(g.target) }))
      : [],
    cues: Array.isArray(r.cues)
      ? r.cues
          .filter((c) => c && typeof c === 'object')
          .map((c) => ({
            id: uniqueId(str(c.id), seenIds),
            start: Math.max(0, num(c.start)),
            end: Math.max(0, num(c.start), num(c.end)),
            text: str(c.text),
            tr: str(c.tr),
            ...(typeof c.flag === 'string' && c.flag ? { flag: c.flag } : {}),
            ...(typeof c.lang === 'string' && /^[a-z]{2,3}$/.test(c.lang) ? { lang: c.lang } : {}),
            ...(sanitizeReview(c.review) ? { review: sanitizeReview(c.review) } : {}),
            ...(sanitizeSourceReview(c.srcReview) ? { srcReview: sanitizeSourceReview(c.srcReview) } : {}),
            ...(typeof c.voice === 'string' && voiceIds.has(c.voice) ? { voice: c.voice } : {}),
            ...(c.voiceFlag === 'unsure' || c.voiceFlag === 'mixed' ? { voiceFlag: c.voiceFlag } : {}),
            ...(isEffect(c.effect) ? { effect: c.effect } : {}),
            ...(c.checked === true ? { checked: true as const } : {}),
            ...(typeof c.note === 'string' && c.note.trim() ? { note: c.note.trim().slice(0, 2000) } : {}),
            ...(c.memory === true ? { memory: true as const } : {}),
            ...(isLineKind(c.kind) ? { kind: c.kind } : {}),
            ...(typeof c.heard === 'string' && c.heard ? { heard: c.heard } : {}),
            ...(typeof c.speaker === 'string' && charIds.has(c.speaker) ? { speaker: c.speaker, ...(c.speakerState === 'suggested' ? { speakerState: 'suggested' as const } : {}) } : {}),
          }))
      : [],
    characters,
    voices,
    voiceSettings: migrateVoiceSettings(r.voiceSettings),
    subtitleRules: r.subtitleRules && typeof r.subtitleRules === 'object' ? sanitizeRules(r.subtitleRules, defaultRules(str(r.targetLanguage, 'ko'))) : null,
    translationStyle: isTranslationStyle(r.translationStyle) ? r.translationStyle : 'readable',
    usage: sanitizeReceipts(r.usage),
    spellingSuggestions: sanitizeSpellings(r.spellingSuggestions),
    spellingRules: sanitizeSpellings(r.spellingRules),
    mishearings: sanitizeSpellings(r.mishearings),
    registerNotes: Array.isArray(r.registerNotes) ? r.registerNotes.filter((x): x is string => typeof x === 'string' && !!x.trim()).slice(0, 100) : [],
    autoApplyRules: r.autoApplyRules !== false,
    seriesPath: typeof r.seriesPath === 'string' && r.seriesPath ? r.seriesPath : null,
    fixesAsked: Array.isArray(r.fixesAsked) ? r.fixesAsked.filter((x): x is string => typeof x === 'string' && !!x).slice(-500) : [],
    preview:
      r.preview && typeof r.preview === 'object' && typeof r.preview.key === 'string' && typeof r.preview.path === 'string'
        ? { key: r.preview.key, path: r.preview.path }
        : null,
  };
}

function migrateVoices(v: unknown): Voice[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  return v
    .filter((x) => x && typeof x === 'object' && typeof x.id === 'string' && x.id && !seen.has(x.id) && seen.add(x.id))
    .map((x) => ({ id: x.id as string, label: str(x.label, '?'), name: str(x.name), ...(typeof x.characterId === 'string' ? { characterId: x.characterId } : {}) }));
}

function migrateCharacters(v: unknown): Character[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const kinds = CHARACTER_KINDS.map((k) => k.value) as string[];
  return v
    .filter((x) => x && typeof x === 'object' && typeof x.id === 'string' && x.id && !seen.has(x.id) && seen.add(x.id))
    .map((x) => ({
      id: x.id as string,
      name: str(x.name),
      kind: (kinds.includes(x.kind) ? x.kind : 'dialogue') as CharacterKind,
      color: typeof x.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(x.color) ? x.color : '#FFFFFF',
      bold: x.bold === true,
      italic: x.italic === true,
      position: x.position === 'top' ? 'top' : 'bottom',
      effect: isEffect(x.effect) ? x.effect : 'none',
    }));
}

export function isEffect(v: unknown): v is EffectId {
  return typeof v === 'string' && EFFECTS.some((e) => e.value === v);
}

function migrateVoiceSettings(v: unknown): VoiceSettings {
  const a = (v && typeof v === 'object' ? v : {}) as Partial<VoiceSettings>;
  const n = a.numVoices;
  return {
    numVoices: typeof n === 'number' && Number.isFinite(n) && n >= 1 ? Math.min(30, Math.round(n)) : null,
    threshold: typeof a.threshold === 'number' && Number.isFinite(a.threshold) ? Math.min(0.8, Math.max(0.4, a.threshold)) : 0.6,
  };
}

function migrateAudio(v: unknown): AudioSettings {
  const a = (v && typeof v === 'object' ? v : {}) as Partial<AudioSettings>;
  const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  return {
    dvdTitle: n(a.dvdTitle),
    track: n(a.track),
    channel: a.channel === 'center' ? 'center' : 'mix',
    denoise: a.denoise === 'light' || a.denoise === 'strong' ? a.denoise : 'off',
    bandpass: a.bandpass === true,
    normalize: a.normalize === true,
  };
}

function migrateAsr(v: unknown): AsrSettings {
  const a = (v && typeof v === 'object' ? v : {}) as Partial<AsrSettings>;
  const n = (x: unknown, d: number, lo: number, hi: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d);
  return {
    modelId: typeof a.modelId === 'string' ? a.modelId : null,
    device: typeof a.device === 'string' && /^(auto|cpu|gpu:\d+|cuda:\d+)$/.test(a.device) ? a.device : 'auto',
    beamSize: Math.round(n(a.beamSize, 5, 1, 8)),
    vadThreshold: n(a.vadThreshold, 0.5, 0.2, 0.8),
    multiLanguage: a.multiLanguage === true,
    keepSounds: a.keepSounds === true,
  };
}

function migrateAudioResult(v: unknown): AudioResult | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Partial<AudioResult>;
  if (typeof r.wavPath !== 'string' || typeof r.basePath !== 'string' || typeof r.key !== 'string') return null;
  return { wavPath: r.wavPath, basePath: r.basePath, key: r.key, baseKey: str(r.baseKey), durationMs: num(r.durationMs) };
}
