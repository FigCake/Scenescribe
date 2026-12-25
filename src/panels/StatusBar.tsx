import { t } from '../lib/i18n';
import { useStore } from '../state/store';
import { StatusJob } from '../components/JobProgress';
import { engineLabel } from '../lib/engines';
import { uiLocale } from '../lib/format';

export function StatusBar() {
  const status = useStore((s) => s.status);
  const cues = useStore((s) => s.project.cues.length);
  const dirty = useStore((s) => s.dirty);
  const path = useStore((s) => s.path);
  const savedAt = useStore((s) => s.savedAt);
  const autosave = useStore((s) => s.settings.autosave);
  const onTop = useStore((s) => s.settings.alwaysOnTop);
  const job = useStore((s) => !!s.job);
  const engine = useStore((s) => s.settings.engine);
  const exported = useStore((s) => s.exportedRevision === s.revision);

  let saveText: string;
  if (dirty) saveText = path && autosave ? 'Saving…' : exported ? 'Exported' : '';
  else if (savedAt) saveText = `Saved ${new Date(savedAt).toLocaleTimeString(uiLocale(), { hour: '2-digit', minute: '2-digit' })}`;
  else saveText = path ? 'Saved' : 'New project';

  return (
    <footer className="statusbar">
      <div>
        <span className={`dot ${status?.kind ?? ''}`} />
        <span className="msg" title={status?.text}>
          {status?.text ?? 'Ready'}
        </span>
      </div>
      {job && (
        <div>
          <StatusJob />
        </div>
      )}
      {onTop && <div>{t('Always on Top')}</div>}
      <div>
        <span>
          <span className="num">{cues.toLocaleString(uiLocale())}</span> lines
        </span>
      </div>
      <div>{t('Engine')}: {engineLabel(engine)}</div>
      {saveText && (
        <div title={exported ? 'Exported after the last edit. You won\'t be asked to save on exit.' : undefined}>
          {saveText}
        </div>
      )}
    </footer>
  );
}
