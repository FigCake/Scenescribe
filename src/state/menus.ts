import * as A from './actions';
import { kindInUse, LINE_KINDS } from '../lib/lineKinds';
import { UI_LANGS } from '../lib/i18n';
import { get } from './store';
import { ensureCommand, type Command } from './commands';

export type MenuItem = { cmd: string } | { sep: true } | { submenu: string; label: string; items: () => MenuItem[] };

export interface MenuDef {
  id: string;
  label: string;
  key: string;
  items: () => MenuItem[];
}

export function rowMenu(): MenuItem[] {
  return [
    { cmd: 'nav.edit' },
    { cmd: 'nav.editTr' },
    { sep: true },
    {
      submenu: 'rowKind',
      label: 'Line Type',
      items: () => [
        { cmd: 'edit.kind.auto' },
        { sep: true },
        ...LINE_KINDS.filter((k) => kindInUse(k.value, get().project.lineTypes)).map((k) => ({ cmd: `edit.kind.${k.value}` })),
      ],
    },
    { cmd: 'sync.lineEarlier' },
    { cmd: 'sync.lineLater' },
    { cmd: 'sync.afterEarlier' },
    { cmd: 'sync.afterLater' },
    { sep: true },
    { cmd: 'edit.relisten' },
    { cmd: 'edit.alternatives' },
    { cmd: 'edit.note' },
    { sep: true },
    { cmd: 'edit.split' },
    { cmd: 'edit.merge' },
    { cmd: 'edit.insert' },
    { cmd: 'edit.musicInfo' },
    { cmd: 'edit.delete' },
  ];
}

export const MENUS: MenuDef[] = [
  {
    id: 'file',
    label: 'File',
    key: 'f',
    items: () => [
      { cmd: 'file.new' },
      { cmd: 'file.open' },
      {
        submenu: 'recent',
        label: 'Recent Projects',
        items: () => [
          ...get().settings.recent.map((path) => ({ cmd: recentCommand(path).id })),
          ...(get().settings.recent.length ? [{ sep: true as const }] : []),
          { cmd: 'file.clearRecent' },
        ],
      },
      { sep: true },
      { cmd: 'file.openMedia' },
      { cmd: 'file.importSrt' },
      { cmd: 'file.seriesHub' },
      { sep: true },
      { cmd: 'file.save' },
      { cmd: 'file.saveAs' },
      { cmd: 'file.compare' },
      { cmd: 'file.backups' },
      { sep: true },
      { cmd: 'file.export' },
      { sep: true },
      { cmd: 'file.quit' },
    ],
  },
  {
    id: 'edit',
    label: 'Edit',
    key: 'e',
    items: () => [
      { cmd: 'edit.undo' },
      { cmd: 'edit.redo' },
      { sep: true },
      { cmd: 'nav.edit' },
      { cmd: 'nav.editTr' },
      { cmd: 'edit.split' },
      { cmd: 'edit.merge' },
      { cmd: 'edit.insert' },
      { cmd: 'edit.delete' },
      { cmd: 'edit.relisten' },
      { cmd: 'edit.alternatives' },
      { cmd: 'edit.note' },
      {
        submenu: 'kind',
        label: 'Line Type',
        items: () => [
          { cmd: 'edit.kind.auto' },
          { sep: true },
          ...LINE_KINDS.filter((k) => kindInUse(k.value, get().project.lineTypes)).map((k) => ({ cmd: `edit.kind.${k.value}` })),
          { sep: true },
          { cmd: 'tools.lineTypes' },
        ],
      },
      { cmd: 'edit.musicInfo' },
      { cmd: 'edit.lyrics' },
      { sep: true },
      { cmd: 'edit.startHere' },
      { cmd: 'edit.endHere' },
      { sep: true },
      { cmd: 'edit.find' },
      { cmd: 'edit.replace' },
      { cmd: 'review.spelling' },
      { cmd: 'review.next' },
      { cmd: 'review.nextNote' },
      { cmd: 'review.check' },
      { cmd: 'review.uncheck' },
    ],
  },
  {
    id: 'view',
    label: 'View',
    key: 'v',
    items: () => [
      { cmd: 'view.step1' },
      { cmd: 'view.step2' },
      { cmd: 'view.step3' },
      { cmd: 'view.step4' },
      { sep: true },
      { cmd: 'view.side' },
      { cmd: 'view.video' },
      { cmd: 'view.nowCue' },
      { cmd: 'view.clock' },
      { cmd: 'view.wave' },
      { sep: true },
      { cmd: 'play.toggle' },
      { cmd: 'play.back' },
      { cmd: 'play.forward' },
      { cmd: 'play.cue' },
      { sep: true },
      {
        submenu: 'theme',
        label: 'Theme',
        items: () => [{ cmd: 'view.theme.system' }, { cmd: 'view.theme.light' }, { cmd: 'view.theme.dark' }],
      },
      {
        submenu: 'order',
        label: 'Main Layout',
        items: () => [{ cmd: 'view.order.srcFirst' }, { cmd: 'view.order.trFirst' }],
      },
      {
        submenu: 'language',
        label: 'Language',
        items: () => UI_LANGS.map((l) => ({ cmd: `view.lang.${l.code}` })),
      },
      { cmd: 'view.onTop' },
    ],
  },
  {
    id: 'tools',
    label: 'Tools',
    key: 't',
    items: () => [
      {
        submenu: 'timing',
        label: 'Timing',
        items: () => [
          { cmd: 'tools.sync' },
          { cmd: 'tools.timing' },
          { sep: true },
          { cmd: 'sync.afterEarlier' },
          { cmd: 'sync.lineEarlier' },
          { cmd: 'sync.lineLater' },
          { cmd: 'sync.afterLater' },
          { sep: true },
          { cmd: 'sync.viewDelay' },
        ],
      },
      { cmd: 'tools.glossary' },
      { cmd: 'tools.workinfo' },
      { sep: true },
      { cmd: 'tools.queue' },
      { cmd: 'tools.shareFixes' },
      {
        submenu: 'reviewResults',
        label: 'Review Results',
        items: () => [{ cmd: 'tools.sourceReview' }, { cmd: 'tools.aiReview' }],
      },
      { cmd: 'tools.receipts' },
      { sep: true },
      { cmd: 'tools.models' },
      { cmd: 'tools.engines' },
      { cmd: 'tools.settings' },
    ],
  },
  {
    id: 'help',
    label: 'Help',
    key: 'h',
    items: () => [{ cmd: 'help.guide' }, { cmd: 'help.shortcuts' }, { cmd: 'help.logs' }, { cmd: 'help.updates' }, { sep: true }, { cmd: 'help.about' }],
  },
];

function recentCommand(path: string): Command {
  const name = path.split(/[\\/]/).pop() ?? path;
  return ensureCommand({ id: `recent:${path}`, label: name, run: () => A.openRecent(path), checked: () => get().path === path });
}
