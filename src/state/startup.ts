import { isUiLang, langFromInstaller, setUiLang } from '../lib/i18n';
import * as native from '../lib/native';
import { checkForUpdatesOnStart } from './update';
import { parseProject, isProjectPath } from '../lib/project';
import { baseName } from '../lib/paths';
import { ask, generalDefault, newProjectFor, get, notify, set, setStatus, updateSettings, useStore, type AppSettings } from './store';
import { probeCurrentMedia, startJobListener } from './audio';
import { loadGpu, loadModels } from './models';
import { initQueue } from './queue';
import { pullSeries, startSeriesSync } from './seriesLink';
import { autosaveNow, confirmDiscard, openProject, parseRecovery, startAutosave } from './projectFile';
import { projectSwitched } from './session';
import { handleDrop } from './actions';
import { loadSettingsSafe, settingsUnread, startSettingsPersistence } from './settings';
import { startSpellingFollow } from './spelling';

export async function init() {
  let settings = await loadSettingsSafe();
  if (!isUiLang(settings.language)) {
    const fromInstaller = langFromInstaller(await native.installerLanguage().catch(() => null));
    settings = { ...settings, language: fromInstaller ?? 'en' };
  }
  setUiLang(settings.language ?? 'en');
  set({ settings, queue: { ...get().queue, items: settings.queueItems } });
  await native.setAlwaysOnTop(settings.alwaysOnTop).catch(() => {});

  await native
    .onOpenPath(() => {
      if (get().ready) void openLaunchPath();
    })
    .catch(() => {});
  const launch = await native.takeLaunchPath().catch(() => null);

  let recovered: string | null | undefined;
  let badRecovery = false;
  const rec = await native.loadRecovery().catch(() => {
    badRecovery = true;
    return null;
  });
  if (rec) {
    const r = parseRecovery(rec);
    try {
      set({ project: parseProject(r.project, generalDefault(settings)), path: r.path, dirty: true, revision: 1 });
      recovered = r.path;
    } catch {
      badRecovery = true;
    }
  }
  const keptRecovery = badRecovery ? await native.setAside('recovery').catch(() => null) : null;
  let launchOpened = false;
  if (recovered === undefined && launch && isProjectPath(launch)) launchOpened = await openProject(launch, { quiet: true });
  if (recovered === undefined && !launchOpened) await openStartProject(settings);

  set({ ready: true });
  void checkForUpdatesOnStart();
  startJobListener();
  void probeCurrentMedia();
  void loadModels().then(loadGpu);
  startAutosave();
  startSettingsPersistence();
  initQueue();
  startSpellingFollow();
  useStore.subscribe((s) => {
    if (s.project.cues.length > 0 && !s.settings.seenGuide) updateSettings((x) => ({ ...x, seenGuide: true }));
  });
  startSeriesSync();
  void pullSeries();
  await native.showWindow().catch(() => {});
  if (settingsUnread()) {
    await notify('Settings Not Loaded', "Your settings file couldn't be read, so the defaults are in use. API keys are not affected. The old file is kept next to the new one when settings are saved.");
  }
  if (badRecovery) {
    await notify('Recovery Not Loaded', `Changes from the last session couldn't be read.${keptRecovery ? ` The recovery file was kept: ${keptRecovery}` : ''}`);
  }
  if (recovered !== undefined) await offerRecovery(recovered, settings);
  if (launch && !launchOpened) await handleDrop([launch]);
  await openLaunchPath();
}

async function openLaunchPath() {
  if (get().dialog) {
    await new Promise<void>((done) => {
      const stop = useStore.subscribe((s) => {
        if (s.dialog) return;
        stop();
        done();
      });
    });
  }
  const path = await native.takeLaunchPath().catch(() => null);
  if (!path) return;
  if (!isProjectPath(path)) return handleDrop([path]);
  if (await confirmDiscard('opening another project')) await openProject(path);
}

async function openStartProject(settings: AppSettings) {
  if (settings.reopenLast && settings.lastProjectPath && (await openProject(settings.lastProjectPath, { quiet: true }))) return;
  set({ project: newProjectFor(settings), path: null, dirty: false, revision: get().revision + 1 });
}

async function offerRecovery(path: string | null, settings: AppSettings) {
  const name = path ? baseName(path, true) : 'Untitled';
  const answer = await ask({
    title: 'Unsaved Changes Found',
    message: `Scenescribe closed before changes to "${name}" were saved. Keep these changes?`,
    buttons: [
      { label: 'Keep', value: 'keep', kind: 'primary' },
      { label: 'Discard', value: 'discard', kind: 'danger' },
    ],
    cancelValue: 'keep',
  });
  if (answer === 'keep') {
    setStatus(path ? `Restored unsaved changes to ${name}.` : 'Restored unsaved work. Save to keep it.', 'warn');
    await autosaveNow();
    return;
  }
  await native.clearRecovery().catch(() => {});
  await openStartProject(settings);
  projectSwitched();
  void probeCurrentMedia(true);
}
