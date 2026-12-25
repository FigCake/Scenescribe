import { t } from '../lib/i18n';
import { useEffect, useState } from 'react';
import { set, useStore } from '../state/store';
import * as En from '../state/engine';
import { CHECKED_AT, COMPATIBLE_EXAMPLES, currentModel, modelGroups, PROVIDERS, providerInfo, SENT_ITEMS, VERTEX_LOCATIONS, type ProviderId } from '../lib/engines';
import * as native from '../lib/native';

export function EngineDialog() {
  const open = useStore((s) => s.modal === 'engine');
  const engine = useStore((s) => s.settings.engine);
  const [keys, setKeys] = useState<Record<string, boolean>>({});
  const [keyInput, setKeyInput] = useState('');
  const [newModel, setNewModel] = useState('');
  const [test, setTest] = useState<{ ok: boolean; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [vertex, setVertex] = useState<native.VertexInfo | null>(null);

  useEffect(() => {
    if (!open) return;
    void En.keyStatus().then(setKeys);
    void native
      .llmVertexInfo()
      .then(setVertex)
      .catch(() => setVertex(null));
    setTest(null);
    setNewModel('');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !useStore.getState().dialog) set({ modal: null });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;
  const p = providerInfo(engine.provider);
  const model = currentModel(engine);
  const groups = p ? modelGroups(engine, p) : { suggested: [], mine: [], server: [] };
  const listed = new Set([...groups.suggested.map((m) => m.id), ...groups.mine, ...groups.server]);
  const server = p ? (engine.serverModels[p.id] ?? []) : [];
  const missing = (id: string) => server.length > 0 && !server.includes(id);

  const choose = (id: ProviderId) => {
    En.setEngine({ provider: id });
    setKeyInput('');
    setNewModel('');
    setTest(null);
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && set({ modal: null })}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-label={t('Translation Engines')}>
        <div className="modal-title">{t('Translation Engines')}</div>
        <div className="modal-body engine">
          <div className="engine-cards" role="radiogroup" aria-label={t('Engine')}>
            {PROVIDERS.map((x) => (
              <button key={x.id} role="radio" aria-checked={engine.provider === x.id} className={`engine-card ${engine.provider === x.id ? 'on' : ''}`} onClick={() => choose(x.id)}>
                <b>{x.name}</b>
                <span className="muted">{x.company}</span>
                <span className={`tag ${keys[x.id] ? 'green' : ''}`}>{t(x.needsKey ? (keys[x.id] ? 'Key Saved' : 'No Key') : 'Key Optional')}</span>
              </button>
            ))}
          </div>

          {p && (
            <>
              {p.id === 'compatible' && (
                <label className="field">
                  <span>{t('URL')}</span>
                  <input value={engine.baseUrl} placeholder="http://localhost:11434/v1" onChange={(e) => En.setEngine({ baseUrl: e.target.value })} />
                </label>
              )}
              {p.id === 'compatible' && (
                <div className="row wrap url-examples">
                  <span className="muted">{t('Examples')}</span>
                  {COMPATIBLE_EXAMPLES.map((x) => (
                    <button key={x.url} className={`btn small ${engine.baseUrl === x.url ? 'primary' : ''}`} title={x.url} onClick={() => En.setEngine({ baseUrl: x.url })}>
                      {x.name}
                    </button>
                  ))}
                </div>
              )}
              {p.id === 'vertex' && (
                <>
                  <div className="field">
                    <span>{t('Service Account Key')}</span>
                    <div className="row" style={{ flex: 1 }}>
                      <span className={vertex ? 'ok-text' : 'muted'} style={{ flex: 1 }}>
                        {vertex?.kind === 'serviceAccount' ? `${vertex.email} (project ${vertex.project})` : vertex?.kind === 'apiKey' ? 'API key saved (Gemini only)' : t('None')}
                      </span>
                      <button
                        className="btn small"
                        onClick={async () => {
                          const path = await native.pickFile('Service Account Key (JSON)', [{ name: 'JSON Key File', extensions: ['json'] }]);
                          if (!path) return;
                          const info = await En.saveVertex({ path });
                          if (info) {
                            setVertex(info);
                            setKeys(await En.keyStatus());
                          }
                        }}
                      >
                        {t('Choose Key File')}
                      </button>
                      {vertex && (
                        <button
                          className="btn small danger"
                          onClick={async () => {
                            await En.saveKey('vertex', '');
                            setVertex(null);
                            setKeys(await En.keyStatus());
                          }}
                        >
                          {t('Delete')}
                        </button>
                      )}
                    </div>
                  </div>
                  <label className="field">
                    <span>{t('Region')}</span>
                    <input list="vertex-locations" value={engine.location} placeholder="global" onChange={(e) => En.setEngine({ location: e.target.value.trim() })} />
                    <datalist id="vertex-locations">
                      {VERTEX_LOCATIONS.map((l) => (
                        <option key={l} value={l} />
                      ))}
                    </datalist>
                  </label>
                  <p className="note">
                    In Google Cloud Console → IAM → Service Accounts, create an account with the Vertex AI User role, then create a JSON key and choose the file. Enable
                    Claude in Model Garden first. The key is stored only in secure storage.
                  </p>
                </>
              )}
              <div className="field">
                <span>{p.id === 'vertex' ? `${t('API Key')} (${t('Optional')})` : t('API Key')}</span>
                <div className="row" style={{ flex: 1 }}>
                  <input
                    type="password"
                    autoComplete="off"
                    value={keyInput}
                    placeholder={
                      p.id === 'vertex'
                        ? 'Express mode API key (instead of a key file; Gemini only)'
                        : keys[p.id]
                          ? t('Saved')
                          : p.needsKey
                            ? t('Paste Key')
                            : t('Optional')
                    }
                    onChange={(e) => setKeyInput(e.target.value)}
                    style={{ flex: 1 }}
                  />
                  <button
                    className="btn small"
                    disabled={!keyInput.trim()}
                    onClick={async () => {
                      if (p.id === 'vertex') {
                        const info = await En.saveVertex({ key: keyInput });
                        if (!info) return;
                        setVertex(info);
                        setKeyInput('');
                        setKeys(await En.keyStatus());
                        return;
                      }
                      if (await En.saveKey(p.id, keyInput)) {
                        setKeyInput('');
                        setKeys(await En.keyStatus());
                      }
                    }}
                  >
                    {t('Save')}
                  </button>
                  {keys[p.id] && p.id !== 'vertex' && (
                    <button
                      className="btn small danger"
                      onClick={async () => {
                        await En.saveKey(p.id, '');
                        setKeys(await En.keyStatus());
                      }}
                    >
                      {t('Delete')}
                    </button>
                  )}
                </div>
              </div>
              {p.keyUrl && (
                <p className="note">
                  Get a key: <span className="mono">{p.keyUrl}</span>
                </p>
              )}
              <div className="field">
                <span>{t('Model')}</span>
                <div className="row" style={{ flex: 1 }}>
                  <select aria-label={t('Model')} value={model} onChange={(e) => En.setModel(p.id, e.target.value)} style={{ flex: 1, minWidth: 0 }}>
                    {!model && <option value="">{t('Choose a Model')}</option>}
                    {model && !listed.has(model) && <option value={model}>{model}</option>}
                    {groups.suggested.length > 0 && (
                      <optgroup label={t('Suggested')}>
                        {groups.suggested.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                            {missing(m.id) ? ` — ${t('Not in Server List')}` : ''}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {groups.mine.length > 0 && (
                      <optgroup label={t('My Models')}>
                        {groups.mine.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {groups.server.length > 0 && (
                      <optgroup label={t('From Server')}>
                        {groups.server.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                  <button
                    className="btn small"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      const r = await En.fetchModels();
                      setBusy(false);
                      setTest(r);
                    }}
                  >
                    {busy ? 'Checking…' : t('Test Connection')}
                  </button>
                </div>
              </div>
              <div className="field">
                <span>{t('Add Model')}</span>
                <div className="row" style={{ flex: 1 }}>
                  <input
                    value={newModel}
                    placeholder={t('Model Name')}
                    onChange={(e) => setNewModel(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && newModel.trim()) {
                        En.addCustomModel(p.id, newModel);
                        setNewModel('');
                      }
                    }}
                    style={{ flex: 1 }}
                  />
                  <button
                    className="btn small"
                    disabled={!newModel.trim()}
                    onClick={() => {
                      En.addCustomModel(p.id, newModel);
                      setNewModel('');
                    }}
                  >
                    {t('Add')}
                  </button>
                </div>
              </div>
              {groups.mine.length > 0 && (
                <div className="row wrap model-chips">
                  {groups.mine.map((m) => (
                    <span key={m} className="chip">
                      <span className="mono">{m}</span>
                      <button className="chip-x" aria-label={`${t('Remove')} ${m}`} title={t('Remove')} onClick={() => En.removeCustomModel(p.id, m)}>
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <p className="note">
                Model names change often. Test Connection loads the names your account can use; you can also add any name yourself.
              </p>
              {(p.id === 'anthropic' || p.id === 'gemini' || p.id === 'vertex') && (
                <>
                  <label className="field">
                    <span>{t('Thinking')}</span>
                    <select value={engine.effort} onChange={(e) => En.setEngine({ effort: e.target.value as 'low' | 'medium' | 'high' })}>
                      <option value="low">{t('Low')}</option>
                      <option value="medium">{`${t('Medium')} (${t('Default')})`}</option>
                      <option value="high">{t('High')}</option>
                    </select>
                  </label>
                  <p className="note">Thinking tokens are billed. Low or Medium is usually enough for translation.</p>
                </>
              )}
              {test && <p className={`note ${test.ok ? 'ok-text' : 'error-text'}`}>{test.message}</p>}

              <div className="policy">
                <b>{t('Data Sent')}</b>
                <ul>
                  {SENT_ITEMS.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
                <b>
                  {p.company} data policy <span className="muted">(checked {CHECKED_AT})</span>
                </b>
                <ul>
                  {p.policy.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
                {p.warning && <p className="error-text">⚠ {p.warning}</p>}
                {p.policyUrl && <p className="mono muted">{p.policyUrl}</p>}
                <p className="muted">
                  {p.id === 'vertex' ? 'Service account keys and API keys are' : 'The API key is'} stored only in this computer's secure storage (Windows Credential Manager), never in project files.
                </p>
              </div>
            </>
          )}
        </div>
        <div className="modal-buttons">
          <button className="btn primary" onClick={() => set({ modal: null })}>
            {t('Close')}
          </button>
        </div>
      </div>
    </div>
  );
}
