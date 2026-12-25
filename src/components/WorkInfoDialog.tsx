import { t } from '../lib/i18n';
import { useEffect, useMemo, useState } from 'react';
import { set, useStore } from '../state/store';
import { JobProgress } from './JobProgress';
import { providerInfo } from '../lib/engines';
import { searchCostPer1000, type WorkDraft } from '../lib/workInfo';
import * as W from '../state/workInfo';

type Field = 'work' | 'characters' | 'notes';
const FIELDS: { key: Field; no: number; label: string }[] = [
  { key: 'work', no: 2, label: 'Overview' },
  { key: 'characters', no: 3, label: 'Characters & Relationships' },
  { key: 'notes', no: 4, label: 'Notes' },
];

export function WorkInfoDialog() {
  const open = useStore((s) => s.modal === 'workinfo');
  const engine = useStore((s) => s.settings.engine);
  const job = useStore((s) => s.job);
  const prompts = useStore((s) => s.project.prompts);
  const [title, setTitle] = useState('');
  const [extra, setExtra] = useState('');
  const [draft, setDraft] = useState<WorkDraft | null>(null);
  const [text, setText] = useState<Record<Field, string>>({ work: '', characters: '', notes: '' });
  const [useField, setUseField] = useState<Record<Field, boolean>>({ work: true, characters: true, notes: true });
  const [people, setPeople] = useState<boolean[]>([]);
  const [terms, setTerms] = useState<boolean[]>([]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !useStore.getState().dialog && !useStore.getState().job) set({ modal: null });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const termList = useMemo(() => {
    if (!draft) return [];
    const fromPeople = draft.people.filter((x) => x.original && x.name && x.original !== x.name).map((x) => ({ source: x.original, target: x.name }));
    const seen = new Set<string>();
    return [...fromPeople, ...draft.glossary].filter((g) => {
      const k = g.source.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [draft]);

  if (!open) return null;
  const p = providerInfo(engine.provider);
  const model = engine.provider ? (engine.models[engine.provider] ?? p?.defaultModel ?? '') : '';
  const searchable = W.canSearch(engine.provider);
  const perSearch = engine.provider ? searchCostPer1000(engine.provider, model) : null;
  const busy = !!job;

  const run = async () => {
    const d = await W.findWorkInfo(W.defaultQuery(title, extra));
    if (!d) return;
    setDraft(d);
    setText({ work: d.work, characters: d.characters, notes: d.notes });
    setUseField({ work: !!d.work, characters: !!d.characters, notes: !!d.notes });
    setPeople(d.people.map(() => true));
    const n = d.people.filter((x) => x.original && x.name && x.original !== x.name).length + d.glossary.length;
    setTerms(Array.from({ length: n }, () => true));
  };

  const apply = () => {
    if (!draft) return;
    W.applyWorkDraft({
      work: useField.work ? text.work : null,
      characters: useField.characters ? text.characters : null,
      notes: useField.notes ? text.notes : null,
      people: draft.people.filter((_, i) => people[i]).map((x) => x.name || x.original),
      glossary: termList.filter((_, i) => terms[i]),
    });
    set({ modal: null });
  };

  const close = () => !busy && set({ modal: null });

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-label={t('Find Reference Info')}>
        <div className="modal-title">{t('Find Reference Info')}</div>
        <div className="modal-body workinfo">
          <label className="field">
            <span>{t('Title')}</span>
            <input
              autoFocus
              value={title}
              placeholder="Original or local title"
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && title.trim() && !busy && void run()}
            />
          </label>
          <label className="field">
            <span>{`${t('Details')} (${t('Optional')})`}</span>
            <input value={extra} placeholder="Year, country, original title, director" onChange={(e) => setExtra(e.target.value)} />
          </label>
          <p className="note">
            {p ? (
              <>
                Sends <b>only the title, details, and language names</b> to {p.name} ({model || 'no model'}). Subtitles are not sent.{' '}
                {searchable ? (
                  <>
                    The AI searches the web
                    {perSearch ? ` (search fee: $${perSearch} per 1,000; usually 3–8 per lookup)` : ' (search fees may apply)'}.
                  </>
                ) : (
                  <span className="error-text">This engine can't search the web, so the draft relies on model knowledge and may be wrong.</span>
                )}
              </>
            ) : (
              <span className="error-text">Choose a translation engine first (Tools → Translation Engines).</span>
            )}
          </p>
          <div className="row">
            <button className="btn primary" disabled={!title.trim() || busy || !p} onClick={() => void run()}>
              {t(draft ? 'Search Again' : 'Search')}
            </button>
            {!p && (
              <button className="btn" onClick={() => set({ modal: 'engine' })}>
                {t('Choose Engine')}
              </button>
            )}
          </div>
          {busy && <JobProgress />}

          {draft && !busy && (
            <div className="workinfo-result">
              {draft.found ? (
                <p className="ok-text">
                  <b>Found:</b> {draft.identified || title}
                </p>
              ) : (
                <p className="error-text">Nothing found.</p>
              )}
              {draft.caution && <p className="error-text">⚠ {draft.caution}</p>}
              {draft.found && (
                <>
                  <p className="note">AI-generated draft. Review before inserting. Existing text is kept; new text is appended.</p>
                  {FIELDS.map((f) => (
                    <div className="section" key={f.key}>
                      <label className="check">
                        <input type="checkbox" checked={useField[f.key]} onChange={(e) => setUseField({ ...useField, [f.key]: e.target.checked })} />
                        <span className="no">{f.no}</span> {t(f.label)}
                        {prompts[f.key].trim() && useField[f.key] && <span className="muted"> (appended)</span>}
                      </label>
                      <textarea
                        rows={f.key === 'characters' ? 6 : 4}
                        value={text[f.key]}
                        disabled={!useField[f.key]}
                        onChange={(e) => setText({ ...text, [f.key]: e.target.value })}
                        spellCheck={false}
                      />
                    </div>
                  ))}
                  {draft.people.length > 0 && (
                    <div className="section">
                      <b>{t('Add to Characters')}</b>
                      <div className="check-grid">
                        {draft.people.map((x, i) => (
                          <label className="check" key={i} title={x.note}>
                            <input type="checkbox" checked={!!people[i]} onChange={(e) => setPeople(people.map((v, k) => (k === i ? e.target.checked : v)))} />
                            <span>
                              {x.name || x.original}
                              {x.original && x.name && x.original !== x.name && <span className="muted"> {x.original}</span>}
                              {x.note && <span className="muted"> · {x.note}</span>}
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}
                  {termList.length > 0 && (
                    <div className="section">
                      <b>{t('Add to Glossary')}</b> <span className="muted">(existing terms are skipped)</span>
                      <div className="check-grid">
                        {termList.map((g, i) => (
                          <label className="check" key={i}>
                            <input type="checkbox" checked={!!terms[i]} onChange={(e) => setTerms(terms.map((v, k) => (k === i ? e.target.checked : v)))} />
                            <span>
                              {g.source} → {g.target}
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}
                  {draft.sources.length > 0 && (
                    <div className="section">
                      <b>{t('Sources')}</b>
                      <ul className="sources">
                        {draft.sources.map((u) => (
                          <li key={u} className="mono muted">
                            {u}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
        <div className="modal-buttons">
          {draft?.found && !busy && (
            <button className="btn primary" onClick={apply}>
              {t('Insert Selected')}
            </button>
          )}
          <button className="btn" disabled={busy} onClick={close}>
            {t('Close')}
          </button>
        </div>
      </div>
    </div>
  );
}
