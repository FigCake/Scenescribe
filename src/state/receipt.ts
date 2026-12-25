import * as native from '../lib/native';
import { MAX_RECEIPTS, receiptCost, type Receipt, type ReceiptKind } from '../lib/receipt';
import { wholeLines } from '../lib/batch';
import { newId } from '../lib/project';
import { get, set, updateProject } from './store';
import { isCancel, runJob, type JobOptions, type JobRun } from './jobs';

export interface Meter {
  complete: typeof native.llmComplete;
  addLines: (n: number) => void;
  cost: () => number | null;
  finish: (outcome: Receipt['outcome']) => Receipt | null;
}

export function startMeter(kind: ReceiptKind, cfg: native.EngineConfig): Meter {
  const started = Date.now();
  const r = { requests: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, thinking: 0, webSearches: 0, lines: 0 };
  let finished = false;
  return {
    complete: async (...args) => {
      const out = await native.llmComplete(...args);
      const u = out.usage;
      r.requests++;
      r.input += u.inputTokens;
      r.cacheRead += u.cacheReadTokens;
      r.cacheWrite += u.cacheWriteTokens ?? 0;
      r.output += u.outputTokens;
      r.thinking += u.thinkingTokens ?? 0;
      r.webSearches += u.webSearches ?? 0;
      return out.truncated ? { ...out, text: wholeLines(out.text) } : out;
    },
    addLines: (n) => {
      r.lines += n;
    },
    cost: () => receiptCost({ provider: cfg.provider, model: cfg.model, ...r }),
    finish: (outcome) => {
      if (finished || r.requests === 0) return null;
      finished = true;
      const receipt: Receipt = { id: newId(), at: new Date().toISOString(), kind, provider: cfg.provider, model: cfg.model, ...r, durationMs: Date.now() - started, outcome };
      updateProject((p) => ({ ...p, usage: [...p.usage, receipt].slice(-MAX_RECEIPTS) }));
      if (get().settings.showReceipt && (!get().queue.running || !!get().queue.paused) && !get().dialog && !get().modal) set({ modal: 'receipt', receiptView: receipt.id });
      return receipt;
    },
  };
}

export async function meteredJob<T>(kind: ReceiptKind, cfg: native.EngineConfig, opts: JobOptions, work: (run: JobRun, m: Meter) => Promise<T>): Promise<T | null> {
  const m = startMeter(kind, cfg);
  let outcome: Receipt['outcome'] = 'failed';
  const r = await runJob(opts, async (run) => {
    try {
      const v = await work(run, m);
      outcome = 'done';
      return v;
    } catch (e) {
      outcome = isCancel(e) ? 'stopped' : 'failed';
      throw e;
    }
  });
  m.finish(outcome);
  return r;
}

export function openReceipts() {
  set({ modal: 'receipt', receiptView: null });
}
