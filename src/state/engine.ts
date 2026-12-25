import * as native from '../lib/native';
import { CHECKED_AT, currentModel, PROVIDERS, providerInfo, SENT_ITEMS, type EngineSettings, type ProviderId } from '../lib/engines';
import { ask, get, setStatus, updateSettings } from './store';

export function setEngine(patch: Partial<EngineSettings>) {
  updateSettings((s) => ({ ...s, engine: { ...s.engine, ...patch } }));
}

export function setModel(provider: ProviderId, model: string) {
  updateSettings((s) => ({ ...s, engine: { ...s.engine, models: { ...s.engine.models, [provider]: model } } }));
}

export function addCustomModel(provider: ProviderId, model: string) {
  const m = model.trim();
  if (!m) return;
  updateSettings((s) => {
    const list = s.engine.customModels[provider] ?? [];
    const customModels = { ...s.engine.customModels, [provider]: list.includes(m) ? list : [...list, m] };
    return { ...s, engine: { ...s.engine, customModels, models: { ...s.engine.models, [provider]: m } } };
  });
}

export function removeCustomModel(provider: ProviderId, model: string) {
  updateSettings((s) => ({
    ...s,
    engine: { ...s.engine, customModels: { ...s.engine.customModels, [provider]: (s.engine.customModels[provider] ?? []).filter((x) => x !== model) } },
  }));
}

export function engineConfig(e: EngineSettings = get().settings.engine): native.EngineConfig | null {
  if (!e.provider) return null;
  return { provider: e.provider, model: currentModel(e), baseUrl: e.baseUrl, effort: e.effort, location: e.location || 'global' };
}

export async function keyStatus(): Promise<Record<string, boolean>> {
  try {
    return await native.llmKeyStatus(PROVIDERS.map((p) => p.id));
  } catch {
    return {};
  }
}

const asking = new Map<ProviderId, Promise<boolean>>();

export function ensureAgreed(provider: ProviderId): Promise<boolean> {
  let p = asking.get(provider);
  if (!p) {
    p = askAgreement(provider).finally(() => asking.delete(provider));
    asking.set(provider, p);
  }
  return p;
}

async function askAgreement(provider: ProviderId): Promise<boolean> {
  const e = get().settings.engine;
  if (e.agreed.includes(provider)) return true;
  const p = providerInfo(provider)!;
  const answer = await ask({
    title: `Before Translating with ${p.name}`,
    message: `The following is sent to ${p.company}'s servers:
${SENT_ITEMS.map((x) => `· ${x}`).join('\n')}

${p.company} data policy (checked ${CHECKED_AT}, subject to change):
${p.policy.map((x) => `· ${x}`).join('\n')}${p.policyUrl ? `\nDetails: ${p.policyUrl}` : ''}${p.warning ? `\n\n⚠ ${p.warning}` : ''}

The ${provider === 'vertex' ? 'service account key' : 'API key'} is stored only in this computer's secure storage (Windows Credential Manager), never in project files.`,
    buttons: [
      { label: 'Continue', value: 'ok', kind: 'primary' },
      { label: 'Cancel', value: 'cancel' },
    ],
    cancelValue: 'cancel',
  });
  if (answer !== 'ok') return false;
  setEngine({ agreed: [...get().settings.engine.agreed, provider] });
  return true;
}

export async function saveKey(provider: string, key: string): Promise<boolean> {
  try {
    await native.llmSetKey(provider, key);
    setStatus(key.trim() ? 'API key saved to secure storage.' : 'API key deleted.', 'ok');
    return true;
  } catch (e) {
    setStatus(`Couldn't save API key: ${e instanceof Error ? e.message : String(e)}`, 'error');
    return false;
  }
}

export async function saveVertex(source: { path?: string; key?: string }): Promise<native.VertexInfo | null> {
  try {
    const info = await native.llmSetVertex(source);
    setStatus(
      info.kind === 'serviceAccount'
        ? `Vertex AI service account key saved (${info.email}). You can now move or delete the key file.`
        : 'Vertex AI API key saved to secure storage.',
      'ok',
    );
    return info;
  } catch (e) {
    setStatus(`Couldn't save Vertex AI key: ${e instanceof Error ? e.message : String(e)}`, 'error');
    return null;
  }
}

export async function fetchModels(): Promise<{ ok: boolean; models: string[]; message: string }> {
  const cfg = engineConfig();
  if (!cfg) return { ok: false, models: [], message: 'Choose an engine first.' };
  try {
    const models = await native.llmModels(cfg);
    if (models.length) {
      const id = cfg.provider as ProviderId;
      updateSettings((s) => ({ ...s, engine: { ...s.engine, serverModels: { ...s.engine.serverModels, [id]: models } } }));
    }
    if (cfg.provider === 'vertex' && models.length === 0) {
      const info = await native.llmVertexInfo();
      return {
        ok: true,
        models,
        message:
          info?.kind === 'apiKey'
            ? 'API key saved. The connection is checked on first use. (API keys support Gemini only.)'
            : 'Authenticated. Choose a model below or enter its name.',
      };
    }
    return { ok: true, models, message: `Connected. Found ${models.length} models.` };
  } catch (e) {
    return { ok: false, models: [], message: e instanceof Error ? e.message : String(e) };
  }
}
