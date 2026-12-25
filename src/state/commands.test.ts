import { describe, expect, it } from 'vitest';
import { COMMANDS } from './commands';
import { MENUS, type MenuItem } from './menus';

function menuIds(): Set<string> {
  const ids = new Set<string>();
  const walk = (items: MenuItem[]) => {
    for (const it of items) {
      if ('cmd' in it) ids.add(it.cmd);
      else if ('submenu' in it) walk(it.items());
    }
  };
  for (const m of MENUS) walk(m.items());
  return ids;
}

describe('Menu commands', () => {
  it('Every menu item that can be disabled says why', () => {
    const shown = menuIds();
    const missing = COMMANDS.filter((c) => shown.has(c.id) && c.enabled && !c.later && !c.whyDisabled).map((c) => c.id);
    expect(missing).toEqual([]);
  });

  it('Every command in the menus exists, and command ids and shortcuts are unique', () => {
    const ids = new Set(COMMANDS.map((c) => c.id));
    expect([...menuIds()].filter((id) => !ids.has(id))).toEqual([]);
    expect(ids.size).toBe(COMMANDS.length);
    const keys = COMMANDS.filter((c) => c.shortcut).map((c) => c.shortcut!.toLowerCase());
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
  });
});
