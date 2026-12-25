export function parseTime(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (!/^\d+(:\d{1,2}){0,2}(\.\d{1,3})?$/.test(t)) return null;
  const [main, frac = ''] = t.split('.');
  const parts = main.split(':').map(Number);
  if (parts.slice(1).some((p) => p >= 60)) return null;
  let sec = 0;
  for (const p of parts) sec = sec * 60 + p;
  return sec * 1000 + Number(frac.padEnd(3, '0') || 0);
}

export function parseOffset(text: string): number | null {
  const t = text.trim().replace(/^[−–]/, '-');
  if (!t) return 0;
  const sign = t.startsWith('-') ? -1 : 1;
  const body = t.replace(/^[+-]\s*/, '');
  const ms = parseTime(body);
  return ms === null ? null : sign * ms;
}

export function signedSeconds(ms: number, digits = 1, unit = 's'): string {
  return `${ms < 0 ? '−' : '+'}${(Math.abs(Math.round(ms)) / 1000).toFixed(digits)}${unit}`;
}

export function formatClockTime(ms: number): string {
  const v = Math.max(0, Math.round(ms));
  const h = Math.floor(v / 3_600_000);
  const m = Math.floor((v % 3_600_000) / 60_000);
  const s = Math.floor((v % 60_000) / 1000);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(v % 1000).padStart(3, '0')}`;
}

export function parseRange(text: string): [number, number] | null {
  const parts = text.trim().split(/\s*[-–~]\s*/);
  if (parts.length !== 2) return null;
  const a = parseTime(parts[0]);
  const b = parseTime(parts[1]);
  return a !== null && b !== null && b > a ? [a, b] : null;
}
