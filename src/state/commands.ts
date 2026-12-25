import { commitPending } from './pendingEdit';
import * as A from './actions';
import * as native from '../lib/native';
import * as P from './player';
import * as E from './edit';
import * as Ch from './characters';
import * as X from './exportSubs';
import * as F from './find';
import * as Q from './queue';
import * as SL from './seriesLink';
import { openReceipts } from './receipt';
import { askAlternatives, canAskAlternatives } from './alternatives';
import * as LR from './lineReview';
import * as N from './notes';
import * as Sy from './sync';
import * as LK from './lineKinds';
import * as Ly from './lyrics';
import { LINE_KINDS } from '../lib/lineKinds';
import { setUiLang, t, UI_LANGS, type UiLang } from '../lib/i18n';
import { nextProblem } from './review';
import { checkSpelling } from './spelling';
import { compareWithFileDialog } from './compare';
import { checkForUpdates } from './update';
import { alertError, ask, get, set, STEPS, updateLayout, updateSettings, type Step, type Theme } from './store';
import { eventMatches, formatShortcut, IS_MAC, isTextTarget } from './shortcuts';

const PAGE_LINES = 10;

export interface Command {
  id: string;
  label: string;
  prefix?: string;
  raw?: boolean;
  shortcut?: string;
  run: () => unknown;
  enabled?: () => boolean;
  checked?: () => boolean;
  later?: boolean;
  notInText?: boolean;
  hidden?: boolean;
  whyDisabled?: () => string;
}

const whyLine = () => (get().job || get().flow ? 'Wait for the current task to finish.' : 'Select a line first.');
const WHY_AUDIO = () => (get().job || get().flow ? 'Wait for the current task to finish.' : 'Extract the audio first (step 1 → Extract Audio).');
const WHY_VIDEO = () => 'Make a preview video first (the button on the video panel).';
const WHY_LINES = () => (get().job || get().flow ? 'Wait for the current task to finish.' : 'There are no subtitles yet: transcribe or import some first.');
const WHY_BUSY = () => 'Wait for the current task to finish.';
const WHY_NO_LINES = () => 'There are no subtitles yet: transcribe or import some first.';
const WHY_VIDEO_PANEL = () => 'Show the video panel first (View → Video).';

export function disabledReason(c: Command): string | undefined {
  if (c.later) return 'Coming soon';
  return isEnabled(c) ? undefined : c.whyDisabled?.();
}

const s = () => get().settings;

function stepCmd(step: Step): Command {
  const info = STEPS.find((x) => x.id === step)!;
  return {
    id: `view.step${step}`,
    prefix: `${step}. `,
    label: info.label,
    shortcut: `Mod+${step}`,
    run: () => updateLayout({ step, sideOpen: true }),
    checked: () => s().layout.step === step,
  };
}

function themeCmd(theme: Theme, label: string): Command {
  return {
    id: `view.theme.${theme}`,
    label,
    run: () => updateSettings((x) => ({ ...x, theme })),
    checked: () => s().theme === theme,
  };
}

function orderCmd(trFirst: boolean, label: string): Command {
  return {
    id: `view.order.${trFirst ? 'trFirst' : 'srcFirst'}`,
    label,
    run: () => updateSettings((x) => ({ ...x, trFirst })),
    checked: () => s().trFirst === trFirst,
  };
}

function langCmd(code: UiLang, name: string): Command {
  return {
    id: `view.lang.${code}`,
    label: name,
    raw: true,
    run: () => setLanguage(code),
    checked: () => (s().language ?? 'en') === code,
  };
}

export function commandLabel(c: Command): string {
  return `${c.prefix ?? ''}${c.raw ? c.label : t(c.label)}`;
}

export function setLanguage(code: UiLang) {
  setUiLang(code);
  updateSettings((x) => ({ ...x, language: code }));
}

const hasCues = () => get().project.cues.length > 0 && !get().job;

