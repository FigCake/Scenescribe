import { t } from '../lib/i18n';
import { useEffect } from 'react';
import * as Models from '../state/models';
import { set, useStore } from '../state/store';
import { formatBytes } from '../lib/format';
import type { ModelState } from '../lib/native';
import { JobProgress } from './JobProgress';
import MODEL_CREDITS from '../../third-party/models.json';

export function ModelManager() {
  const open = useStore((s) => s.modal === 'models');
  const models = useStore((s) => s.models);
  const gpu = useStore((s) => s.gpu);
  const cuda = useStore((s) => s.cuda);
  const job = useStore((s) => s.job);
  const device = useStore((s) => s.project.asr.device);

  useEffect(() => {
    if (!open) return;
    void Models.loadModels();
    void Models.loadCuda();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !useStore.getState().dialog) set({ modal: null });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;
  const rec = Models.recommendModel(gpu, device).modelId;
  const onCpu = Models.pickDevice(gpu, device) === null;
  const speedOf = (m: ModelState) => (onCpu ? m.cpuSpeed : m.speed);
  const used = (models ?? []).filter((m) => m.downloaded).reduce((n, m) => n + m.size, 0);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && set({ modal: null })}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-label={t('Speech Models')}>
        <div className="modal-title">{t('Speech Models')}</div>
        <div className="modal-body">
          <p>
            Larger models are more accurate but slower and use more GPU memory. Disk used: <b>{formatBytes(used)}</b>
          </p>
          <table className="grid-table">
            <thead>
              <tr>
                <th>{t('Model')}</th>
                <th>{t('Size')}</th>
                <th>{t('Accuracy')}</th>
                <th>{t('Speed')}</th>
                <th>{t('GPU Memory')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {(models ?? [])
                .filter((m) => m.asr)
                .map((m) => (
                  <tr key={m.id}>
                    <td>
                      <b>{m.id}</b>
                      {m.id === rec && <span className="tag green" style={{ marginLeft: 6 }}>{t('Recommended')}</span>}
                    </td>
                    <td className="mono">{formatBytes(m.size)}</td>
                    <td className="mono">{'●'.repeat(m.accuracy) + '○'.repeat(5 - m.accuracy)}</td>
                    <td className="mono">{'●'.repeat(speedOf(m)) + '○'.repeat(5 - speedOf(m))}</td>
                    <td className="mono">{m.engine === 'parakeet' ? 'CPU only · 25 European languages' : `~${formatBytes(m.vramMb * 1024 * 1024)}`}</td>
                    <td style={{ textAlign: 'right' }}>
                      {m.downloaded ? (
                        <button className="btn small danger" disabled={!!job} onClick={() => void Models.deleteModel(m.id)}>
                          {t('Delete')}
                        </button>
                      ) : (
                        <button className="btn small" disabled={!!job} onClick={() => void Models.downloadModel(m.id)}>
                          {t(m.partial > 0 ? 'Resume' : 'Download')}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
          {job?.kind === 'download' && (
            <div style={{ marginTop: 12 }}>
              <JobProgress />
            </div>
          )}
          {Models.cudaPossible(gpu, cuda) && (
            <div className="row" style={{ marginTop: 12, alignItems: 'center' }}>
              <span>
                <b>NVIDIA CUDA</b> ·{' '}
                {cuda!.installed ? `Installed (${formatBytes(cuda!.installedSize)})` : `Not installed (${formatBytes(cuda!.downloadSize)} from NVIDIA)`}
              </span>
              {cuda!.installed ? (
                <button className="btn small danger" disabled={!!job} onClick={() => void Models.removeCuda()}>
                  {t('Delete')}
                </button>
              ) : (
                <button className="btn small" disabled={!!job} onClick={() => void Models.downloadCuda()}>
                  {t('Download')}
                </button>
              )}
            </div>
          )}
          <p className="note" style={{ marginTop: 12 }}>
            Model credits:{' '}
            {MODEL_CREDITS.map((m) => `${m.name.replace(/ \(.*\)$/, '')} — ${m.author}, ${m.license.replace(/ \(.*\)$/, '')}`).join(' · ')}. NVIDIA does not endorse Scenescribe. Full
            notices: Help → About Scenescribe.
          </p>
          {gpu && (
            <p className="note" style={{ marginTop: 12 }}>
              GPU:{' '}
              {gpu.adapters.length
                ? gpu.adapters.map((a) => `${a.name}${a.vramMb ? ` (${formatBytes(a.vramMb * 1024 * 1024)})` : ''}`).join(', ')
                : 'not detected'}
              {gpu.devices.length ? ` · acceleration: ${gpu.devices.map((d) => d.name).join(', ')}` : ' · no acceleration (CPU)'}
            </p>
          )}
        </div>
        <div className="modal-buttons">
          <button className="btn" onClick={() => void Models.loadGpu()}>
            {t('Detect GPU Again')}
          </button>
          <button className="btn primary" onClick={() => set({ modal: null })}>
            {t('Close')}
          </button>
        </div>
      </div>
    </div>
  );
}
