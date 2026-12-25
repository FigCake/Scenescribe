import { t } from '../lib/i18n';
import * as AR from '../state/aiReview';
import * as X from '../state/exportSubs';
import { useMemo, useState } from 'react';
import { JobProgress } from '../components/JobProgress';
import { get, set, useStore } from '../state/store';
import { Help } from '../components/common';

import { nextProblem, reviewCounts } from '../state/review';
import { checkSpelling } from '../state/spelling';
import * as LR from '../state/lineReview';
import * as N from '../state/notes';
import { checkedCount } from '../lib/lineReview';
import { uiLocale } from '../lib/format';

export function ReviewPanel() {
  const cues = useStore((s) => s.project.cues);
  const job = useStore((s) => s.job);
  const total = cues.filter((c) => c.text.trim()).length;
  const done = cues.filter((c) => c.text.trim() && c.tr.trim()).length;
  const off = cues.length === 0 || !!job;
  return (
    <>
      <LineReviewSection />
      <AiReviewSection />
      <CheckSection />
      <div className="section">
        <div className="section-head">
          <span className="label">{t('Export')}</span>
          <Help title="Export">{`A translated .srt is usually enough. Use .ass to include character colors and effects.
Overlapping times and missing translations are reported before saving. (Ctrl+E)`}</Help>
        </div>
        <p className="note">
          {done.toLocaleString(uiLocale())} / {total.toLocaleString(uiLocale())} translated{total > done ? ` · ${(total - done).toLocaleString(uiLocale())} missing` : ''}
        </p>
        <div className="row wrap">
          <button className="btn primary" disabled={off} onClick={() => X.openExport('tr')}>
            {t('Translated .srt')}
          </button>
          <button className="btn" disabled={off} onClick={() => X.openExport(get().exportKind === 'tr' ? 'dual' : undefined)}>
            {t('Other Formats…')}
          </button>
        </div>
      </div>
    </>
  );
}

function AiReviewSection() {
  const project = useStore((s) => s.project);
  const job = useStore((s) => s.job);
  const selected = useStore((s) => s.selectedCue);
  const [scope, setScope] = useState<AR.ReviewScope>('all');
  const found = project.cues.filter((c) => c.review).length;
  const count = useMemo(() => AR.reviewTargets(scope).length, [project.cues, scope, selected]); // eslint-disable-line react-hooks/exhaustive-deps
  const running = job?.label === 'AI Review';
  return (
    <div className="section">
      <div className="section-head">
        <span className="label">{t('AI Review')}</span>
        <Help title="AI Review">{`The AI rereads translated lines and flags only those that need changes, with a reason and a fix.
Checks: register shifts, names and forms of address, mistranslation, omissions or additions, awkward phrasing, spelling, untranslated lines.
Flagged lines are marked Review in the table. Apply or dismiss them in the results window. Costs about half a translation run.`}</Help>
      </div>
      <label className="field">
        <span>{t('Range')}</span>
        <select value={scope} disabled={!!job} onChange={(e) => setScope(e.target.value as AR.ReviewScope)}>
          <option value="all">{t('All Translated')}</option>
          <option value="fromSelected">{`${t('From Selected')} (#${selected + 1})`}</option>
        </select>
      </label>
      <p className="note">
        {count.toLocaleString(uiLocale())} lines to check{found ? ` · ${found.toLocaleString(uiLocale())} flagged` : ''}
      </p>
      {running ? (
        <JobProgress />
      ) : (
        <div className="row">
          <button className="btn primary" disabled={!!job || count === 0} onClick={() => void AR.startAiReview(scope)}>
            {t('Start AI Review')}
          </button>
          <button className="btn" disabled={!found} onClick={AR.openReviewResults}>
            {t('Results')}{found ? ` (${found})` : ''}
          </button>
        </div>
      )}
    </div>
  );
}

function CheckSection() {
  const project = useStore((s) => s.project);
  const spelling = useStore((s) => s.spelling);
  const job = useStore((s) => s.job);
  const counts = useMemo(() => reviewCounts(project, spelling), [project, spelling]);
  return (
    <div className="section">
      <div className="section-head">
        <span className="label">{t('Checks')}</span>
        <Help title="Checks">{`Marks on the translation column. Hover for details.
· Fast / Long: over the line length limit
· Term: glossary term not used
· Untranslated: source words left in the translation (except abbreviations)
· Typo: possible typo or repeated word
· Review: flagged by AI review
Check Spelling uses the Windows spell checker for the translation language: free and offline. Names in the glossary and character list are skipped, and marks update as you edit.`}</Help>
      </div>
      <p className="note">
        {counts.all.length
          ? `${counts.all.length.toLocaleString(uiLocale())} to check · ${counts.read.length} length · ${counts.glossary.length} term · ${counts.leftover.length} source left${spelling ? ` · ${counts.spell.length} typo` : ''}${counts.ai.length ? ` · ${counts.ai.length} AI review` : ''}${counts.src.length ? ` · ${counts.src.length} source review` : ''}`
          : 'No issues found.'}
      </p>
      <div className="row wrap">
        <button className="btn" disabled={!counts.all.length} onClick={() => nextProblem(counts.all)} title="F8">
          {t('Next Issue')}
        </button>
        <button className="btn" disabled={!project.cues.some((c) => c.tr.trim()) || !!job} onClick={() => void checkSpelling()}>
          {t('Check Spelling')}
        </button>
        <button className="btn" disabled={!project.cues.length} onClick={() => set({ modal: 'timing' })}>
          {t('Timing Cleanup…')}
        </button>
      </div>
    </div>
  );
}

function LineReviewSection() {
  const cues = useStore((s) => s.project.cues);
  const autoplay = useStore((s) => s.settings.reviewAutoplay);
  const checked = useMemo(() => checkedCount(cues), [cues]);
  const notes = useMemo(() => cues.reduce((n, c) => n + (c.note ? 1 : 0), 0), [cues]);
  const pct = cues.length ? Math.floor((checked / cues.length) * 100) : 0;
  return (
    <div className="section">
      <div className="section-head">
        <span className="label">{t('Line Review')}</span>
        <Help title="Line Review">{`Go through the subtitles line by line. F9 checks the selected line and moves to the next unchecked one; with a video, that line plays and stops at its end.
Shift+F9 removes the check. Checks are saved in the project. Retranslating a line clears its check.`}</Help>
      </div>
      <div className="meter" aria-label={`${pct}% checked`}>
        <span style={{ width: `${pct}%` }} />
      </div>
      <p className="note">
        {checked.toLocaleString(uiLocale())} / {cues.length.toLocaleString(uiLocale())} checked ({pct}%)
      </p>
      <div className="row">
        <button className="btn primary" disabled={!cues.length} onClick={LR.checkAndNext} title="F9">
          {t('Check and Next')}
        </button>
        <button className="btn" disabled={!cues.length} onClick={LR.goNextUnchecked}>
          {t('Next Unchecked')}
        </button>
        <button className="btn" disabled={!checked} onClick={() => void LR.clearChecks()}>
          {t('Clear Checks')}
        </button>
      </div>
      <label className="check small">
        <input type="checkbox" checked={autoplay} onChange={(e) => LR.setReviewAutoplay(e.target.checked)} />
        {t('Play Each Line')}
      </label>
      <div className="row">
        <button className="btn small" disabled={!cues.length} onClick={() => void N.editNote()} title="Ctrl+Shift+N">
          {t('Line Note…')}
        </button>
        <button className="btn small" disabled={!notes} onClick={N.nextNote} title="F7">
          {`${t('Next Note')} (${notes})`}
        </button>
      </div>
    </div>
  );
}
