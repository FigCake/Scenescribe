import { t } from '../lib/i18n';
import { useEffect, useState } from 'react';
import { set, useStore } from '../state/store';
import * as native from '../lib/native';

const TITLES: Record<native.LegalDoc, string> = { notices: 'Open-Source Notices', license: 'License', privacy: 'Privacy' };

export function NoticesDialog() {
  const doc = useStore((s) => (s.modal === 'notices' || s.modal === 'license' || s.modal === 'privacy' ? s.modal : null));
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!doc) return;
    let alive = true;
    setText(null);
    setError('');
    native
      .readLegal(doc)
      .then((s) => alive && setText(s))
      .catch((e) => alive && setError(e instanceof Error ? e.message : String(e)));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !useStore.getState().dialog) set({ modal: null });
    };
    window.addEventListener('keydown', onKey);
    return () => {
      alive = false;
      window.removeEventListener('keydown', onKey);
    };
  }, [doc]);

  if (!doc) return null;
  const title = t(TITLES[doc]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && set({ modal: null })}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-title">{title}</div>
        <div className="modal-body">
          <p className="note">The same text is in the licenses folder of the installation.</p>
          {error ? <p className="error-text">{error}</p> : <pre className="notices mono">{text ?? 'Loading…'}</pre>}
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
