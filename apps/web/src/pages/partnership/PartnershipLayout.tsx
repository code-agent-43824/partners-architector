import { Link, NavLink, Outlet, useMatch, useNavigate, useParams } from 'react-router-dom';

import { ApiError } from '../../api/client';
import { apiErrorMessage } from '../../api/errors';
import { MIN_PARTNERS } from '../../api/partners';
import { t } from '../../i18n';
import { useTestImports } from '../../partnerships/compatHooks';
import { usePartnership } from '../../partnerships/hooks';
import { PARTNERSHIP_TAG_LABELS } from '../../partnerships/labels';
import { usePartners } from '../../partnerships/partnerHooks';
import { useSessions } from '../../partnerships/sessionHooks';

/**
 * Partnership card (D8, +compatibility step in D9): a shared header — name,
 * numbered stepper «Партнёрство · Участники · Совместимость · Сессии» and a
 * hero CTA into the running session — over four step sub-routes rendered in
 * the Outlet.
 */
export function PartnershipLayout() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const onAbout = useMatch('/partnerships/:id') !== null;
  const query = usePartnership(id);
  const partners = usePartners(id);
  const sessions = useSessions(id);
  const testImports = useTestImports(id);

  if (query.isLoading) {
    return <p className="muted">{t('common.loading')}</p>;
  }
  if (!query.data) {
    return (
      <p className="error">
        {query.error instanceof ApiError && query.error.status === 404
          ? t('detail.notFound')
          : apiErrorMessage(query.error)}
      </p>
    );
  }

  const partnership = query.data;
  const archived = partnership.status === 'archived';
  const tagLabels = partnership.typeTags.map((tag) => PARTNERSHIP_TAG_LABELS[tag]).join(', ');
  const partnersDone = (partners.data?.length ?? 0) >= MIN_PARTNERS;
  const compatDone = (testImports.data?.length ?? 0) > 0;
  const sessionsStarted = (sessions.data?.length ?? 0) > 0;
  const running = sessions.data?.find((session) => session.status === 'in_progress');

  const steps = [
    { to: `/partnerships/${id}`, end: true, label: t('steps.about'), done: true },
    {
      to: `/partnerships/${id}/partners`,
      end: false,
      label: t('steps.partners'),
      done: partnersDone,
    },
    {
      to: `/partnerships/${id}/compatibility`,
      end: false,
      label: t('steps.compatibility'),
      done: compatDone,
    },
    {
      to: `/partnerships/${id}/sessions`,
      end: false,
      label: t('steps.sessions'),
      done: sessionsStarted,
    },
  ];

  return (
    <>
      <button type="button" className="link" onClick={() => navigate('/')}>
        {t('partnerships.back')}
      </button>
      <div className="page-head">
        <div className="page-head-main">
          <h1>{partnership.name}</h1>
          <p className="muted">
            {partnership.status === 'archived'
              ? t('partnerships.status.archived')
              : t('partnerships.status.active')}
            {tagLabels ? ` · ${tagLabels}` : ''}
          </p>
        </div>
        {running ? (
          <Link
            className="button-primary hero-cta"
            to={`/partnerships/${id}/sessions/${running.id}`}
          >
            {t('steps.goToSession')}
          </Link>
        ) : null}
      </div>

      <nav className="stepper" aria-label={t('steps.navLabel')}>
        {steps.map((step, index) => (
          <NavLink
            key={step.to}
            to={step.to}
            end={step.end}
            className={({ isActive }) => `step${isActive ? ' active' : ''}`}
          >
            <span className={`step-num${step.done ? ' done' : ''}`} aria-hidden="true">
              {step.done && index > 0 ? '✓' : index + 1}
            </span>
            {step.label}
          </NavLink>
        ))}
      </nav>

      {archived ? <p className="closed-notice">{t('partnerships.archivedNotice')}</p> : null}
      {/* The first step stays usable: it holds «Восстановить». */}
      <fieldset className="plain" disabled={archived && !onAbout}>
        <Outlet />
      </fieldset>
    </>
  );
}
