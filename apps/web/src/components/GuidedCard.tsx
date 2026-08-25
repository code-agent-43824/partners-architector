import { useEffect } from 'react';
import { createPortal } from 'react-dom';

import type { GuidedScreen } from '../guided/guidedContent';
import { t } from '../i18n';

interface GuidedCardProps {
  screen: GuidedScreen;
  onContinue: () => void;
  onDisable: () => void;
  /** Label of the quiet «turn hints off» action (wording differs per audience). */
  disableLabel: string;
}

/**
 * The guided interstitial itself (D7). Kept free of any account or storage
 * concern so both the architect overlay and the partner cabinet overlay can
 * present exactly the same screen.
 */
export function GuidedCard({ screen, onContinue, onDisable, disableLabel }: GuidedCardProps) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onContinue();
      }
    }
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onContinue]);

  return createPortal(
    <div className="modal-overlay guided-overlay" onMouseDown={onContinue}>
      <div
        className="guided-card"
        role="dialog"
        aria-modal="true"
        aria-label={screen.title}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <p className="guided-kicker">{t('guided.kicker')}</p>
        <h2 className="guided-title">{screen.title}</h2>
        <p className="guided-lead">{screen.lead}</p>

        <p className="guided-section-title">{t('guided.howTitle')}</p>
        <ul className="guided-list">
          {screen.how.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>

        <p className="guided-section-title">{t('guided.futureTitle')}</p>
        <ul className="guided-list guided-future">
          {screen.future.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>

        <div className="guided-actions">
          <button type="button" className="link guided-off" onClick={onDisable}>
            {disableLabel}
          </button>
          <span className="spacer" />
          <button type="button" onClick={onContinue} autoFocus>
            {t('guided.continue')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
