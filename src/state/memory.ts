import { buildMemory, memoryMatches } from '../lib/memory';
import { lineKind, translatesKind } from '../lib/lineKinds';
import type { Cue } from '../lib/project';
import { parseProject } from '../lib/project';
import { resolveFrom } from '../lib/seriesFile';
import * as native from '../lib/native';
import { generalDefault, get, setStatus } from './store';
import { editCues } from './edit';
import { uiLocale } from '../lib/format';

function samePath(a: string, b: string): boolean {
  const n = (s: string) => s.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  return n(a) === n(b);
}

async function collectPairs(): Promise<{ pairs: { text: string; tr: string }[]; episodes: number }> {
  const { project, series, path } = get();
  const pairs = project.cues.filter((c) => !c.memory && c.tr.trim() && c.tr.trim() !== c.text.trim()).map((c) => ({ text: c.text, tr: c.tr }));
  let episodes = 0;
  if (series) {
    for (const e of series.episodes) {
      const file = resolveFrom(series.path, e.file);
      if (path && samePath(file, path)) continue;
      try {
        const p = parseProject((await native.readTextFile(file)).text, generalDefault(get().settings));
        for (const c of p.cues) if (!c.memory && c.tr.trim() && c.tr.trim() !== c.text.trim()) pairs.push({ text: c.text, tr: c.tr });
        episodes++;
      } catch {
      }
    }
  }
  return { pairs, episodes };
}

export async function fillFromMemory() {
  if (get().job) return;
  const { pairs, episodes } = await collectPairs();
  const memory = buildMemory(pairs);
  const found = memoryMatches(get().project.cues, memory);
  const from = episodes ? ` (this project and ${episodes} other episode${episodes === 1 ? '' : 's'})` : ' (this project)';
  if (!found.size) {
    setStatus(`No untranslated lines match earlier translations${from}.`, 'info');
    return;
  }
  const { characters, lineTypes } = get().project;
  const skip = (c: Cue) => !translatesKind(lineKind(c, characters, lineTypes), lineTypes);
  let filled = 0;
  editCues('Fill from memory', (cues) =>
    cues.map((c) => {
      if (!found.has(c.id) || c.tr.trim() || skip(c)) return c;
      filled++;
      return { ...c, tr: found.get(c.id)!, memory: true as const };
    }),
  );
  setStatus(`Filled ${filled.toLocaleString(uiLocale())} lines from memory${from}. They're marked Memory; check them in context.`, 'ok');
}
