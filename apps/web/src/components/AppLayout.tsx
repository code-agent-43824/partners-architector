import { Link, Outlet, useNavigate } from 'react-router-dom';

import { UnsavedEditsError, useLogout } from '../auth/useAuth';
import { t } from '../i18n';
import { ConfirmDialog } from './ConfirmDialog';
import { ConnectionBanner } from './ConnectionBanner';
import { GuidedOverlay } from './GuidedOverlay';
import { UserMenu } from './UserMenu';

export function AppLayout() {
  const navigate = useNavigate();
  const logout = useLogout();

  function onLogout(discardEdits: boolean) {
    logout.mutate({ discardEdits }, { onSuccess: () => navigate('/login', { replace: true }) });
  }

  return (
    <div className="page">
      <header className="topbar">
        <Link className="brand" to="/">
          {t('appName')}
        </Link>
        <span className="spacer" />
        <UserMenu />
        <button type="button" disabled={logout.isPending} onClick={() => onLogout(false)}>
          {t('nav.logout')}
        </button>
      </header>
      <ConnectionBanner />
      <main className="content">
        <Outlet />
      </main>
      <GuidedOverlay />
      {logout.error instanceof UnsavedEditsError ? (
        <ConfirmDialog
          title={t('logout.unsavedTitle')}
          message={t('logout.unsaved')}
          confirmLabel={t('logout.discard')}
          danger
          onCancel={() => logout.reset()}
          onConfirm={() => onLogout(true)}
        />
      ) : null}
    </div>
  );
}