export const COMMANDS: Command[] = [
  { id: 'file.new', label: 'New Project', shortcut: 'Mod+N', run: A.newProject },
  { id: 'file.open', label: 'Open Project…', shortcut: 'Mod+O', run: A.openProjectDialog },
  { id: 'file.openMedia', label: 'Open Video or Audio…', shortcut: 'Mod+Shift+O', run: A.openMediaDialog },
  { id: 'file.importSrt', label: 'Import Source Subtitles…', shortcut: 'Mod+I', run: A.importSubtitlesDialog },
  { id: 'file.save', label: 'Save', shortcut: 'Mod+S', run: A.save },
  { id: 'file.saveAs', label: 'Save As…', shortcut: 'Mod+Shift+S', run: A.saveAs },
  { id: 'file.clearRecent', label: 'Clear List', run: A.clearRecent, enabled: () => s().recent.length > 0, whyDisabled: () => 'There are no recent projects.' },
  { id: 'file.seriesHub', label: 'Series…', run: () => SL.openSeriesHub() },
  { id: 'file.export', label: 'Export…', shortcut: 'Mod+E', run: () => X.openExport(), enabled: hasCues, whyDisabled: WHY_LINES },
  { id: 'file.compare', label: 'Compare with Subtitle File…', run: () => compareWithFileDialog(), enabled: () => get().project.cues.length > 0 && !get().job, whyDisabled: WHY_LINES },
  { id: 'file.backups', label: 'Restore Backup…', run: A.openBackups, enabled: () => !!get().path, whyDisabled: () => 'Save the project first: backups are made each time you save.' },
  { id: 'file.quit', label: 'Exit', shortcut: IS_MAC ? 'Mod+Q' : 'Alt+F4', run: A.quit },

  { id: 'edit.undo', label: 'Undo', shortcut: 'Mod+Z', run: E.undo, enabled: E.canUndo, notInText: true, whyDisabled: () => 'Nothing to undo.' },
  { id: 'edit.redo', label: 'Redo', shortcut: IS_MAC ? 'Mod+Shift+Z' : 'Mod+Y', run: E.redo, enabled: E.canRedo, notInText: true, whyDisabled: () => 'Nothing to redo.' },
  { id: 'edit.split', label: 'Split Line', shortcut: 'Mod+K', run: () => E.split(), enabled: E.canEditRow, notInText: true },
  {
    id: 'edit.relisten',
    label: 'Re-transcribe…',
    shortcut: 'Mod+Shift+L',
    run: () => set({ modal: 'relisten' }),
    enabled: () => E.canEditRow() && !!get().project.audioResult && !get().job,
    notInText: true,
    whyDisabled: () => (E.canEditRow() ? WHY_AUDIO() : whyLine()),
  },
  { id: 'edit.alternatives', label: 'Other Translations…', shortcut: 'Mod+Shift+A', run: () => void askAlternatives(), enabled: canAskAlternatives, notInText: true, whyDisabled: () => (get().job ? 'Wait for the current task to finish.' : E.canEditRow() ? 'This line has no source text.' : 'Select a line first.') },
  { id: 'edit.merge', label: 'Merge with Next', shortcut: 'Mod+J', run: E.mergeNext, enabled: E.canEditRow, notInText: true },
  { id: 'edit.insert', label: 'Insert Line', shortcut: 'Mod+Enter', run: () => E.insert(P.hasVideo() ? get().playerMs : undefined), notInText: true },
  { id: 'edit.delete', label: 'Delete Line', shortcut: 'Mod+Delete', run: E.remove, enabled: E.canEditRow, notInText: true },
  {
    id: 'edit.kind.auto',
    label: 'Automatic',
    run: () => LK.setLineKind(undefined),
    checked: () => LK.selectedKind()?.set === undefined && !!LK.selectedKind(),
    enabled: () => E.canEditRow(),
    whyDisabled: whyLine,
  },
  ...LINE_KINDS.map(
    (k): Command => ({
      id: `edit.kind.${k.value}`,
      label: k.label,
      run: () => LK.setLineKind(k.value),
      checked: () => LK.selectedKind()?.set === k.value,
      enabled: () => E.canEditRow(),
      whyDisabled: whyLine,
    }),
  ),
  { id: 'edit.lyrics', label: 'Transcribe Song Lyrics…', run: () => void Ly.transcribeLyrics(), enabled: () => !get().job && !get().flow && !!get().project.audioResult, whyDisabled: WHY_AUDIO },
  { id: 'tools.lineTypes', label: 'Line Type Settings…', run: () => set({ modal: 'lineTypes' }) },
  {
    id: 'edit.lineMenu',
    label: 'Line Menu',
    shortcut: 'Shift+F10',
    notInText: true,
    run: () => {
      const row = document.querySelector<HTMLElement>('.cue-row.selected');
      if (!row) return;
      const r = row.getBoundingClientRect();
      set({ rowMenu: { x: r.left + 60, y: Math.max(4, Math.min(r.bottom, window.innerHeight - 440)) } });
    },
    enabled: () => E.canEditRow(),
  },
  { id: 'edit.musicInfo', label: 'Insert Music Info…', run: () => void LK.insertMusicInfo(), enabled: () => !get().job && !get().flow, whyDisabled: WHY_BUSY },
  { id: 'edit.startHere', label: 'Set Start to Playhead', shortcut: 'Alt+[', run: () => E.timeToPlayer('start'), enabled: () => E.canEditRow() && P.hasVideo(), notInText: true, whyDisabled: () => (E.canEditRow() ? WHY_VIDEO() : whyLine()) },
  { id: 'edit.endHere', label: 'Set End to Playhead', shortcut: 'Alt+]', run: () => E.timeToPlayer('end'), enabled: () => E.canEditRow() && P.hasVideo(), notInText: true, whyDisabled: () => (E.canEditRow() ? WHY_VIDEO() : whyLine()) },
  { id: 'speaker.0', label: 'Speaker 0', shortcut: '0', run: () => Ch.speakerKey(0), enabled: () => E.canEditRow(), notInText: true, hidden: true },
  { id: 'speaker.1', label: 'Speaker 1', shortcut: '1', run: () => Ch.speakerKey(1), enabled: () => E.canEditRow(), notInText: true, hidden: true },
  { id: 'speaker.2', label: 'Speaker 2', shortcut: '2', run: () => Ch.speakerKey(2), enabled: () => E.canEditRow(), notInText: true, hidden: true },
  { id: 'speaker.3', label: 'Speaker 3', shortcut: '3', run: () => Ch.speakerKey(3), enabled: () => E.canEditRow(), notInText: true, hidden: true },
  { id: 'speaker.4', label: 'Speaker 4', shortcut: '4', run: () => Ch.speakerKey(4), enabled: () => E.canEditRow(), notInText: true, hidden: true },
  { id: 'speaker.5', label: 'Speaker 5', shortcut: '5', run: () => Ch.speakerKey(5), enabled: () => E.canEditRow(), notInText: true, hidden: true },
  { id: 'speaker.6', label: 'Speaker 6', shortcut: '6', run: () => Ch.speakerKey(6), enabled: () => E.canEditRow(), notInText: true, hidden: true },
  { id: 'speaker.7', label: 'Speaker 7', shortcut: '7', run: () => Ch.speakerKey(7), enabled: () => E.canEditRow(), notInText: true, hidden: true },
  { id: 'speaker.8', label: 'Speaker 8', shortcut: '8', run: () => Ch.speakerKey(8), enabled: () => E.canEditRow(), notInText: true, hidden: true },
  { id: 'speaker.9', label: 'Speaker 9', shortcut: '9', run: () => Ch.speakerKey(9), enabled: () => E.canEditRow(), notInText: true, hidden: true },
  { id: 'nav.up', label: 'Previous Line', shortcut: 'ArrowUp', run: () => E.move(-1), notInText: true, hidden: true },
  { id: 'nav.down', label: 'Next Line', shortcut: 'ArrowDown', run: () => E.move(1), notInText: true, hidden: true },
  { id: 'nav.pageUp', label: 'Previous Page', shortcut: 'PageUp', run: () => E.move(-PAGE_LINES), notInText: true, hidden: true },
  { id: 'nav.pageDown', label: 'Next Page', shortcut: 'PageDown', run: () => E.move(PAGE_LINES), notInText: true, hidden: true },
  { id: 'nav.first', label: 'First Line', shortcut: 'Mod+Home', run: () => E.move(-Infinity), notInText: true, hidden: true },
  { id: 'nav.last', label: 'Last Line', shortcut: 'Mod+End', run: () => E.move(Infinity), notInText: true, hidden: true },
  { id: 'nav.edit', label: 'Edit Source', shortcut: 'Enter', run: () => set({ editing: { index: get().selectedCue, field: 'text' } }), enabled: E.canEditRow, notInText: true },
  { id: 'nav.editTr', label: 'Edit Translation', shortcut: 'Shift+Enter', run: () => set({ editing: { index: get().selectedCue, field: 'tr' } }), enabled: E.canEditRow, notInText: true },
  { id: 'edit.find', label: 'Find', shortcut: 'Mod+F', run: () => F.openFind(false), enabled: () => get().project.cues.length > 0, whyDisabled: WHY_NO_LINES },
  { id: 'edit.replace', label: 'Replace', shortcut: IS_MAC ? 'Mod+Alt+F' : 'Mod+H', run: () => F.openFind(true), enabled: () => get().project.cues.length > 0 && !get().job, whyDisabled: WHY_LINES },
  { id: 'review.spelling', label: 'Check Spelling', run: () => checkSpelling(), enabled: () => get().project.cues.some((c) => c.tr.trim()) && !get().job, whyDisabled: () => (get().job ? WHY_BUSY() : 'There are no translated lines yet.') },
  { id: 'review.next', label: 'Next Issue', shortcut: 'F8', run: () => nextProblem(), enabled: () => get().project.cues.length > 0, whyDisabled: WHY_NO_LINES },
  { id: 'edit.note', label: 'Line Note…', shortcut: 'Mod+Shift+N', run: () => void N.editNote(), enabled: E.canEditRow, notInText: true },
  { id: 'review.nextNote', label: 'Next Note', shortcut: 'F7', run: N.nextNote, enabled: () => get().project.cues.length > 0, whyDisabled: WHY_NO_LINES },
  { id: 'review.check', label: 'Check and Next', shortcut: 'F9', run: LR.checkAndNext, enabled: E.canEditRow },
  { id: 'review.uncheck', label: 'Uncheck', shortcut: 'Shift+F9', run: LR.uncheck, enabled: () => E.canEditRow() && !!get().project.cues[get().selectedCue]?.checked, whyDisabled: () => (E.canEditRow() ? 'This line is not checked.' : whyLine()) },
  { id: 'edit.findNext', label: 'Find Next', shortcut: 'F3', run: () => F.step(1), enabled: () => !!get().find, hidden: true },
  { id: 'edit.findPrev', label: 'Find Previous', shortcut: 'Shift+F3', run: () => F.step(-1), enabled: () => !!get().find, hidden: true },

  stepCmd(1),
  stepCmd(2),
  stepCmd(3),
  stepCmd(4),
  {
    id: 'view.side',
    label: 'Side Panel',
    shortcut: 'Mod+B',
    run: () => updateLayout({ sideOpen: !s().layout.sideOpen }),
    checked: () => s().layout.sideOpen,
  },
  {
    id: 'view.video',
    label: 'Video Panel',
    shortcut: 'Mod+Shift+M',
    run: () => updateLayout({ videoOpen: !s().layout.videoOpen }),
    checked: () => s().layout.videoOpen,
  },
  {
    id: 'view.nowCue',
    label: 'Line Preview',
    run: () => updateLayout({ nowCueOpen: !s().layout.nowCueOpen }),
    checked: () => s().layout.nowCueOpen,
    enabled: () => s().layout.videoOpen,
    whyDisabled: WHY_VIDEO_PANEL,
  },
  {
    id: 'view.clock',
    label: 'Time Display',
    run: () => updateLayout({ clockOpen: !s().layout.clockOpen }),
    checked: () => s().layout.clockOpen,
    enabled: () => s().layout.videoOpen,
    whyDisabled: WHY_VIDEO_PANEL,
  },
  {
    id: 'view.wave',
    label: 'Waveform',
    shortcut: 'Mod+Shift+W',
    run: () => updateLayout({ waveOpen: !s().layout.waveOpen }),
    checked: () => s().layout.waveOpen,
  },
  { id: 'play.toggle', label: 'Play / Pause', shortcut: 'Mod+Space', run: () => P.togglePlay(), enabled: () => P.hasVideo(), whyDisabled: WHY_VIDEO },
  { id: 'play.back', label: 'Back 3 s', shortcut: 'Mod+ArrowLeft', run: () => P.seekTo(get().playerMs - 3000), enabled: () => P.hasVideo(), whyDisabled: WHY_VIDEO },
  { id: 'play.forward', label: 'Forward 3 s', shortcut: 'Mod+ArrowRight', run: () => P.seekTo(get().playerMs + 3000), enabled: () => P.hasVideo(), whyDisabled: WHY_VIDEO },
  {
    id: 'play.cue',
    label: 'Play Line',
    shortcut: 'Mod+R',
    run: () => P.playCue(get().selectedCue),
    enabled: () => P.hasVideo() && get().selectedCue >= 0,
    whyDisabled: () => (P.hasVideo() ? 'Select a line first.' : WHY_VIDEO()),
  },
  ...UI_LANGS.map((l) => langCmd(l.code, l.name)),
  themeCmd('system', 'System'),
  themeCmd('light', 'Light'),
  themeCmd('dark', 'Dark'),
  orderCmd(false, 'Source | Translation'),
  orderCmd(true, 'Translation | Source'),
  {
    id: 'view.onTop',
    label: 'Always on Top',
    shortcut: 'Mod+Shift+T',
    run: A.toggleAlwaysOnTop,
    checked: () => s().alwaysOnTop,
  },

  { id: 'sync.afterEarlier', label: 'Move Lines from Here Earlier', shortcut: 'Alt+Shift+ArrowLeft', run: () => Sy.nudge('after', -1), enabled: Sy.canNudge, notInText: true, whyDisabled: whyLine },
  { id: 'sync.lineEarlier', label: 'Move Line Earlier', shortcut: 'Alt+ArrowLeft', run: () => Sy.nudge('line', -1), enabled: Sy.canNudge, notInText: true, whyDisabled: whyLine },
  { id: 'sync.lineLater', label: 'Move Line Later', shortcut: 'Alt+ArrowRight', run: () => Sy.nudge('line', 1), enabled: Sy.canNudge, notInText: true, whyDisabled: whyLine },
  { id: 'sync.afterLater', label: 'Move Lines from Here Later', shortcut: 'Alt+Shift+ArrowRight', run: () => Sy.nudge('after', 1), enabled: Sy.canNudge, notInText: true, whyDisabled: whyLine },
  {
    id: 'sync.viewDelay',
    label: 'Subtitle Sync (View Only)',
    run: () => Sy.openViewDelay(!get().viewDelayOpen),
    checked: () => get().viewDelayOpen,
    enabled: () => P.hasVideo(),
    whyDisabled: WHY_VIDEO,
  },
  { id: 'tools.sync', label: 'Sync Adjustment…', run: () => set({ modal: 'sync' }), enabled: () => get().project.cues.length > 0 && !get().job && !get().flow, whyDisabled: WHY_LINES },
  { id: 'tools.queue', label: 'Batch Queue…', run: () => void Q.openQueue() },
  {
    id: 'tools.shareFixes',
    label: 'Share My Fixes…',
    run: () => void Q.offerFixes({ manual: true }),
    enabled: () => get().queue.items.length > 0 && (!get().queue.running || !!get().queue.paused) && get().project.cues.some((c) => c.heard !== undefined),
    whyDisabled: () => 'Transcribe episodes with the Batch Queue first.',
  },
  { id: 'tools.sourceReview', label: 'Source Review Results…', run: () => set({ modal: 'sourceReview' }), enabled: () => get().project.spellingSuggestions.length > 0 || get().project.cues.some((c) => c.srcReview), whyDisabled: () => 'Run Source Review first (step 1 → Source Review).' },
  { id: 'tools.aiReview', label: 'AI Review Results…', run: () => set({ modal: 'aiReview' }), enabled: () => get().project.cues.some((c) => c.review), whyDisabled: () => 'Run AI Review first (step 4 → AI Review).' },
  { id: 'tools.receipts', label: 'AI Usage…', run: () => openReceipts() },
  { id: 'tools.timing', label: 'Timing Cleanup…', run: () => set({ modal: 'timing' }), enabled: () => get().project.cues.length > 0 && !get().job, whyDisabled: WHY_LINES },
  { id: 'tools.glossary', label: 'Glossary…', run: () => set({ modal: 'glossary' }) },
  { id: 'tools.workinfo', label: 'Find Reference Info…', run: () => set({ modal: 'workinfo' }), enabled: () => !get().job, whyDisabled: WHY_BUSY },
  { id: 'tools.models', label: 'Speech Models…', run: () => set({ modal: 'models' }) },
  { id: 'tools.engines', label: 'Translation Engines…', run: () => set({ modal: 'engine' }) },
  { id: 'tools.settings', label: 'Settings…', shortcut: 'Mod+,', run: () => set({ modal: 'settings' }) },

  { id: 'help.shortcuts', label: 'Keyboard Shortcuts', shortcut: 'F1', run: () => showShortcuts() },
  { id: 'help.updates', label: 'Check for Updates…', run: () => checkForUpdates() },
  { id: 'help.guide', label: 'Getting Started', run: () => updateSettings((x) => ({ ...x, seenGuide: false })) },
  { id: 'help.logs', label: 'Show Log Folder', run: () => native.openLogFolder().catch((e) => alertError("Couldn't Open Log Folder", e)) },
  { id: 'help.about', label: 'About Scenescribe', run: () => showAbout() },
];

