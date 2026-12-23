import { Link, useParams } from 'react-router-dom';

import { t } from '../../i18n';
import { useCabinet } from '../../partner/cabinetHooks';
import { CabinetError } from './CabinetError';

/**
 * Partner cabinet home (D10): who this is for, what the questionnaire is for,
 * how far it has got, and one obvious way in.
 */
export function CabinetPage() {
  const { token = '' } = useParams();
  const query = useCabinet(token);

  if (query.isLoading) {
    return <p className="muted">{t('common.loading')}</p>;
  }
  if (!query.data) {
    return <CabinetError error={query.error} onRetry={() => void query.refetch()} />;
  }

  const cabinet = query.data;
  const started = cabinet.marked > 0 || cabinet.answered > 0;
  const percent = cabinet.total === 0 ? 0 : Math.round((cabinet.marked / cabinet.total) * 100);

  return (
    <>
      <p className="muted cabinet-case">{cabinet.partnershipName}</p>
      <h1>
        {t('cabinet.greeting')}, {cabinet.partnerName}
      </h1>
      <p className="cabinet-lead">{t('cabinet.lead')}</p>

      <section className="card cabinet-status">
        <div className="cabinet-status-head">
          <h2>{t('cabinet.statusTitle')}</h2>
          {cabinet.status === 'submitted' ? (
            <span className="badge badge-agreed">{t('cabinet.status.submitted')}</span>
          ) : started ? (
            <span className="badge badge-in_progress">{t('cabinet.status.inProgress')}</span>
          ) : (
            <span className="badge badge-outline">{t('cabinet.status.notStarted')}</span>
          )}
        </div>
        <div className="progress-bar" role="presentation">
          <span className="progress-fill" style={{ width: `${percent}%` }} />
        </div>
        <p className="muted">
          {t('cabinet.markedOf')}: {cabinet.marked} / {cabinet.total} · {t('cabinet.answered')}:{' '}
          {cabinet.answered}
        </p>
        {cabinet.closed ? (
          <p className="muted">{t('cabinet.closed')}</p>
        ) : cabinet.status === 'submitted' ? (
          <p className="muted">{t('cabinet.submittedHint')}</p>
        ) : null}
      </section>

      <div className="step-cta">
        <Link className="button-primary" to={`/q/${token}/questionnaire`}>
          {started ? t('cabinet.continue') : t('cabinet.start')}
        </Link>
      </div>

      <section className="card cabinet-privacy">
        <h3>{t('cabinet.privacyTitle')}</h3>
        <p className="muted">{t('cabinet.privacyText')}</p>
      </section>
    </>
  );
}
