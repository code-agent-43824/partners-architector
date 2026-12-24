import { type FormEvent, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { apiErrorMessage } from '../../api/errors';
import { MIN_PARTNERS } from '../../api/partners';
import type { Session, SessionKind } from '../../api/sessions';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { QuestionnaireStatus } from '../../components/QuestionnaireStatus';
import { t, type TranslationKey } from '../../i18n';
import type { CompletionState } from '../../lib/completion';
import { usePartners } from '../../partnerships/partnerHooks';
import { useQuestionnaireSummary } from '../../partnerships/questionnaireHooks';
import {
  useCompleteSession,
  useCompletionCheck,
  useCreateSession,
  useDeleteSession,
  useReopenSession,
  useSessions,
  useStartSession,
} from '../../partnerships/sessionHooks';

const kindLabelKey: Record<SessionKind, TranslationKey> = {
  initial: 'sessions.kind.initial',
  review: 'sessions.kind.review',
};
const statusLabelKey: Record<Session['status'], TranslationKey> = {
  draft: 'sessions.status.draft',
  in_progress: 'sessions.status.in_progress',
  completed: 'sessions.status.completed',
};

function sessionLabel(session: Session): string {
  return session.title?.trim() ? session.title : t(kindLabelKey[session.kind]);
}

/**
 * Step 3 of the partnership card: sessions with an EXPLICIT primary action per
 * row — «Начать сессию» starts a draft and opens the scenario; «Открыть
 * сессию» jumps into the running one (owner request, D8).
 */
export function SessionsStep() {
  const { id: partnershipId = '' } = useParams();
  const navigate = useNavigate();
  const list = useSessions(partnershipId);
  const partners = usePartners(partnershipId);
  const create = useCreateSession(partnershipId);
  const start = useStartSession(partnershipId);
  const complete = useCompleteSession(partnershipId);
  const remove = useDeleteSession(partnershipId);
  const questionnaire = useQuestionnaireSummary(partnershipId);

  const [kind, setKind] = useState<SessionKind>('initial');
  const [title, setTitle] = useState('');
  const [baselineSessionId, setBaselineSessionId] = useState('');
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [confirmStart, setConfirmStart] = useState<Session | null>(null);
  const reopen = useReopenSession(partnershipId);
  const check = useCompletionCheck(partnershipId);

  const sessions = list.data ?? [];
  const partnerCount = partners.data?.length ?? 0;
  const canStart = partnerCount >= MIN_PARTNERS;
  const reviewWithoutBaseline = kind === 'review' && !baselineSessionId;

  const actionError = start.error ?? check.error ?? complete.error ?? reopen.error ?? remove.error;

  function scenarioPath(sessionId: string) {
    return `/partnerships/${partnershipId}/sessions/${sessionId}`;
  }

  function startNow(session: Session) {
    start.mutate(session.id, { onSuccess: () => navigate(scenarioPath(session.id)) });
  }

  /**
   * D10: warn before working on the questions when the pre-session
   * questionnaire is not in yet — the architect decides, nothing is blocked.
   */
  function onStart(session: Session) {
    if (questionnaire.data?.incomplete) {
      setConfirmStart(session);
      return;
    }
    startNow(session);
  }

  function onCreate(event: FormEvent) {
    event.preventDefault();
    create.mutate(
      {
        kind,
        title: title.trim() || undefined,
        baselineSessionId: kind === 'review' ? baselineSessionId : undefined,
      },
      {
        onSuccess: () => {
          setTitle('');
          setBaselineSessionId('');
        },
      },
    );
  }

  return (
    <section>
      {partnerCount < MIN_PARTNERS ? <p className="muted">{t('sessions.needPartners')}</p> : null}
      <QuestionnaireStatus partnershipId={partnershipId} />
      {list.isLoading ? <p className="muted">{t('common.loading')}</p> : null}
      {list.isError ? <p className="error">{apiErrorMessage(list.error)}</p> : null}
      {list.data && sessions.length === 0 ? <p className="muted">{t('sessions.empty')}</p> : null}

      <ul className="list">
        {sessions.map((session) => (
          <li key={session.id} className="list-item session-row">
            <span className="partner-name">
              <Link className="list-item-title" to={scenarioPath(session.id)}>
                {sessionLabel(session)}
              </Link>
              <span className="muted"> · {t(kindLabelKey[session.kind])}</span>
            </span>
            <span className={`badge badge-${session.status}`}>
              {t(statusLabelKey[session.status])}
            </span>
            <div className="partner-actions">
              {session.status === 'draft' ? (
                <button
                  type="button"
                  onClick={() => onStart(session)}
                  disabled={!canStart || start.isPending}
                  title={canStart ? undefined : t('sessions.needPartners')}
                >
                  {t('steps.startSession')}
                </button>
              ) : null}
              {session.status === 'in_progress' ? (
                <Link className="button-primary" to={scenarioPath(session.id)}>
                  {t('steps.openSession')}
                </Link>
              ) : null}
              {session.status === 'completed' ? (
                <Link className="button-secondary" to={scenarioPath(session.id)}>
                  {t('steps.viewSession')}
                </Link>
              ) : null}
              {session.status === 'in_progress' ? (
                <button
                  type="button"
                  className="link"
                  onClick={() => check.mutate(session.id)}
                  disabled={complete.isPending}
                >
                  {t('sessions.complete')}
                </button>
              ) : null}
              {session.status === 'completed' ? (
                <button
                  type="button"
                  className="link"
                  onClick={() => reopen.mutate(session.id)}
                  disabled={reopen.isPending}
                >
                  {t('sessions.reopen')}
                </button>
              ) : null}
              <button
                type="button"
                className="link danger-link"
                onClick={() => setDeleteId(session.id)}
              >
                {t('sessions.delete')}
              </button>
            </div>
          </li>
        ))}
      </ul>
      {actionError ? <p className="error">{apiErrorMessage(actionError)}</p> : null}
      {check.data && !check.data.saved ? (
        <p className="error">{t('sessions.completeUnsaved')}</p>
      ) : null}

      <form className="card form-panel" onSubmit={onCreate}>
        <h3>{t('sessions.new')}</h3>
        <label>
          {t('sessions.kindLabel')}
          <select value={kind} onChange={(event) => setKind(event.target.value as SessionKind)}>
            <option value="initial">{t('sessions.kind.initial')}</option>
            <option value="review">{t('sessions.kind.review')}</option>
          </select>
        </label>
        {kind === 'review' ? (
          <label>
            {t('sessions.baselineLabel')}
            <select
              value={baselineSessionId}
              onChange={(event) => setBaselineSessionId(event.target.value)}
            >
              <option value="">{t('sessions.baselinePlaceholder')}</option>
              {sessions.map((session) => (
                <option key={session.id} value={session.id}>
                  {sessionLabel(session)} ({t(statusLabelKey[session.status])})
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label>
          {t('sessions.titleLabel')}
          <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} />
        </label>
        <button type="submit" disabled={create.isPending || reviewWithoutBaseline}>
          {t('sessions.create')}
        </button>
        {reviewWithoutBaseline ? <p className="muted">{t('sessions.baselineHint')}</p> : null}
        {create.isError ? <p className="error">{apiErrorMessage(create.error)}</p> : null}
      </form>

      {confirmStart ? (
        <ConfirmDialog
          title={t('poll.startAnyway')}
          message={t('poll.startAnywayConfirm')}
          confirmLabel={t('poll.startConfirmYes')}
          busy={start.isPending}
          onCancel={() => setConfirmStart(null)}
          onConfirm={() => {
            const session = confirmStart;
            setConfirmStart(null);
            startNow(session);
          }}
        />
      ) : null}

      {check.data?.saved ? (
        <ConfirmDialog
          title={t('sessions.completeTitle')}
          message={t('sessions.completeHint')}
          confirmLabel={t('sessions.complete')}
          busy={complete.isPending}
          onCancel={() => check.reset()}
          onConfirm={() =>
            complete.mutate(check.data.sessionId, { onSettled: () => check.reset() })
          }
        >
          <CompletionWarnings state={check.data.state} />
        </ConfirmDialog>
      ) : null}

      {deleteId ? (
        <ConfirmDialog
          title={t('sessions.delete')}
          message={t('sessions.deleteConfirm')}
          confirmLabel={t('sessions.delete')}
          danger
          busy={remove.isPending}
          onCancel={() => setDeleteId(null)}
          onConfirm={() =>
            remove.mutate(deleteId, {
              onSuccess: () => setDeleteId(null),
            })
          }
        />
      ) : null}
    </section>
  );
}

/** What is still open (FR-2.5); completing is the architect's decision either way. */
function CompletionWarnings({ state }: { state: CompletionState }) {
  const warnings = [
    state.open > 0
      ? `${t('sessions.completeOpen')}: ${state.open}` +
        (state.openHeavy > 0 ? `, ${t('sessions.completeOpenHeavy')}: ${state.openHeavy}` : '')
      : null,
    state.unconfirmed > 0 ? `${t('sessions.completeUnconfirmed')}: ${state.unconfirmed}` : null,
    state.waiting.length > 0
      ? `${t('sessions.completeWaiting')}: ` +
        state.waiting
          .map(({ block, on }) => `№${block} (${on.map((n) => `№${n}`).join(', ')})`)
          .join('; ')
      : null,
    state.sharesTotal !== null ? `${t('sessions.completeShares')}: ${state.sharesTotal}%` : null,
  ].filter((warning) => warning !== null);
  return warnings.length > 0 ? (
    <ul className="warn-text">
      {warnings.map((warning) => (
        <li key={warning}>{warning}</li>
      ))}
    </ul>
  ) : null;
}
