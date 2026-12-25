import { t as tl } from '../lib/i18n';
import { useEffect, useState } from 'react';
import { set, updateSettings, useStore } from '../state/store';
import { RECEIPT_KIND_LABEL, receiptCost, receiptText, totals, type Receipt } from '../lib/receipt';
import { uiLocale } from '../lib/format';

const n = (x: number) => x.toLocaleString(uiLocale());
const money = (c: number | null) => (c === null ? 'no price data' : `about $${c < 0.01 ? c.toFixed(4) : c.toFixed(2)}`);
const OUTCOME: Record<Receipt['outcome'], string> = { done: '', stopped: ' · stopped', failed: ' · failed' };

export function ReceiptDialog() {
  const open = useStore((s) => s.modal === 'receipt');
  const view = useStore((s) => s.receiptView);
  const usage = useStore((s) => s.project.usage);
  const show = useStore((s) => s.settings.showReceipt);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setCopied(false);
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !useStore.getState().dialog) set({ modal: null });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, view]);

  if (!open) return null;
  const close = () => set({ modal: null });
  const one = view ? usage.find((r) => r.id === view) : undefined;
  const copy = (text: string) => {
    void navigator.clipboard?.writeText(text).then(() => setCopied(true));
  };
  const t = totals(usage);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className={`modal ${one ? '' : 'wide'}`} role="dialog" aria-modal="true" aria-label={tl('AI Usage')}>
        <div className="modal-title">{one ? `${tl('Receipt')} · ${tl(RECEIPT_KIND_LABEL[one.kind])}` : tl('AI Usage')}</div>
        <div className="modal-body">
          {one ? (
            <table className="receipt">
              <tbody>
                <tr>
                  <th>{tl('Engine')}</th>
                  <td>{one.model}</td>
                </tr>
                <tr>
                  <th>{tl('Requests')}</th>
                  <td>
                    {n(one.requests)} requests · {n(one.lines)} lines · {Math.round(one.durationMs / 1000)} s{OUTCOME[one.outcome]}
                  </td>
                </tr>
                <tr>
                  <th>{tl('Input Tokens')}</th>
                  <td>
                    {n(one.input)}
                    {(one.cacheRead > 0 || one.cacheWrite > 0) && (
                      <span className="muted">
                        {' '}
                        (cache read {n(one.cacheRead)}
                        {one.cacheWrite > 0 && `, cache write ${n(one.cacheWrite)}`})
                      </span>
                    )}
                  </td>
                </tr>
                <tr>
                  <th>{tl('Output Tokens')}</th>
                  <td>
                    {n(one.output)}
                    {one.thinking > 0 && <span className="muted"> (thinking {n(one.thinking)})</span>}
                  </td>
                </tr>
                {one.webSearches > 0 && (
                  <tr>
                    <th>{tl('Web Searches')}</th>
                    <td>{n(one.webSearches)}</td>
                  </tr>
                )}
                <tr className="total">
                  <th>{tl('Cost')}</th>
                  <td>{money(receiptCost(one))}</td>
                </tr>
              </tbody>
            </table>
          ) : usage.length === 0 ? (
            <p className="note">No AI usage yet. Translation, shortening, speaker assignment, and reference info searches are recorded here.</p>
          ) : (
            <>
              <p className="note">
                Total: {n(t.requests)} requests · input {n(t.input)} · output {n(t.output)}
                {t.thinking ? ` (thinking ${n(t.thinking)})` : ''} tokens · <b>{money(t.cost)}</b>
                {t.unknownCost ? ` (${t.unknownCost} without price data excluded)` : ''}
              </p>
              <div className="receipt-list">
                <table className="receipt">
                  <thead>
                    <tr>
                      <th>{tl('Time')}</th>
                      <th>{tl('Task')}</th>
                      <th>{tl('Model')}</th>
                      <th>{tl('Requests')}</th>
                      <th>{tl('Input')}</th>
                      <th>{tl('Output (Thinking)')}</th>
                      <th>{tl('Cost')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...usage].reverse().map((r) => (
                      <tr key={r.id}>
                        <td>{new Date(r.at).toLocaleString(uiLocale(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</td>
                        <td>
                          {RECEIPT_KIND_LABEL[r.kind]}
                          {OUTCOME[r.outcome]}
                        </td>
                        <td>{r.model}</td>
                        <td className="num">{n(r.requests)}</td>
                        <td className="num">{n(r.input)}</td>
                        <td className="num">
                          {n(r.output)}
                          {r.thinking ? ` (${n(r.thinking)})` : ''}
                        </td>
                        <td className="num">{money(receiptCost(r))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          <p className="note">
            Costs are estimates from public price lists. See each provider's billing page for exact amounts. Output tokens include thinking tokens.
          </p>
          <label className="check">
            <input type="checkbox" checked={show} onChange={(e) => updateSettings((s) => ({ ...s, showReceipt: e.target.checked }))} />
            {tl('Show Receipt After Each AI Task')}
          </label>
        </div>
        <div className="modal-buttons">
          <button className="btn" onClick={() => copy(one ? receiptText(one) : usage.map(receiptText).join('\n\n'))} disabled={!one && !usage.length}>
            {copied ? 'Copied' : tl('Copy as Text')}
          </button>
          {one && (
            <button className="btn" onClick={() => set({ receiptView: null })}>
              {tl('All Usage')}
            </button>
          )}
          <button className="btn primary" onClick={close}>
            {tl('Close')}
          </button>
        </div>
      </div>
    </div>
  );
}
