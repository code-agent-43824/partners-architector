import { ApiError } from '../../api/client';
import { apiErrorMessage } from '../../api/errors';
import { t } from '../../i18n';

/** Only a 404 means that the link itself is wrong; anything else may pass. */
export function CabinetError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  if (error instanceof ApiError && error.status === 404) {
    return (
      <section className="card cabinet-invalid">
        <h1>{t('cabinet.invalidTitle')}</h1>
        <p className="muted">{t('cabinet.invalidHint')}</p>
      </section>
    );
  }
  return (
    <section className="card cabinet-invalid">
      <h1>{t('cabinet.unavailableTitle')}</h1>
      <p className="muted">{apiErrorMessage(error)}</p>
      <button type="button" onClick={onRetry}>
        {t('common.retry')}
      </button>
    </section>
  );
}
