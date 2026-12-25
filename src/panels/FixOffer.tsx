import { t } from '../lib/i18n';
import { useStore } from '../state/store';
import { acceptFix, declineFix } from '../state/repeatFix';
import { uiLocale } from '../lib/format';

export function FixOffer() {
  const o = useStore((s) => s.fixOffer);
  if (!o) return null;
  return (
    <div className="find-bar fix-offer" role="status">
      <div className="find-row">
        <span className="fix-text">
          Also replace “{o.from}” with “{o.to}” in {o.count.toLocaleString(uiLocale())} other {o.count === 1 ? 'line' : 'lines'}?
        </span>
        <button className="btn small primary" onClick={acceptFix}>
          {t('Replace All')}
        </button>
        <button className="btn small" onClick={declineFix}>
          {t('Not Now')}
        </button>
      </div>
    </div>
  );
}