for (const c of COMMANDS) if (!c.whyDisabled && c.enabled === E.canEditRow) c.whyDisabled = whyLine;

const byId = new Map(COMMANDS.map((c) => [c.id, c]));
export function command(id: string): Command {
  const c = byId.get(id);
  if (!c) throw new Error(`unknown command ${id}`);
  return c;
}

export function ensureCommand(c: Command): Command {
  const known = byId.get(c.id);
  if (known) return known;
  byId.set(c.id, c);
  return c;
}

export function isEnabled(c: Command): boolean {
  return c.enabled ? c.enabled() : true;
}

export function runCommand(c: Command) {
  if (!/^(play|view)\./.test(c.id)) commitPending();
  void c.run();
}

export function handleKeydown(e: KeyboardEvent): boolean {
  if (get().dialog || get().modal) return false;
  const inText = isTextTarget(e.target);
  for (const c of COMMANDS) {
    if (!c.shortcut || c.shortcut === 'Alt+F4') continue;
    if (!eventMatches(e, c.shortcut)) continue;
    if (c.notInText && (inText || (e.key === 'Enter' && e.target instanceof HTMLButtonElement))) return false;
    if (!isEnabled(c)) return false;
    e.preventDefault();
    set({ openMenu: null });
    runCommand(c);
    return true;
  }
  return false;
}

