import { estimateCost } from './batch';
import { searchCostPer1000 } from './workInfo';
import { uiLocale } from './format';

export type ReceiptKind = 'translate' | 'condense' | 'speaker' | 'workinfo' | 'review' | 'srcReview' | 'alternatives';

export const RECEIPT_KIND_LABEL: Record<ReceiptKind, string> = { translate: 'Translation', condense: 'Shorten', speaker: 'AI Speakers', workinfo: 'Find Reference Info', review: 'AI Review', srcReview: 'Source Review', alternatives: 'Other Translations' };

export interface Receipt {
  id: string;
  at: string;
  kind: ReceiptKind;
  provider: string;
  model: string;
  requests: number;
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  thinking: number;
  webSearches: number;
  lines: number;
  durationMs: number;
  outcome: 'done' | 'stopped' | 'failed';
}

export const MAX_RECEIPTS = 300;

export function receiptCost(r: Pick<Receipt, 'provider' | 'model' | 'input' | 'output' | 'cacheRead' | 'cacheWrite' | 'webSearches'>): number | null {
  const tokens = estimateCost(r.model, r.input, r.output, r.cacheRead, r.cacheWrite);
  if (tokens === null) return null;
  const per = searchCostPer1000(r.provider, r.model);
  return tokens + (per && r.webSearches ? (r.webSearches * per) / 1000 : 0);
}

export interface ReceiptTotals {
  count: number;
  requests: number;
  input: number;
  cacheRead: number;
  output: number;
  thinking: number;
  webSearches: number;
  cost: number;
  unknownCost: number;
}

export function totals(list: Receipt[]): ReceiptTotals {
  const t: ReceiptTotals = { count: list.length, requests: 0, input: 0, cacheRead: 0, output: 0, thinking: 0, webSearches: 0, cost: 0, unknownCost: 0 };
  for (const r of list) {
    t.requests += r.requests;
    t.input += r.input;
    t.cacheRead += r.cacheRead;
    t.output += r.output;
    t.thinking += r.thinking;
    t.webSearches += r.webSearches;
    const c = receiptCost(r);
    if (c === null) t.unknownCost++;
    else t.cost += c;
  }
  return t;
}

const n = (x: number) => x.toLocaleString(uiLocale());

export function receiptText(r: Receipt): string {
  const cost = receiptCost(r);
  return [
    `[${RECEIPT_KIND_LABEL[r.kind]}] ${new Date(r.at).toLocaleString(uiLocale())}`,
    `Engine: ${r.provider} / ${r.model}`,
    `Requests: ${n(r.requests)} · ${n(r.lines)} lines · ${Math.round(r.durationMs / 1000)} s${r.outcome === 'done' ? '' : r.outcome === 'stopped' ? ' · stopped' : ' · failed'}`,
    `Input tokens: ${n(r.input)}${r.cacheRead || r.cacheWrite ? ` (cache read ${n(r.cacheRead)}${r.cacheWrite ? `, cache write ${n(r.cacheWrite)}` : ''})` : ''}`,
    `Output tokens: ${n(r.output)}${r.thinking ? ` (thinking ${n(r.thinking)})` : ''}`,
    r.webSearches ? `Web searches: ${n(r.webSearches)}` : null,
    `Cost: ${cost === null ? 'unknown (no price data)' : `about $${cost.toFixed(4)}`}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function sanitizeReceipts(v: unknown): Receipt[] {
  if (!Array.isArray(v)) return [];
  const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.round(x) : 0);
  const str = (x: unknown) => (typeof x === 'string' ? x : '');
  return v
    .filter((r) => r && typeof r === 'object' && typeof r.at === 'string' && r.kind in RECEIPT_KIND_LABEL)
    .map((r) => ({
      id: str(r.id) || Math.random().toString(36).slice(2),
      at: r.at,
      kind: r.kind as ReceiptKind,
      provider: str(r.provider),
      model: str(r.model),
      requests: num(r.requests),
      input: num(r.input),
      cacheRead: num(r.cacheRead),
      cacheWrite: num(r.cacheWrite),
      output: num(r.output),
      thinking: num(r.thinking),
      webSearches: num(r.webSearches),
      lines: num(r.lines),
      durationMs: num(r.durationMs),
      outcome: r.outcome === 'stopped' || r.outcome === 'failed' ? r.outcome : 'done',
    }))
    .slice(-MAX_RECEIPTS);
}
