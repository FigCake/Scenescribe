import { t } from '../lib/i18n';
import { useEffect, useState } from 'react';
import { set, useStore } from '../state/store';
import * as native from '../lib/native';
import { restoreBackup } from '../state/projectFile';
import { compareWithBackup } from '../state/compare';
import { baseName } from '../lib/paths';
import { formatBytes, uiLocale } from '../lib/format';

export function BackupsDialog() {
  const open = useStore((s) => s.modal === 'backups');
  const path = useStore((s) => s.path);
  const [list, setList] = useState<native.Backup[] | null>(null);
  const close = () => set({ modal: null });

  useEffect(() => {
    if (!open || !path) return;
    setList(null);
    void native
      .listBackups(path)
      .then(setList)
      .catch(() => setList([]));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !useStore.getState().dialog) close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, path]);

  if (!open || !path) return null;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={t('Restore Backup')}>
        <div className="modal-title">{t('Restore Backup')}</div>
        <div className="modal-body">
          <p className="note">
            Earlier versions of {baseName(path, true)}, kept each time you save (autosave at most every 10 minutes). The newest 10 are kept.
          </p>
          {list === null ? (
            <p className="muted">Loading…</p>
          ) : list.length === 0 ? (
            <p className="muted">No backups yet. One is made the next time this project is saved.</p>
          ) : (
            <table className="grid-table">
              <tbody>
                {list.map((b) => (
                  <tr key={b.path}>
                    <td>{new Date(b.savedAt).toLocaleString(uiLocale())}</td>
                    <td className="muted">{formatBytes(b.size)}</td>
                    <td style={{ textAlign: 'right' }}>
                      <button className="btn small" onClick={() => void compareWithBackup(b.path, b.savedAt)}>
                        {t('Compare')}
                      </button>{' '}
                      <button className="btn small" onClick={() => void restoreBackup(b.path, b.savedAt)}>
                        {t('Restore')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="modal-buttons">
          <button className="btn primary" onClick={close}>
            {t('Close')}
          </button>
        </div>
      </div>
    </div>
  );
}
