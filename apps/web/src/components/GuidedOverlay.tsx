import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';

import { useMe, useUpdatePreferences } from '../auth/useAuth';
import { GUIDED_REPLAY_EVENT, guidedScreenFor, markSeen, wasSeen } from '../guided/guidedContent';
import { t } from '../i18n';
import { GuidedCard } from './GuidedCard';

/**
 * Guided onboarding (D7): a paper-style interstitial shown the first time per
 * browser session a screen kind is opened, while the user's guided mode is on.
 * Continue marks the screen as seen; the quiet link switches guided mode off
 * for the account (persisted server-side, toggle in the user menu).
 */
export function GuidedOverlay() {
  const location = useLocation();
  const { data: user } = useMe();
  const preferences = useUpdatePreferences();
  // Re-evaluated on every navigation; dismissing bumps `tick` to re-render.
  const [, setTick] = useState(0);

  const screen = guidedScreenFor(location.pathname);
  const visible = Boolean(user?.guidedMode && screen && !wasSeen(screen.kind));

  useEffect(() => {
    function onReplay() {
      setTick((n) => n + 1);
    }
    window.addEventListener(GUIDED_REPLAY_EVENT, onReplay);
    return () => window.removeEventListener(GUIDED_REPLAY_EVENT, onReplay);
  }, []);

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
        dismiss();
        preferences.mutate({ guidedMode: false });
      }}
      disableLabel={t('guided.disable')}
    />
  );
}
