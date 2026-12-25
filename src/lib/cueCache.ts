import type { Cue } from './project';

export function perCueCache<T>() {
  const memo = new WeakMap<Cue, { key: string; value: T }>();
  return (c: Cue, key: string, compute: () => T): T => {
    const hit = memo.get(c);
    if (hit && hit.key === key) return hit.value;
    const value = compute();
    memo.set(c, { key, value });
    return value;
  };
}
