import { t } from '../lib/i18n';
import { STEPS, updateLayout, useStore, type Step } from '../state/store';
import { TranscribePanel } from './TranscribePanel';
import { formatShortcut } from '../state/shortcuts';

import { WorkInfoPanel } from './WorkInfoPanel';
import { TranslatePanel } from './TranslatePanel';
import { ReviewPanel } from './ReviewPanel';
import { uiLocale } from '../lib/format';

export function SidePanel({ width }: { width: number }) {
  const step = useStore((s) => s.settings.layout.step);
  return (
    <aside className="side" style={{ width }}>
      <StepList />
      <div className="side-body" key={step}>
        {panelFor(step)}
      </div>
    </aside>
  );
}

function StepList() {
  const step = useStore((s) => s.settings.layout.step);
  const cues = useStore((s) => s.project.cues);
  const exported = useStore((s) => s.exportedRevision === s.revision && s.exportedRevision > 0);
  const translated = cues.reduce((n, c) => n + (c.tr.trim() ? 1 : 0), 0);
  const meta = (id: Step): { text: string; pct?: boolean } => {
    if (id === 1) return { text: cues.length ? `${cues.length.toLocaleString(uiLocale())}` : '' };
    if (id === 3) return cues.length ? { text: `${Math.floor((translated / cues.length) * 100)}%`, pct: true } : { text: '' };
    if (id === 4) return { text: exported ? '✓' : '' };
    return { text: '' };
  };
  return (
    <nav className="steps" aria-label={t('Steps')}>
      {STEPS.map((s) => {
        const m = meta(s.id);
        return (
          <button
            key={s.id}
            className={`step ${step === s.id ? 'active' : ''}`}
            aria-current={step === s.id ? 'step' : undefined}
            title={`${s.id}. ${t(s.label)} (${formatShortcut(`Mod+${s.id}`)})`}
            onClick={() => updateLayout({ step: s.id, sideOpen: true })}
          >
            <span className="n">{String(s.id).padStart(2, '0')}</span>
            <span className="l">{t(s.label)}</span>
            <span className={`meta ${m.pct ? 'pct' : ''}`}>{m.text}</span>
          </button>
        );
      })}
      <button className="icon-btn collapse" title="Collapse panel (Ctrl+B)" aria-label={t('Collapse Panel')} onClick={() => updateLayout({ sideOpen: false })}>
        «
      </button>
    </nav>
  );
}

function panelFor(step: Step) {
  switch (step) {
    case 1:
      return <TranscribePanel />;
    case 2:
      return <WorkInfoPanel />;
    case 3:
      return <TranslatePanel />;
    case 4:
      return <ReviewPanel />;
  }
}
