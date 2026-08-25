import { Outlet } from 'react-router-dom';

import { ConnectionBanner } from '../../components/ConnectionBanner';
import { t } from '../../i18n';
import { PartnerGuidedOverlay } from './PartnerGuidedOverlay';

/**
 * Shell of the partner cabinet (D10): the same paper styling as the architect
 * app, minus everything that belongs to an account — no user menu, no logout,
 * no navigation out of the cabinet. The secret link is the whole session.
 */
export function PartnerLayout() {
  return (
    <div className="page">
      <header className="topbar">
        <span className="brand">{t('appName')}</span>
        <span className="spacer" />
        <span className="muted partner-badge">{t('cabinet.badge')}</span>
      </header>
      <ConnectionBanner />
      <main className="content">
        <Outlet />
      </main>
      <PartnerGuidedOverlay />
    </div>
  );
}
