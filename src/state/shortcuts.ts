export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

export function formatShortcut(sc: string): string {
  sc = sc.replace('ArrowLeft', '←').replace('ArrowRight', '→').replace('ArrowUp', '↑').replace('ArrowDown', '↓');
  if (IS_MAC) {
    return sc
      .replace('Mod+', '⌘')
      .replace('Shift+', '⇧')
      .replace('Alt+', '⌥');
  }
  return sc.replace('Mod+', 'Ctrl+');
}

export function eventMatches(e: KeyboardEvent, sc: string): boolean {
  const parts = sc.split('+');
  const key = parts.pop()!;
  const wantMod = parts.includes('Mod');
  const wantShift = parts.includes('Shift');
  const wantAlt = parts.includes('Alt');
  const mod = IS_MAC ? e.metaKey : e.ctrlKey;
  if (mod !== wantMod || e.shiftKey !== wantShift || e.altKey !== wantAlt) return false;
  if (IS_MAC ? e.ctrlKey : e.metaKey) return false;
  if (/^[A-Z]$/.test(key)) return e.code === `Key${key}`;
  if (key === 'Space') return e.code === 'Space';
  if (key === '[') return e.code === 'BracketLeft';
  if (key === ']') return e.code === 'BracketRight';
  if (/^[0-9]$/.test(key)) return e.code === `Digit${key}` || e.code === `Numpad${key}`;
  return e.key === key;
}

export function isTextTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName);
}
