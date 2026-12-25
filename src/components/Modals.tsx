import { lazy, Suspense, type ComponentType, type LazyExoticComponent } from 'react';
import { useStore } from '../state/store';

type ModalId = NonNullable<ReturnType<typeof useStore.getState>['modal']>;

function load<K extends string>(loader: () => Promise<Record<K, ComponentType>>, name: K): LazyExoticComponent<ComponentType> {
  return lazy(() => loader().then((m) => ({ default: m[name] })));
}

const legal = load(() => import('./NoticesDialog'), 'NoticesDialog');

const DIALOGS: Record<ModalId, LazyExoticComponent<ComponentType>> = {
  models: load(() => import('./ModelManager'), 'ModelManager'),
  sync: load(() => import('./SyncDialog'), 'SyncDialog'),
  engine: load(() => import('./EngineDialog'), 'EngineDialog'),
  glossary: load(() => import('./GlossaryDialog'), 'GlossaryDialog'),
  workinfo: load(() => import('./WorkInfoDialog'), 'WorkInfoDialog'),
  export: load(() => import('./ExportDialog'), 'ExportDialog'),
  settings: load(() => import('./SettingsDialog'), 'SettingsDialog'),
  notices: legal,
  license: legal,
  privacy: legal,
  timing: load(() => import('./TimingDialog'), 'TimingDialog'),
  queue: load(() => import('./QueueDialog'), 'QueueDialog'),
  batchFixes: load(() => import('./BatchFixesDialog'), 'BatchFixesDialog'),
  relisten: load(() => import('./RelistenDialog'), 'RelistenDialog'),
  relistenResults: load(() => import('./RelistenDialog'), 'RelistenResultsDialog'),
  receipt: load(() => import('./ReceiptDialog'), 'ReceiptDialog'),
  aiReview: load(() => import('./AiReviewDialog'), 'AiReviewDialog'),
  sourceReview: load(() => import('./SourceReviewDialog'), 'SourceReviewDialog'),
  compare: load(() => import('./CompareDialog'), 'CompareDialog'),
  seriesHub: load(() => import('./SeriesHubDialog'), 'SeriesHubDialog'),
  series: load(() => import('./SeriesDialog'), 'SeriesDialog'),
  alternatives: load(() => import('./AlternativesDialog'), 'AlternativesDialog'),
  backups: load(() => import('./BackupsDialog'), 'BackupsDialog'),
  lineTypes: load(() => import('./LineTypesDialog'), 'LineTypesDialog'),
};

export function Modals() {
  const modal = useStore((s) => s.modal);
  const Current = modal ? DIALOGS[modal] : null;
  return Current ? (
    <Suspense fallback={null}>
      <Current />
    </Suspense>
  ) : null;
}
