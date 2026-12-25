import { t } from '../lib/i18n';
import { insertCue } from '../lib/cues';
import { LINE_KINDS, lineKind, musicInfoText, type LineKind } from '../lib/lineKinds';
import { editCues } from './edit';
import { askText, get, set, setStatus } from './store';
import { hasVideo } from './player';

export function setLineKind(kind: LineKind | undefined) {
  const s = get();
  const i = s.selectedCue;
  const c = s.project.cues[i];
  if (!c || c.kind === kind) return;
  editCues('Change line type', (cues) =>
    cues.map((x, k) => {
      if (k !== i) return x;
      const { kind: _k, ...rest } = x;
      return kind ? { ...rest, kind } : rest;
    }),
  );
  const now = selectedKind();
  const name = (k: LineKind) => t(LINE_KINDS.find((x) => x.value === k)!.label);
  if (now) setStatus(`${t('Line')} ${i + 1}: ${kind ? name(kind) : `${t('Automatic')} (${name(now.effective)})`}`, 'ok');
}

export function selectedKind(): { set: LineKind | undefined; effective: LineKind } | null {
  const s = get();
  const c = s.project.cues[s.selectedCue];
  if (!c) return null;
  return { set: c.kind, effective: lineKind(c, s.project.characters, s.project.lineTypes) };
}

export async function insertMusicInfo() {
  const v = await askText(t('Insert Music Info'), 'Enter the artist and title shown when a song plays.', '', 'Artist - Title', t('Insert'));
  const text = v === null ? '' : musicInfoText(v);
  if (!text) return;
  const at = hasVideo() ? get().playerMs : undefined;
  let index = 0;
  editCues('Insert music info', (cues) => {
    const r = insertCue(cues, get().selectedCue, at);
    index = r.index;
    return r.cues.map((c, k) => (k === r.index ? { ...c, text, end: c.start + 3000, kind: 'music' as const } : c));
  });
  set({ selectedCue: index });
  setStatus(`Inserted ${text}`);
}
