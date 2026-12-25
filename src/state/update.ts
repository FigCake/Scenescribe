import * as native from '../lib/native';
import { isNewer } from '../lib/version';
import { alertError, ask, get, notify, updateSettings } from './store';

const DAY_MS = 24 * 3600_000;

export async function checkForUpdates(quiet = false) {
  let latest: string | null;
  try {
    latest = await native.latestVersion();
  } catch (e) {
    if (!quiet) await alertError("Couldn't Check for Updates", e);
    return;
  }
  const current = await native.appVersion().catch(() => '');
  if (latest && current && isNewer(latest, current)) {
    const answer = await ask({
      title: 'Update Available',
      message: `Scenescribe ${latest} is available. You have ${current}.`,
      buttons: [
        { label: 'Open Download Page', value: 'open', kind: 'primary' },
        { label: 'Later', value: 'later' },
      ],
      cancelValue: 'later',
    });
    if (answer === 'open') await native.openDownloadPage().catch((e) => alertError("Couldn't Open Download Page", e));
  } else if (!quiet) {
    await notify('No Updates', `Scenescribe ${current} is the latest version.`);
  }
}

export async function checkForUpdatesOnStart() {
  const s = get().settings;
  if (!s.checkUpdates || Date.now() - s.lastUpdateCheck < DAY_MS) return;
  updateSettings((x) => ({ ...x, lastUpdateCheck: Date.now() }));
  await checkForUpdates(true);
}
