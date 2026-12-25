import { t } from '../lib/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as V from '../state/voices';
import * as Ch from '../state/characters';
import { useStore } from '../state/store';
import { formatBytes, formatDuration } from '../lib/format';
import { Help } from '../components/common';
import { JobProgress } from '../components/JobProgress';

export function VoiceSection() {
  const project = useStore((s) => s.project);
  const job = useStore((s) => s.job);
  const flow = useStore((s) => s.flow);
  const models = useStore((s) => s.models);
  const sample = useStore((s) => s.voiceSample);
  const [advanced, setAdvanced] = useState(false);
  const audioRef = useRef<HTMLAudioElement>(null);
  const stats = useMemo(() => V.voiceStats(project), [project]);
  const characters = project.characters;
  const linked = project.voices.some((v) => v.characterId);

  useEffect(() => {
    if (sample?.url && audioRef.current) {
      audioRef.current.load();
      void audioRef.current.play().catch(() => {});
    }
  }, [sample]);

  if (project.cues.length === 0) return null;
  const vs = project.voiceSettings;
  const model = models?.find((m) => m.id === V.VOICE_MODEL_ID);
  const running = job && flow === 'voice';
  const unsure = project.cues.filter((c) => c.voiceFlag === 'unsure').length;
  const mixed = project.cues.filter((c) => c.voiceFlag === 'mixed').length;

  return (
    <div className="section">
      <div className="section-head">
        <span className="label">{t('Voice Detection')}</span>
        <Help title="Voice Detection">{`Groups lines by voice into Voice A, B, C… Name a voice to set it as the speaker of its lines. Merge voices that belong to the same person.
Runs entirely on this computer. Nothing is sent, except a one-time download of the voice model (about 28 MB) from Hugging Face.
Loud music, old recordings, and very short lines may be wrong. Uncertain lines appear dimmed.`}</Help>
      </div>

      <label className="field">
        <span>{t('Voices')}</span>
        <select
          value={vs.numVoices ?? ''}
          disabled={!!job}
          onChange={(e) => V.setVoiceSettings({ numVoices: e.target.value ? Number(e.target.value) : null })}
        >
          <option value="">{t('Auto')}</option>
          {Array.from({ length: 19 }, (_, i) => i + 2).map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <button className="link-btn" onClick={() => setAdvanced((a) => !a)}>
        {advanced ? '▾' : '▸'} {t('Advanced')}
      </button>
      {advanced && (
        <div className="advanced">
          <label className="field">
            <span>{t('Split Threshold')}</span>
            <span className="range">
              <input
                type="range"
                min={0.45}
                max={0.75}
                step={0.05}
                value={vs.threshold}
                disabled={!!job || vs.numVoices !== null}
                onChange={(e) => V.setVoiceSettings({ threshold: Number(e.target.value) })}
              />
              <span className="num">{vs.threshold.toFixed(2)}</span>
            </span>
          </label>
          <p className="note">
            Used only when Voices is Auto. Left splits into more voices; right merges more. Move right if one person is split into several voices.
          </p>
        </div>
      )}
      {model && !model.downloaded && <p className="note">Downloads the voice model ({formatBytes(model.size)}) on first use.</p>}

      {running ? (
        <div style={{ marginTop: 10 }}>
          <JobProgress />
        </div>
      ) : (
        <div className="row" style={{ marginTop: 10 }}>
          <button className="btn primary" disabled={!!job} onClick={() => void V.startVoices()}>
            {t(project.voices.length ? 'Detect Again' : 'Detect Voices')}
          </button>
          {project.voices.length > 0 && (
            <button className="btn" disabled={!!job} onClick={V.clearVoices}>
              {t('Clear Results')}
            </button>
          )}
        </div>
      )}

      {stats.length > 0 && (
        <div className="voice-list" role="list" aria-label={t('Voices')}>
          {stats.map((st) => (
            <div key={st.voice.id} className="voice-row" role="listitem">
              <span className="voice-chip" style={{ ['--vc' as string]: st.color }}>
                {st.voice.label}
              </span>
              <input
                className="voice-name"
                value={st.voice.name}
                placeholder={`${t('Voice')} ${st.voice.label}`}
                aria-label={`${t('Voice')} ${st.voice.label} ${t('Name')}`}
                onChange={(e) => V.renameVoice(st.voice.id, e.target.value)}
              />
              <span className="voice-meta mono" title="Lines · Speaking time">
                {st.cueCount} · {formatDuration(st.speechMs)}
              </span>
              <button
                className="btn small"
                disabled={!!job || !project.audioResult || st.samples.length === 0}
                title="Play a sample (a different line each click)"
                onClick={() => void V.playVoice(st.voice.id, sample?.voiceId === st.voice.id ? sample.n + 1 : 0)}
              >
                ▶ {t('Play')}
              </button>
              <select
                className="voice-char"
                value={st.voice.characterId ?? ''}
                disabled={!!job}
                aria-label={`${t('Voice')} ${st.voice.label} ${t('Character')}`}
                onChange={(e) => Ch.linkVoice(st.voice.id, e.target.value === 'new' ? 'new' : e.target.value || null)}
              >
                <option value="">{t('No Character')}</option>
                {characters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {`${t('Character')}: ${Ch.characterName(c)}`}
                  </option>
                ))}
                <option value="new">{`+ ${t('New Character')} "${V.voiceName(st.voice)}"`}</option>
              </select>
              <select
                className="voice-merge"
                value=""
                disabled={!!job || stats.length < 2}
                aria-label={`${t('Merge')} ${t('Voice')} ${st.voice.label}`}
                onChange={(e) => e.target.value && V.mergeVoice(st.voice.id, e.target.value)}
              >
                <option value="">{`${t('Merge')}…`}</option>
                {stats
                  .filter((o) => o.voice.id !== st.voice.id)
                  .map((o) => (
                    <option key={o.voice.id} value={o.voice.id}>
                      {`→ ${V.voiceName(o.voice)}`}
                    </option>
                  ))}
              </select>
            </div>
          ))}
          {sample && (
            <div className="player">
              <span className="tag">{V.voiceName(project.voices.find((v) => v.id === sample.voiceId) ?? { id: '', label: '?', name: '' })}</span>
              <audio ref={audioRef} src={sample.url || undefined} controls />
              <span className="muted voice-sample-text" title={sample.text}>
                {sample.text}
              </span>
            </div>
          )}
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn" disabled={!!job || !linked} onClick={Ch.applyVoiceSpeakers} title="Suggest speakers for lines of voices linked to characters">
              {t('Fill Speakers from Voices')}
            </button>
          </div>
          {(unsure > 0 || mixed > 0) && (
            <p className="note">
              {unsure > 0 && `${unsure} uncertain`}
              {unsure > 0 && mixed > 0 && ' · '}
              {mixed > 0 && `${mixed} with multiple voices`} — shown dimmed or with "+" in the table.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