async function showShortcuts() {
  const rows = COMMANDS.filter((c) => c.shortcut && !c.hidden).map((c) => `${formatShortcut(c.shortcut!).padEnd(14)} ${commandLabel(c)}${c.later ? '  (coming soon)' : ''}`);
  rows.push(
    '',
    `${'< >'.padEnd(14)} ${t('Subtitle Sync (View Only)')} (click the video first)`,
    `${'Right-click'.padEnd(14)} Video: ${t('Subtitle Sync (View Only)')} · Table: line menu`,
    `${'Drag'.padEnd(14)} ${t('Waveform')}: move a line (Shift: and all after), edges: start/end`,
  );
  await ask({
    title: 'Keyboard Shortcuts',
    message: 'Hold Alt and press the underlined letter (F, E, V, T, H) to open a menu.',
    detail: rows.join('\n'),
    buttons: [{ label: 'Close', value: 'ok', kind: 'primary' }],
    cancelValue: 'ok',
  });
}

async function showAbout() {
  const version = await native.appVersion().catch(() => '');
  const answer = await ask({
    title: 'Scenescribe — AI Subtitling Studio',
    message: 'Transcribe, translate, review, and export subtitles (.srt, .ass).',
    detail: `Version ${version}
Copyright 2026 Scenescribe. Licensed under the PolyForm Noncommercial License 1.0.0: free for non-commercial use; commercial use needs a separate license from Scenescribe.
Scenescribe collects no data. What is sent to AI services, and when, is explained under Privacy.
Licenses for bundled open-source software (FFmpeg, whisper.cpp, sherpa-onnx, and others) are listed under Open-Source Notices.`,
    buttons: [
      { label: 'License', value: 'license' },
      { label: 'Privacy', value: 'privacy' },
      { label: 'Open-Source Notices', value: 'notices' },
      { label: 'Close', value: 'ok', kind: 'primary' },
    ],
    cancelValue: 'ok',
  });
  if (answer === 'notices' || answer === 'license' || answer === 'privacy') set({ modal: answer });
}
