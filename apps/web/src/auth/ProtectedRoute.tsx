import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';

import { ApiError } from '../api/client';
import { apiErrorMessage } from '../api/errors';
import { t } from '../i18n';
import { useMe } from './useAuth';

/** Renders children only for an authenticated user; otherwise redirects to /login. */
export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { data, isLoading, error, refetch } = useMe();

  if (isLoading) {
    return <div className="centered muted">{t('common.loading')}</div>;
  }
  if (error instanceof ApiError && error.status === 401) {
    return <Navigate to="/login" replace />;
  }
  if (!data) {
    // A busy or unreachable server says nothing about the session.
    return (
      <div className="centered">
        <p className="error">{apiErrorMessage(error)}</p>
        <button type="button" onClick={() => void refetch()}>
          {t('common.retry')}
        </button>
      </div>
    );
  }
  return <>{children}</>;
}
