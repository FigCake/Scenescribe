import { t } from '../lib/i18n';
import * as native from '../lib/native';
import { MIN_CUE_MS, sortCues } from '../lib/cues';
import { lyricLine } from '../lib/lineKinds';
import { newId, type Cue } from '../lib/project';
import { gapAround } from '../lib/syncMath';
import { formatClockTime, parseRange } from '../lib/timecode';
import { editCues } from './edit';
import { runJob } from './jobs';
import { hasVideo } from './player';
import { clipArgs, mainLanguage, prepareClip } from './relisten';
import { alertError, askText, get, set, setStatus } from './store';

const LYRICS_VAD = 0.2;
const LYRICS_MAX_MS = 15 * 60_000;

export async function transcribeLyrics() {
  const s = get();
  if (s.job || s.flow) return;
  const p = s.project;
  const at = hasVideo() ? s.playerMs : (p.cues[s.selectedCue]?.end ?? 0);
  const [a0, b0] = gapAround(p.cues, at, p.audioResult?.durationMs ?? 0);
  const text = await askText(
    t('Transcribe Song Lyrics'),
    'Range with a song and no dialogue (start - end). Each sung line becomes a song line (♪ … ♪) that is translated as lyrics.',
    `${formatClockTime(a0)} - ${formatClockTime(b0)}`,
    '0:12:30.0 - 0:15:02.5',
    t('Transcribe'),
  );
  if (text === null) return;
  const range = parseRange(text);
  if (!range || range[1] - range[0] < 1000) {
    await alertError('Check the Range', new Error('Enter the start and end as h:mm:ss.s - h:mm:ss.s (at least 1 second).'));
    return;
  }
  if (range[1] - range[0] > LYRICS_MAX_MS) {
    await alertError('Check the Range', new Error('The range is longer than 15 minutes. Transcribe one song at a time.'));
    return;
  }
  const [a, b] = range;
  const prep = await prepareClip(null, b - a);
  if (!prep) return;
  const language = mainLanguage() ?? 'auto';
  await runJob(
    { kind: 'transcribe', label: 'Transcribe Song Lyrics', stage: 'transcribe', errorTitle: 'Lyrics Transcription Failed', onCancel: () => 'Lyrics transcription stopped.' },
    async (run) => {
      const r = await native.transcribeClip(run.job.id, { ...clipArgs(prep, language), vadThreshold: LYRICS_VAD, keepSounds: false }, a, b);
      const pieces = r.segments?.length ? r.segments : [{ start: a, end: b, text: r.text }];
      const added: Cue[] = pieces
        .map((x) => ({ start: Math.max(a, x.start), end: Math.min(b, Math.max(x.end, x.start + MIN_CUE_MS)), text: lyricLine(x.text) }))
        .filter((x) => x.text && x.end > x.start)
        .map((x) => ({ id: newId(), start: x.start, end: x.end, text: x.text, tr: '', kind: 'song' as const }));
      if (!added.length) {
        setStatus('No lyrics were recognized in this range.', 'warn');
        return;
      }
      const before = get().project.cues;
      const overlaps = added.filter((x) => before.some((c) => c.start < x.end && x.start < c.end)).length;
      editCues('Transcribe song lyrics', (cues) => sortCues([...cues, ...added]));
      const first = get().project.cues.findIndex((c) => c.id === added[0].id);
      set({ selectedCue: first });
      setStatus(
        overlaps
          ? `Added ${added.length} song lines (♪); ${overlaps} overlap existing lines — check them or undo with Ctrl+Z.`
          : `Added ${added.length} song lines (♪). They are translated as lyrics. Undo with Ctrl+Z.`,
        overlaps ? 'warn' : 'ok',
      );
    },
  );
}
