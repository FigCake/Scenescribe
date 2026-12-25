import { resetHistory } from './edit';
import { resetSyncView } from './sync';
import { set } from './store';
import { resetFixes } from './repeatFix';

export function projectSwitched() {
  resetHistory();
  resetSyncView();
  set({ spelling: null });
  resetFixes();
}
