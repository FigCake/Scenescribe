import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../lib/i18n';
import { command, commandLabel, disabledReason, isEnabled, runCommand } from '../state/commands';
import { type MenuItem } from '../state/menus';
import { formatShortcut } from '../state/shortcuts';
import { set, setStatus } from '../state/store';
import { placeInView, SubMenuPanel } from './menuPlace';

export function ContextMenu({ at, items, label, onClose }: { at: { x: number; y: number }; items: MenuItem[]; label: string; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [sub, setSub] = useState<string | null>(null);

  useLayoutEffect(() => {
    if (box.current) placeInView(box.current, { x: at.x, y: at.y, flipX: at.x, flipY: at.y });
  }, [at.x, at.y]);

  useEffect(() => {
    box.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('mousedown', onClose);
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('mousedown', onClose);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);

  const run = (id: string) => {
    const c = command(id);
    if (!isEnabled(c)) {
      const why = disabledReason(c);
      if (why) setStatus(why, 'info');
      return;
    }
    onClose();
    set({ openMenu: null });
    runCommand(c);
  };

  const move = (e: React.KeyboardEvent, list: HTMLElement | null) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    e.stopPropagation();
    const btns = [...(list?.querySelectorAll<HTMLButtonElement>(':scope > button') ?? [])];
    const i = btns.indexOf(document.activeElement as HTMLButtonElement);
    btns[(i + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length]?.focus();
  };

  const render = (list: MenuItem[], nested: boolean) =>
    list.map((it, k) => {
      if ('sep' in it) return <div key={`s${k}`} className="sep" />;
      if ('submenu' in it) {
        const open = sub === it.submenu;
        return (
          <div key={it.submenu} className="ctx-sub-wrap" onMouseEnter={() => setSub(it.submenu)}>
            <button
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={open}
              onClick={() => setSub(open ? null : it.submenu)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight') {
                  e.preventDefault();
                  setSub(it.submenu);
                  const btn = e.currentTarget;
                  setTimeout(() => (btn.nextElementSibling as HTMLElement | null)?.querySelector<HTMLButtonElement>('button')?.focus());
                }
              }}
            >
              <span className="check" />
              <span className="name">{t(it.label)}</span>
              <span className="sc">▶</span>
            </button>
            {open && (
              <SubMenuPanel
                className="ctx-menu ctx-sub"
                role="menu"
                aria-label={t(it.label)}
                onKeyDown={(e) => {
                  move(e, e.currentTarget);
                  if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    e.stopPropagation();
                    setSub(null);
                    (e.currentTarget.previousElementSibling as HTMLElement | null)?.focus();
                  }
                }}
              >
                {render(it.items(), true)}
              </SubMenuPanel>
            )}
          </div>
        );
      }
      const c = command(it.cmd);
      const enabled = isEnabled(c);
      const checked = c.checked?.();
      return (
        <button
          key={c.id}
          role={checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
          aria-checked={checked === undefined ? undefined : checked}
          aria-disabled={!enabled || undefined}
          className={enabled ? '' : 'off'}
          title={disabledReason(c)}
          onMouseEnter={() => !nested && setSub(null)}
          onClick={() => run(c.id)}
        >
          <span className="check">{checked ? '✓' : ''}</span>
          <span className="name">{commandLabel(c)}</span>
          <span className="sc">{c.shortcut ? formatShortcut(c.shortcut) : ''}</span>
        </button>
      );
    });

  return (
    <div
      ref={box}
      className="ctx-menu"
      role="menu"
      aria-label={label}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => move(e, box.current)}
    >
      {render(items, false)}
    </div>
  );
}
