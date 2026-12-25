import { t } from '../lib/i18n';
import * as SR from '../state/sourceReview';
import { updateProject, useStore } from '../state/store';
import { Help } from '../components/common';
import { JobProgress } from '../components/JobProgress';

export function HintSection() {
  const hints = useStore((s) => s.project.recognitionHints);
  return (
    <div className="section">
      <div className="section-head">
        <span className="label">{t('Recognition Hints')}</span>
        <Help title="Recognition Hints">{`Character names, places, and proper nouns in the original spelling help recognition.
Separate with commas or line breaks.`}</Help>
      </div>
      <textarea
        rows={3}
        value={hints}
        placeholder="Names, places (original spelling)"
        onChange={(e) => updateProject((p) => ({ ...p, recognitionHints: e.target.value }))}
      />
    </div>
  );
}

export function SourceReviewSection() {
  const cues = useStore((s) => s.project.cues);
  const job = useStore((s) => s.job);
  const spellings = useStore((s) => s.project.spellingSuggestions);
  const found = cues.filter((c) => c.srcReview).length;
  const lines = cues.filter((c) => c.text.trim()).length;
  const running = job?.label === 'Source Review';
  if (!lines) return null;
  return (
    <div className="section">
      <div className="section-head">
        <span className="label">{t('Source Review')}</span>
        <Help title="Source Review">{`The AI reads the transcript and finds two things:
· Name spellings: the same name written differently (e.g. Jon / John). Fix all at once; added to recognition hints.
· Misheard lines: words that don't fit the context, with a suggested fix.
The AI doesn't hear the audio; it judges from context. Re-transcribe the line to confirm.
Only the source text is sent, so it costs less than translation. Uses the translation engine.`}</Help>
      </div>
      {running ? (
        <JobProgress />
      ) : (
        <div className="row">
          <button className="btn" disabled={!!job} onClick={() => void SR.startSourceReview()}>
            {t('Start Source Review')}
          </button>
          <button className="btn" disabled={!found && !spellings.length} onClick={SR.openSourceReview}>
            {t('Results')}{found + spellings.length ? ` (${found + spellings.length})` : ''}
          </button>
        </div>
      )}
    </div>
  );
}
