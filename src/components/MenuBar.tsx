import { useEffect, useRef, useState } from 'react';
import { command, commandLabel, disabledReason, isEnabled, runCommand } from '../state/commands';
import { MENUS, type MenuItem } from '../state/menus';
import { formatShortcut } from '../state/shortcuts';
import { t, uiLang, type UiLang } from '../lib/i18n';
import { set, setStatus, useStore } from '../state/store';
import { baseName, mediaTitle } from '../lib/paths';
import { languageColors } from '../lib/langColors';
import { whisperLanguageName } from '../lib/languages';
import { SubMenuPanel } from './menuPlace';

type Entry = { kind: 'cmd'; id: string } | { kind: 'sub'; item: Extract<MenuItem, { submenu: string }> };

function entries(items: MenuItem[]): (Entry | null)[] {
  return items.map((it) => ('sep' in it ? null : 'cmd' in it ? { kind: 'cmd', id: it.cmd } : { kind: 'sub', item: it }));
}

export function MenuBar() {
  const openMenu = useStore((s) => s.openMenu);
  useStore((s) => s.settings);
  const path = useStore((s) => s.path);
  const dirty = useStore((s) => s.dirty);
  const mediaPath = useStore((s) => s.project.media.path);
  const mediaKind = useStore((s) => s.project.media.kind);
  const series = useStore((s) => s.series);
  const exported = useStore((s) => s.exportedRevision === s.revision);
  const lang = useStore((s) => (s.project.sourceLanguage !== 'auto' ? s.project.sourceLanguage : s.project.detectedLanguage));
  const colors = languageColors(lang);
  const [active, setActive] = useState(-1);
  const [subOpen, setSubOpen] = useState<string | null>(null);
  const [subActive, setSubActive] = useState(-1);
  const [altHeld, setAltHeld] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    for (const el of barRef.current?.querySelectorAll('.dropdown > .item.active') ?? []) el.scrollIntoView?.({ block: 'nearest' });
  }, [active, subActive, openMenu, subOpen]);

  const menu = MENUS.find((m) => m.id === openMenu) ?? null;
  const list = menu ? entries(menu.items()) : [];
  const sub = subOpen ? (list.find((e) => e?.kind === 'sub' && e.item.submenu === subOpen) as Extract<Entry, { kind: 'sub' }> | undefined) : undefined;
  const subList = sub ? entries(sub.item.items()) : [];

  const close = () => {
    set({ openMenu: null });
    setActive(-1);
    setSubOpen(null);
    setSubActive(-1);
  };

  const open = (id: string, firstItem = false) => {
    set({ openMenu: id });
    setSubOpen(null);
    setSubActive(-1);
    if (firstItem) {
      const m = MENUS.find((x) => x.id === id)!;
      const l = entries(m.items());
      setActive(l.findIndex((e) => e !== null));
    } else setActive(-1);
  };

  const runEntry = (e: Entry | null) => {
    if (!e) return;
    if (e.kind === 'sub') {
      setSubOpen(e.item.submenu);
      setSubActive(entries(e.item.items()).findIndex((x) => x !== null));
      return;
    }
    const c = command(e.id);
    if (!isEnabled(c)) {
      const why = disabledReason(c);
      if (why) setStatus(why, 'info');
      return;
    }
    close();
    runCommand(c);
  };

  useEffect(() => {
    if (!openMenu) return;
    const onDown = (ev: MouseEvent) => {
      if (!barRef.current?.contains(ev.target as Node)) close();
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [openMenu]);

  useEffect(() => {
    const step = (l: (Entry | null)[], from: number, dir: 1 | -1) => {
      if (!l.length) return -1;
      let i = from;
      for (let n = 0; n < l.length; n++) {
        i = (i + dir + l.length) % l.length;
        if (l[i]) return i;
      }
      return -1;
    };
    const onKey = (ev: KeyboardEvent) => {
      if (useStore.getState().dialog) return;
      if (ev.key === 'Alt') setAltHeld(ev.type === 'keydown');
      if (ev.type !== 'keydown') return;
      if (ev.altKey && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey) {
        const letter = ev.key.length === 1 && /[a-z]/i.test(ev.key) ? ev.key.toLowerCase() : ev.code.startsWith('Key') ? ev.code.slice(3).toLowerCase() : '';
        const m = letter ? MENUS.find((x) => accessKeyOf(x) === letter) : undefined;
        if (m) {
          ev.preventDefault();
          open(m.id, true);
          return;
        }
      }
      if (!openMenu) return;
      const idx = MENUS.findIndex((m) => m.id === openMenu);
      const inSub = subOpen !== null;
      switch (ev.key) {
        case 'Escape':
          ev.preventDefault();
          if (inSub) {
            setSubOpen(null);
            setSubActive(-1);
          } else close();
          break;
        case 'ArrowDown':
          ev.preventDefault();
          if (inSub) setSubActive((a) => step(subList, a, 1));
          else setActive((a) => step(list, a, 1));
          break;
        case 'ArrowUp':
          ev.preventDefault();
          if (inSub) setSubActive((a) => step(subList, a, -1));
          else setActive((a) => step(list, a, -1));
          break;
        case 'ArrowRight': {
          ev.preventDefault();
          const cur = list[active];
          if (!inSub && cur?.kind === 'sub') runEntry(cur);
          else open(MENUS[(idx + 1) % MENUS.length].id, true);
          break;
        }
        case 'ArrowLeft':
          ev.preventDefault();
          if (inSub) {
            setSubOpen(null);
            setSubActive(-1);
          } else open(MENUS[(idx - 1 + MENUS.length) % MENUS.length].id, true);
          break;
        case 'Enter':
        case ' ':
          ev.preventDefault();
          runEntry(inSub ? subList[subActive] : list[active]);
          break;
      }
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    const onBlur = () => setAltHeld(false);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKey, true);
      window.removeEventListener('blur', onBlur);
    };
  });

  const renderList = (l: (Entry | null)[], act: number, setAct: (i: number) => void, isSub: boolean) =>
    l.length === 0 ? (
      <div className="empty">{t('Empty')}</div>
    ) : (
      l.map((e, i) => {
        if (!e) return <div key={`s${i}`} className="sep" />;
        if (e.kind === 'sub') {
          const opened = subOpen === e.item.submenu;
          return (
            <div
              key={e.item.submenu}
              className={`item ${act === i ? 'active' : ''}`}
              onMouseEnter={() => {
                setAct(i);
                if (!isSub) {
                  setSubOpen(e.item.submenu);
                  setSubActive(-1);
                }
              }}
              onClick={() => runEntry(e)}
            >
              <span className="check" />
              <span>{t(e.item.label)}</span>
              <span className="sc" />
              <span className="arrow">▶</span>
              {opened && (
                <SubMenuPanel className="dropdown sub" onMouseDown={(ev) => ev.stopPropagation()}>
                  {subList.filter((x) => x !== null).length === 0 && subList.length === 0 ? (
                    <div className="empty">{t('Empty')}</div>
                  ) : (
                    renderList(subList, subActive, setSubActive, true)
                  )}
                </SubMenuPanel>
              )}
            </div>
          );
        }
        const c = command(e.id);
        const enabled = isEnabled(c);
        const checked = c.checked?.();
        return (
          <div
            key={c.id}
            className={`item ${act === i ? 'active' : ''} ${enabled ? '' : 'disabled'}`}
            title={disabledReason(c)}
            onMouseEnter={() => {
              setAct(i);
              if (!isSub) setSubOpen(null);
            }}
            onClick={(ev) => {
              ev.stopPropagation();
              runEntry(e);
            }}
          >
            <span className="check">{checked ? '✓' : ''}</span>
            <span>{commandLabel(c)}</span>
            <span className="sc">{c.shortcut ? formatShortcut(c.shortcut) : ''}</span>
            <span className="arrow" />
          </div>
        );
      })
    );

  const docName = path ? baseName(path) : mediaPath ? `${mediaTitle(mediaPath, mediaKind)}${exported ? ' (exported)' : ' (unsaved)'}` : t('Untitled');

  return (
    <div className={`menubar ${altHeld || openMenu ? 'alt' : ''}`} ref={barRef} role="menubar">
      <span className="app-icon" title="Scenescribe">
        <AppIcon />
      </span>
      {MENUS.map((m) => (
        <div className="menu-root" key={m.id}>
          <button
            className={`menu-title ${openMenu === m.id ? 'open' : ''}`}
            onMouseDown={(ev) => {
              ev.preventDefault();
              if (openMenu === m.id) close();
              else open(m.id);
            }}
            onMouseEnter={() => {
              if (openMenu && openMenu !== m.id) open(m.id);
            }}
          >
            <MenuTitle label={t(m.label)} accessKey={accessKeyOf(m)} />
          </button>
          {openMenu === m.id && <div className="dropdown">{renderList(list, active, setActive, false)}</div>}
        </div>
      ))}
      <div className="spacer" />
      <div className="doc-name" title={path ?? undefined}>
        <span className="name">{docName}</span>
        {series && (
          <button className="series-tag" onClick={() => set({ modal: 'seriesHub' })} title={`Series: ${series.title} (${series.episodes.length} episodes)`}>
            {series.title}
          </button>
        )}
        {dirty && !exported && <span className="dirty" title="Unsaved changes">●</span>}
        {colors && lang && (
          <span className="flag" title={`Source language: ${whisperLanguageName(lang)}`} aria-label={`Source language: ${whisperLanguageName(lang)}`}>
            {colors.map((c, i) => (
              <i key={i} style={{ background: c }} />
            ))}
          </span>
        )}
      </div>
    </div>
  );
}

function AppIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 1024 1024" aria-hidden="true">
      <rect width="1024" height="1024" style={{ fill: 'var(--surface)' }} />
      <rect x="152" y="300" width="720" height="300" strokeWidth="56" style={{ fill: 'var(--surface)', stroke: 'var(--ink)' }} />
      <rect x="232" y="664" width="560" height="64" style={{ fill: 'var(--ink)' }} />
      <rect x="312" y="768" width="400" height="64" style={{ fill: 'var(--ink)' }} />
    </svg>
  );
}

const ACCESS_KEYS: Partial<Record<UiLang, Record<string, string>>> = {
  de: { file: 'd', edit: 'b', view: 'a', tools: 'w', help: 'h' },
  fr: { file: 'f', edit: 'e', view: 'a', tools: 'o', help: 'd' },
};

function accessKeyOf(m: { id: string; key: string }): string {
  return ACCESS_KEYS[uiLang()]?.[m.id] ?? m.key;
}

function MenuTitle({ label, accessKey }: { label: string; accessKey: string }) {
  const base = (ch: string) => ch.normalize('NFD')[0].toLowerCase();
  const i = [...label].findIndex((ch) => base(ch) === accessKey.toLowerCase());
  if (i < 0)
    return (
      <>
        {label}(<u>{accessKey.toUpperCase()}</u>)
      </>
    );
  return (
    <>
      {label.slice(0, i)}
      <u>{label[i]}</u>
      {label.slice(i + 1)}
    </>
  );
}
