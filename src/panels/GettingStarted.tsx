import { t } from '../lib/i18n';
import { useEffect, useState, type ReactNode } from 'react';
import * as A from '../state/actions';
import { keyStatus } from '../state/engine';
import { set, updateSettings, useStore } from '../state/store';

export function GettingStarted() {
  const hasModel = useStore((s) => !!s.models?.some((m) => m.asr && m.downloaded));
  const modal = useStore((s) => s.modal);
  const [hasKey, setHasKey] = useState(false);

  useEffect(() => {
    if (modal) return;
    let live = true;
    void keyStatus().then((k) => live && setHasKey(Object.values(k).some(Boolean)));
    return () => {
      live = false;
    };
  }, [modal]);

  return (
    <div className="box guide">
      <h3>{t('Getting Started')}</h3>
      <ol className="guide-steps">
        <Step n={1} done={hasModel} title={t('Download a Speech Model')} note="Transcription runs on this PC and needs a model once.">
          <button className="btn small" onClick={() => set({ modal: 'models' })}>
            {t('Speech Models…')}
          </button>
        </Step>
        <Step n={2} done={hasKey} title={t('Set Up Translation')} note="Optional. Add an API key to translate with AI.">
          <button className="btn small" onClick={() => set({ modal: 'engine' })}>
            {t('Translation Engines…')}
          </button>
        </Step>
        <Step n={3} done={false} title={t('Open a Video')} note="Or import existing subtitles. You can also drop files onto the window.">
          <button className="btn small primary" onClick={A.openMediaDialog}>
            {t('Open Video or Audio')}
          </button>
          <button className="btn small" onClick={A.importSubtitlesDialog}>
            {t('Import Source Subtitles')}
          </button>
        </Step>
      </ol>
      <button className="link-btn" onClick={() => updateSettings((s) => ({ ...s, seenGuide: true }))}>
        {t('Hide This Guide')}
      </button>
    </div>
  );
}

function Step({ n, done, title, note, children }: { n: number; done: boolean; title: string; note: string; children: ReactNode }) {
  return (
    <li className={done ? 'done' : ''}>
      <span className="num">{done ? '✓' : n}</span>
      <div>
        <div className="title">{title}</div>
        <div className="note">{note}</div>
        <div className="row">{children}</div>
      </div>
    </li>
  );
}
