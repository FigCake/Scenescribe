import { t } from '../lib/i18n';
import { useEffect, useMemo, useState } from 'react';
import * as Au from '../state/audio';
import * as Asr from '../state/asr';
import * as Models from '../state/models';
import { languageOptions, whisperLanguageName } from '../lib/languages';
import { updateProject, useStore } from '../state/store';
import { formatBytes, formatDuration } from '../lib/format';
import { Help } from '../components/common';
import { JobProgress } from '../components/JobProgress';
import { CLOUD_CHECKED_AT, CLOUD_MODELS, CLOUD_SENT_ITEMS, cloudCost, cloudModel, cloudService, type CloudModel } from '../lib/cloudAsr';

function CloudKeyRow({ model, duration, disabled }: { model: CloudModel; duration: number; disabled: boolean }) {
  const svc = cloudService(model.service);
  const [has, setHas] = useState<boolean | null>(null);
  const [key, setKey] = useState('');
  const [more, setMore] = useState(false);
  useEffect(() => {
    let alive = true;
    void Asr.cloudKeyStatus().then((k) => alive && setHas(!!k[model.service]));
    return () => {
      alive = false;
    };
  }, [model.service]);
  const save = async (value: string) => {
    if (await Asr.saveCloudKey(model.service, value)) {
      setKey('');
      setHas(!!(await Asr.cloudKeyStatus())[model.service]);
    }
  };
  return (
    <div className="cloud-asr">
      <div className="field">
        <span>{svc.name} {t('API Key')}</span>
        <div className="row" style={{ flex: 1 }}>
          <input
            type="password"
            autoComplete="off"
            value={key}
            disabled={disabled}
            placeholder={has ? t('Saved') : svc.sharedKey ? t('Shared with OpenAI') : t('Paste Key')}
            onChange={(e) => setKey(e.target.value)}
            style={{ flex: 1 }}
          />
          <button className="btn small" disabled={disabled || !key.trim()} onClick={() => void save(key)}>
            {t('Save')}
          </button>
          {has && (
            <button className="btn small danger" disabled={disabled} onClick={() => void save('')}>
              {t('Delete')}
            </button>
          )}
        </div>
      </div>
      <p className="note">
        {has === false && <span className="error-text">No key. </span>}Get a key: <span className="mono">{svc.keyUrl}</span>
        <br />
        {duration > 0 ? `Estimated cost: up to $${cloudCost(model, duration).toFixed(2)} for ${formatDuration(duration)} (usually less; only speech is sent). ` : ''}
        Fast without a GPU, but audio leaves this computer.{' '}
        <button className="link-btn" onClick={() => setMore((m) => !m)}>
          {more ? 'Hide' : 'Data and policy'}
        </button>
      </p>
      {more && (
        <div className="policy">
          <b>{t('Data Sent')}</b>
          <ul>
            {CLOUD_SENT_ITEMS.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
          <b>
            {svc.name} data policy <span className="muted">(checked {CLOUD_CHECKED_AT})</span>
          </b>
          <ul>
            {svc.policy.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
          <p className="mono muted">{svc.policyUrl}</p>
        </div>
      )}
    </div>
  );
}

export function RunSection() {
  const project = useStore((s) => s.project);
  const job = useStore((s) => s.job);
  const models = useStore((s) => s.models);
  const gpu = useStore((s) => s.gpu);
  const cuda = useStore((s) => s.cuda);
  const flow = useStore((s) => s.flow);
  const [advanced, setAdvanced] = useState(false);
  const languages = useMemo(languageOptions, []);
  if (!project.media.path) return null;

  const ready = Au.audioReady(project);
  const stale = !!project.audioResult && !ready;
  const asr = project.asr;
  const rec = Models.recommendModel(gpu, asr.device);
  const modelId = asr.modelId ?? rec.modelId;
  const model = models?.find((m) => m.id === modelId);
  const asrModels = (models ?? []).filter((m) => m.asr);
  const pkLang = Models.parakeetLanguage(project);
  const usingParakeet = Models.isParakeet(modelId);
  const cloud = cloudModel(modelId);
  const autoAccel = Models.resolveAccel(gpu, cuda, 'auto');
  const devName = autoAccel.label;
  const cudaOk = Models.cudaPossible(gpu, cuda);
  const running = job && flow !== 'voice' && (job.kind === 'transcribe' || job.kind === 'download' || job.kind === 'extract');

  return (
    <div className="section">
      <div className="section-head">
        <span className="label">{t('Transcription')}</span>
        <Help title="Transcription">{`Creates timed source subtitles from the audio. Extracts audio and downloads the model first if needed.
Only speech segments are processed, reducing hallucinated lines during music or silence.
If stopped, run again to resume. Uncertain lines get a red dot in the table.`}</Help>
      </div>

      <label className="field">
        <span>{t('Language')}</span>
        <select value={project.sourceLanguage} disabled={!!job} onChange={(e) => updateProject((p) => ({ ...p, sourceLanguage: e.target.value }))}>
          <option value="auto">{t('Auto-detect')}</option>
          {languages.map((l) => (
            <option key={l.code} value={l.code}>
              {l.name}
            </option>
          ))}
        </select>
      </label>
      {project.sourceLanguage === 'auto' && project.detectedLanguage && (
        <p className="note">
          Detected: <b>{whisperLanguageName(project.detectedLanguage)}</b>
        </p>
      )}

      <label className="field">
        <span>{t('Model')}</span>
        <select value={asr.modelId ?? ''} disabled={!!job} onChange={(e) => Asr.setAsr({ modelId: e.target.value || null })}>
          <option value="">{`${t('Recommended')} (${rec.modelId})`}</option>
          <optgroup label="Whisper (99)">
            {asrModels
              .filter((m) => m.engine !== 'parakeet')
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {`${m.id} · ${formatBytes(m.size)} · ${'●'.repeat(m.accuracy)}${'○'.repeat(5 - m.accuracy)}${m.downloaded ? ' · ✓' : ''}`}
                </option>
              ))}
          </optgroup>
          <optgroup label="Parakeet (25, CPU)">
            {asrModels
              .filter((m) => m.engine === 'parakeet')
              .map((m) => (
                <option key={m.id} value={m.id} disabled={!pkLang && asr.modelId !== m.id}>
                  {`${m.id} · ${formatBytes(m.size)}${m.downloaded ? ' · ✓' : ''}${pkLang ? '' : ' · choose a language first'}`}
                </option>
              ))}
          </optgroup>
          <optgroup label={t('Cloud (Paid)')}>
            {CLOUD_MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {`${m.label} · $${m.perHour}/h`}
              </option>
            ))}
          </optgroup>
        </select>
      </label>
      {cloud && <CloudKeyRow model={cloud} duration={project.audioResult?.durationMs ?? 0} disabled={!!job} />}
      <p className="note">
        {asr.modelId ? '' : rec.reason + ' '}
        {usingParakeet &&
          (pkLang
            ? `Parakeet transcribes ${whisperLanguageName(pkLang)} quickly without a GPU. Recognition hints aren't used. `
            : 'Parakeet supports 25 European languages only. Choose one of them, or use a Whisper model. ')}
        {model && !model.downloaded && `Downloads ${formatBytes(model.size)} on first use.`}
      </p>

      <label className="check">
        <input type="checkbox" checked={asr.multiLanguage && !cloud && !usingParakeet} disabled={!!job || !!cloud || usingParakeet} onChange={(e) => Asr.setAsr({ multiLanguage: e.target.checked })} />
        <span>
          {t('Multiple Languages')}{' '}
          <span className="muted">
            {cloud || usingParakeet
              ? '(Whisper models only)'
              : '(Detects the language of each segment. Slightly slower. For short phrases, select the line and use Edit → Re-transcribe.)'}
          </span>
        </span>
      </label>
      <label className="check">
        <input type="checkbox" checked={asr.keepSounds && !cloud && !usingParakeet} disabled={!!job || !!cloud || usingParakeet} onChange={(e) => Asr.setAsr({ keepSounds: e.target.checked })} />
        <span>
          {t('Sound Descriptions (SDH)')}{' '}
          <span className="muted">
            {cloud || usingParakeet
              ? '(Whisper models only)'
              : '(Keeps [music], (laughs) and the like for deaf and hard-of-hearing viewers, and translates them in brackets. Whisper adds them only sometimes; add missing ones by hand.)'}
          </span>
        </span>
      </label>

      {!cloud && (
        <>
          <label className="field">
            <span>{t('Device')}</span>
            <select value={usingParakeet ? 'cpu' : asr.device} disabled={!!job || usingParakeet} onChange={(e) => Asr.setAsr({ device: e.target.value })}>
              <option value="auto">{`${t('Auto')} (${devName})`}</option>
              {cudaOk &&
                gpu!.cuda.map((c) => (
                  <option key={`cuda${c.index}`} value={`cuda:${c.index}`}>
                    {`NVIDIA CUDA: ${c.name}${cuda!.installed ? '' : ' (download on first use)'}`}
                  </option>
                ))}
              {(gpu?.devices ?? []).map((d) => (
                <option key={d.index} value={`gpu:${d.index}`}>
                  {`GPU: ${d.name}${d.integrated ? ' (integrated)' : ''}`}
                </option>
              ))}
              <option value="cpu">{`CPU (${t('Slow')})`}</option>
            </select>
          </label>
          {gpu?.note && !usingParakeet && <p className="note">{gpu.note}</p>}
          {cudaOk && !cuda!.installed && !usingParakeet && (
            <p className="note">
              NVIDIA GPU detected. Download the CUDA files ({formatBytes(cuda!.downloadSize)}) for faster transcription.{' '}
              <button className="link-btn" disabled={!!job} onClick={() => void Models.downloadCuda()}>
                {t('Download CUDA')}
              </button>
            </p>
          )}
        </>
      )}

      <button className="link-btn" onClick={() => setAdvanced((a) => !a)}>
        {advanced ? '▾' : '▸'} {t('Advanced')}
      </button>
      {advanced && (
        <div className="advanced">
          <label className="field">
            <span>{t('Beam Size')}</span>
            <select value={asr.beamSize} disabled={!!job} onChange={(e) => Asr.setAsr({ beamSize: Number(e.target.value) })}>
              {[1, 2, 3, 5, 8].map((n) => (
                <option key={n} value={n}>
                  {n}
                  {n === 5 ? ` (${t('Default')})` : n === 1 ? ` (${t('Fastest')})` : n === 8 ? ` (${t('Most Thorough')})` : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t('Speech Threshold')}</span>
            <span className="range">
              <input
                type="range"
                min={0.3}
                max={0.7}
                step={0.05}
                value={asr.vadThreshold}
                disabled={!!job}
                onChange={(e) => Asr.setAsr({ vadThreshold: Number(e.target.value) })}
              />
              <span className="num">{asr.vadThreshold.toFixed(2)}</span>
            </span>
          </label>
          <p className="note">Lower picks up quieter speech; higher filters more music and noise.</p>
        </div>
      )}

      {running ? (
        <div style={{ marginTop: 10 }}>
          <JobProgress />
        </div>
      ) : (
        <>
          <div className="row" style={{ marginTop: 10 }}>
            <span className={`tag ${ready ? 'green' : stale ? 'red' : ''}`}>{t(ready ? 'Audio Ready' : stale ? 'Re-extract Needed' : 'No Audio')}</span>
            {ready && <span className="muted">{formatDuration(project.audioResult!.durationMs)} · 16 kHz mono</span>}
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn primary" disabled={!!job} onClick={() => void Asr.startTranscribe()}>
              {t('Transcribe')}
            </button>
            <button className="btn" disabled={!!job} onClick={() => void Au.extractAudio()}>
              {t(ready ? 'Re-extract Audio' : 'Extract Audio Only')}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
