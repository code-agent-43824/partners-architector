import { useCallback, useState } from 'react';
import { useLocation } from 'react-router-dom';

import { GuidedCard } from '../../components/GuidedCard';
import { guidedScreenFor, markSeen, wasSeen } from '../../guided/guidedContent';
import { t } from '../../i18n';

/** Partners have no account, so their «hints off» choice lives in the browser. */
const OFF_KEY = 'psa_partner_guided_off';

function hintsOff(): boolean {
  try {
    return localStorage.getItem(OFF_KEY) === '1';
  } catch {
    return false;
  }
}

function turnHintsOff(): void {
  try {
    localStorage.setItem(OFF_KEY, '1');
  } catch {
    /* storage unavailable — hints simply keep showing */
  }
}

/**
 * The same guided interstitials as the architect sees (D7), for the partner
 * cabinet (D10). There is no account here: «once per browser session» comes
 * from sessionStorage and the off-switch from localStorage on this device.
 */
export function PartnerGuidedOverlay() {
  const location = useLocation();
  const [, setTick] = useState(0);

  const screen = guidedScreenFor(location.pathname);
  const visible = Boolean(screen && !hintsOff() && !wasSeen(screen.kind));

  const dismiss = useCallback(() => {
    if (screen) {
      markSeen(screen.kind);
      setTick((n) => n + 1);
    }
  }, [screen?.kind]);

  if (!visible || !screen) {
    return null;
  }

  return (
    <GuidedCard
      screen={screen}
      onContinue={dismiss}
      onDisable={() => {
        turnHintsOff();
        dismiss();
      }}
      disableLabel={t('guided.disable')}
    />
  );
}
