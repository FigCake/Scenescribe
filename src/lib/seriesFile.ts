import { parseProject, PROJECT_FORMAT, PROJECT_VERSION, type Cue, type Project } from './project';
import { applySpelling, type SourceReview, type Spelling } from './sourceReview';
import { isSeriesFormat, SERIES_FORMAT } from './series';

export const SERIES_FILE_VERSION = 2;

export const SHARED_KEYS = [
  'prompts',
  'characters',
  'glossary',
  'recognitionHints',
  'subtitleRules',
  'targetLanguage',
  'translationStyle',
  'sourceLanguage',
  'asr',
  'spellingRules',
  'mishearings',
  'registerNotes',
  'autoApplyRules',
] as const;

export type SharedKey = (typeof SHARED_KEYS)[number];
export type Shared = Pick<Project, SharedKey>;

export interface Episode {
  file: string;
  title: string;
}

export interface SeriesFile extends Shared {
  title: string;
  episodes: Episode[];
}

export function sharedOf(p: Shared): Shared {
  const out = {} as Record<SharedKey, unknown>;
  for (const k of SHARED_KEYS) out[k] = p[k];
  return out as Shared;
}

export function sharedChanged(a: Project, b: Project): boolean {
  return SHARED_KEYS.some((k) => a[k] !== b[k]);
}

export function serializeSeriesFile(title: string, p: Shared, episodes: Episode[]): string {
  return JSON.stringify({ format: SERIES_FORMAT, version: SERIES_FILE_VERSION, title, savedAt: new Date().toISOString(), ...sharedOf(p), episodes }, null, 2);
}

export function parseSeriesFile(text: string, fallbackGeneral: string): SeriesFile {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("Couldn't read the series file. Check that it is a Scenescribe series file.");
  }
  if (!raw || !isSeriesFormat(raw.format)) throw new Error('Not a Scenescribe series file (.scenescribe-series).');
  const p = parseProject(JSON.stringify({ ...raw, format: PROJECT_FORMAT, version: PROJECT_VERSION, cues: [], voices: [] }), fallbackGeneral);
  const episodes = Array.isArray(raw.episodes)
    ? (raw.episodes as unknown[])
        .filter((e): e is Episode => !!e && typeof e === 'object' && typeof (e as Episode).file === 'string')
        .map((e) => ({ file: e.file, title: typeof e.title === 'string' ? e.title : '' }))
    : [];
  return { ...sharedOf(p), title: typeof raw.title === 'string' ? raw.title : '', episodes };
}

export function withShared(p: Project, s: Shared): Project {
  return { ...p, ...sharedOf({ ...p, ...s } as Project) };
}

function sep(path: string): string {
  return path.includes('\\') && !path.includes('/') ? '\\' : '/';
}

function dirOf(path: string): string {
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return i >= 0 ? path.slice(0, i) : '';
}

function isAbsolute(p: string): boolean {
  return p.startsWith('/') || p.startsWith('\\\\') || /^[A-Za-z]:[\\/]/.test(p);
}

const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase();

export function relativeTo(seriesPath: string, target: string): string {
  const dir = dirOf(seriesPath);
  if (dir && norm(target).startsWith(`${norm(dir)}/`)) return target.slice(dir.length + 1);
  return target;
}

export function resolveFrom(seriesPath: string, file: string): string {
  if (isAbsolute(file)) return file;
  const dir = dirOf(seriesPath);
  const s = sep(seriesPath);
  return dir ? `${dir}${s}${file.replace(/[\\/]/g, s)}` : file;
}

export function addEpisode(list: Episode[], seriesPath: string, projectPath: string, title: string): Episode[] {
  const file = relativeTo(seriesPath, projectPath);
  const key = norm(resolveFrom(seriesPath, file));
  if (list.some((e) => norm(resolveFrom(seriesPath, e.file)) === key)) return list;
  return [...list, { file, title }];
}

export function removeEpisode(list: Episode[], seriesPath: string, projectPath: string): Episode[] {
  const key = norm(projectPath);
  return list.filter((e) => norm(resolveFrom(seriesPath, e.file)) !== key);
}

const split = (s: string) =>
  s
    .split(/[,\n;]/)
    .map((x) => x.trim())
    .filter(Boolean);

export function buildAsrHints(p: Pick<Project, 'recognitionHints' | 'spellingRules' | 'glossary'>, max = 600): string {
  const seen = new Set<string>();
  const out: string[] = [];
  let len = 0;
  for (const x of [...split(p.recognitionHints), ...p.spellingRules.map((s) => s.to), ...p.glossary.map((g) => g.source.trim())]) {
    const k = x.toLowerCase();
    if (!x || seen.has(k)) continue;
    if (len + x.length + 2 > max) break;
    seen.add(k);
    out.push(x);
    len += x.length + 2;
  }
  return out.join(', ');
}

export function applyRules(cues: Cue[], rules: Spelling[]): { cues: Cue[]; lines: number } {
  let lines = 0;
  const next = cues.map((c) => {
    const text = rules.reduce((t, s) => applySpelling(t, s), c.text);
    if (text === c.text) return c;
    lines++;
    return { ...c, text };
  });
  return { cues: lines ? next : cues, lines };
}

export function mishearingSuggestions(cues: Cue[], list: Spelling[]): Map<string, SourceReview> {
  const out = new Map<string, SourceReview>();
  for (const c of cues) {
    let fix = c.text;
    const hit: string[] = [];
    for (const m of list) {
      const next = applySpelling(fix, m);
      if (next !== fix) {
        hit.push(`${m.from} → ${m.to}`);
        fix = next;
      }
    }
    if (hit.length) out.set(c.id, { kind: 'misheard', note: `Fixed this way in an earlier episode: ${hit.join(', ')}`, fix });
  }
  return out;
}

export function phraseDiff(before: string, after: string): Spelling | null {
  const a = before.split(/\s+/).filter(Boolean);
  const b = after.split(/\s+/).filter(Boolean);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  const from = a
    .slice(i, a.length - j)
    .join(' ')
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  const to = b
    .slice(i, b.length - j)
    .join(' ')
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  if (!from || !to || from === to || from.length < 3) return null;
  if (from.split(' ').length > 4 || to.split(' ').length > 4) return null;
  return { from, to };
}
