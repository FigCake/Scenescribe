import { DEFAULT_ENGINE, type ProviderId } from '../lib/engines';
import * as native from '../lib/native';
import { sanitizeLineTypes } from '../lib/lineKinds';
import { sanitizeQueueItems, sanitizeQueueOptions } from '../lib/queue';
import { DEFAULT_SETTINGS, get, setStatus, useStore, type AppSettings } from './store';
import { MAX_RECENT } from './projectFile';

function modelLists(raw: unknown): Partial<Record<ProviderId, string[]>> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Partial<Record<ProviderId, string[]>> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (Array.isArray(v)) out[k as ProviderId] = [...new Set(v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim()))];
  }
  return out;
}

let unread = false;

export function settingsUnread(): boolean {
  return unread;
}

export async function loadSettingsSafe(): Promise<AppSettings> {
  try {
    const text = await native.loadSettings();
    if (!text) return DEFAULT_SETTINGS;
    const raw = JSON.parse(text) as Partial<AppSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...raw,
      recent: Array.isArray(raw.recent) ? raw.recent.filter((r) => typeof r === 'string').slice(0, MAX_RECENT) : [],
      layout: {
        ...DEFAULT_SETTINGS.layout,
        ...(raw.layout ?? {}),
        waveHeight: typeof raw.layout?.waveHeight === 'number' && raw.layout.waveHeight >= 40 ? Math.round(raw.layout.waveHeight) : DEFAULT_SETTINGS.layout.waveHeight,
      },
      exportOptions: { ...DEFAULT_SETTINGS.exportOptions, ...(raw.exportOptions ?? {}) },
      timingOptions: { ...DEFAULT_SETTINGS.timingOptions, ...(raw.timingOptions ?? {}) },
      queueOptions: sanitizeQueueOptions(raw.queueOptions),
      queueItems: sanitizeQueueItems(raw.queueItems),
      showReceipt: raw.showReceipt !== false,
      checkUpdates: raw.checkUpdates === true,
      seenGuide: raw.seenGuide === true,
      lastUpdateCheck: typeof raw.lastUpdateCheck === 'number' && Number.isFinite(raw.lastUpdateCheck) ? raw.lastUpdateCheck : 0,
      trFirst: raw.trFirst === true,
      syncStep: [100, 500, 1000].includes(raw.syncStep as number) ? (raw.syncStep as number) : 100,
      reviewAutoplay: raw.reviewAutoplay !== false,
      globalGeneral: typeof raw.globalGeneral === 'string' ? raw.globalGeneral : null,
      defaultLineTypes: raw.defaultLineTypes ? sanitizeLineTypes(raw.defaultLineTypes) : null,
      batchSize: typeof raw.batchSize === 'number' && raw.batchSize >= 10 && raw.batchSize <= 100 ? Math.round(raw.batchSize) : null,
      engine: {
        ...DEFAULT_ENGINE,
        ...(raw.engine ?? {}),
        agreed: Array.isArray(raw.engine?.agreed) ? raw.engine.agreed : [],
        asrAgreed: Array.isArray(raw.engine?.asrAgreed) ? raw.engine.asrAgreed : [],
        customModels: modelLists(raw.engine?.customModels),
        serverModels: modelLists(raw.engine?.serverModels),
      },
    };
  } catch (e) {
    unread = true;
    native.logMessage('error', `Couldn't read settings: ${e instanceof Error ? e.message : String(e)}`);
    return DEFAULT_SETTINGS;
  }
}

let settingsTimer: ReturnType<typeof setTimeout> | undefined;

export function startSettingsPersistence() {
  useStore.subscribe((s, prev) => {
    if (s.settings === prev.settings) return;
    clearTimeout(settingsTimer);
    settingsTimer = setTimeout(() => void flushSettings(), 400);
  });
}

export async function flushSettings() {
  clearTimeout(settingsTimer);
  settingsTimer = undefined;
  try {
    if (unread) await native.setAside('settings');
    unread = false;
    await native.saveSettings(JSON.stringify(get().settings, null, 2));
    settingsWarned = false;
  } catch (e) {
    if (!settingsWarned) setStatus(`Couldn't save settings: ${e instanceof Error ? e.message : String(e)}. Changes last until you close the app.`, 'warn');
    settingsWarned = true;
  }
}
let settingsWarned = false;
