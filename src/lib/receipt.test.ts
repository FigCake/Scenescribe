import { describe, expect, it } from 'vitest';
import { receiptCost, receiptText, sanitizeReceipts, totals, type Receipt } from './receipt';

const r = (p: Partial<Receipt>): Receipt => ({
  id: 'a',
  at: '2026-11-16T10:00:00Z',
  kind: 'translate',
  provider: 'gemini',
  model: 'gemini-4-hydrogen',
  requests: 2,
  input: 4000,
  cacheRead: 0,
  cacheWrite: 0,
  output: 30000,
  thinking: 27000,
  webSearches: 0,
  lines: 80,
  durationMs: 40000,
  outcome: 'done',
  ...p,
});

describe('AI usage receipt', () => {
  it('Price: output includes thinking tokens (Gemini 4 Hydrogen: input $1.5, output $7.5 per million)', () => {
    expect(receiptCost(r({}))).toBeCloseTo((4000 * 1.5 + 30000 * 7.5) / 1e6, 6);
    expect(receiptCost(r({ model: 'unknown-model' }))).toBeNull();
    expect(receiptCost(r({ provider: 'anthropic', model: 'claude-sonnet-5-5', input: 0, output: 0, webSearches: 3 }))).toBeCloseTo(0.03, 6);
  });

  it('Totals add only known prices and count unknown ones separately', () => {
    const t = totals([r({}), r({ id: 'b', model: 'x' })]);
    expect(t.requests).toBe(4);
    expect(t.thinking).toBe(54000);
    expect(t.unknownCost).toBe(1);
    expect(t.cost).toBeCloseTo(receiptCost(r({}))!, 6);
  });

  it('Copy as text, drop invalid records', () => {
    expect(receiptText(r({}))).toContain('Output tokens: 30,000 (thinking 27,000)');
    const s = sanitizeReceipts([r({}), { kind: 'nope', at: 'x' }, null, { ...r({}), input: -5, outcome: 'weird' }]);
    expect(s.length).toBe(2);
    expect(s[1]).toMatchObject({ input: 0, outcome: 'done' });
    expect(sanitizeReceipts('x')).toEqual([]);
  });
});

describe('Claude cache pricing', () => {
  it('Input includes cache reads and writes; reads are cheaper and writes cost 1.25×', () => {
    const c = { provider: 'anthropic', model: 'claude-opus-5-5', webSearches: 0 };
    expect(receiptCost({ ...c, input: 2000, cacheRead: 1500, cacheWrite: 200, output: 100 })).toBeCloseTo((300 * 4 + 200 * 5 + 1500 * 0.2 + 100 * 20) / 1e6, 9);
    expect(receiptCost({ ...c, input: 100, cacheRead: 1500, cacheWrite: 0, output: 0 })!).toBeGreaterThanOrEqual(0);
  });
});
