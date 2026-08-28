import { Link } from 'react-router-dom';

import { t } from '../i18n';
import type { PartnerQuestionnaireStatus } from '../partnerships/questionnaireHooks';
import { useQuestionnaireSummary } from '../partnerships/questionnaireHooks';

/** Status chip wording per partner: «отправлен» / «в работе» / «не начат». */
export function inviteStateLabel(row: PartnerQuestionnaireStatus): {
  label: string;
  className: string;
} {
  if (row.status === 'submitted') {
    return { label: t('poll.submitted'), className: 'badge badge-agreed' };
  }
  if (row.marked > 0 || row.answered > 0) {
    return { label: t('poll.inProgress'), className: 'badge badge-in_progress' };
  }
  if (row.status === 'opened') {
    return { label: t('poll.opened'), className: 'badge badge-outline' };
  }
  return { label: t('poll.notStarted'), className: 'badge badge-outline' };
}

/**
 * Questionnaire readiness (D10): shown to the architect before working on
 * the questions, so an unfinished or untouched questionnaire is never a
 * surprise found mid-session.
 */
export function QuestionnaireStatus({ partnershipId }: { partnershipId: string }) {
  const summary = useQuestionnaireSummary(partnershipId);

  if (summary.isLoading || !summary.data || summary.data.partners.length === 0) {
    return null;
  }
  const data = summary.data;

  return (
    <section className={`card poll-readiness${data.incomplete ? ' warn' : ''}`}>
      <div className="poll-readiness-head">
        <h3>{t('poll.readiness')}</h3>
        <span className="muted">
          {t('poll.submitted')}: {data.submitted} / {data.total}
        </span>
      </div>

      <ul className="poll-rows">
        {data.partners.map((row) => {
          const state = inviteStateLabel(row);
          return (
            <li key={row.partnerId} className="poll-row">
              <span className="poll-name">{row.fullName}</span>
              <span className={state.className}>{state.label}</span>
              <span className="muted">
                {t('poll.marked')}: {row.marked} / {row.total} · {t('poll.answers')}: {row.answered}
              </span>
            </li>
          );
        })}
      </ul>

      <p className={data.incomplete ? 'poll-warning' : 'muted'}>
        {data.incomplete ? t('poll.incomplete') : t('poll.allReady')}
      </p>
      <p className="poll-summary-link">
        <Link className="link" to={`/partnerships/${partnershipId}/compatibility`}>
          {t('diverge.openLink')}
        </Link>
      </p>
    </section>
  );
}
