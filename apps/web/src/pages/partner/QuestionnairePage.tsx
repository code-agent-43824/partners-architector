import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { apiErrorMessage } from '../../api/errors';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { t, type TranslationKey } from '../../i18n';
import { type SaveQueue, useSaveState } from '../../lib/saveQueue';
import {
  type AnswerInput,
  type CabinetQuestion,
  type Importance,
  useAnswerSaveQueue,
  useCabinet,
  useSubmitQuestionnaire,
} from '../../partner/cabinetHooks';
import { CabinetError } from './CabinetError';

const IMPORTANCE_OPTIONS: { value: Importance; labelKey: TranslationKey }[] = [
  { value: 'low', labelKey: 'questionnaire.importance.low' },
  { value: 'medium', labelKey: 'questionnaire.importance.medium' },
  { value: 'high', labelKey: 'questionnaire.importance.high' },
];

/**
 * The questionnaire itself (D10): the same 30 methodology questions the
 * session will walk through. The partner marks how important each one is for
 * them and may already put down their own answer. Everything autosaves.
 */
export function QuestionnairePage() {
  const { token = '' } = useParams();
  const query = useCabinet(token);
  const submit = useSubmitQuestionnaire(token);
  const queue = useAnswerSaveQueue(token);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [unsaved, setUnsaved] = useState(false);

  async function onSubmit() {
    setSubmitting(true);
    // «Отправить» promises the architect every answer, so all must be saved.
    const allSaved = await queue.flushAll();
    setSubmitting(false);
    setUnsaved(!allSaved);
    if (allSaved) {
      submit.mutate(undefined, { onSuccess: () => setConfirmSubmit(false) });
    } else {
      setConfirmSubmit(false);
    }
  }

  if (query.isLoading) {
    return <p className="muted">{t('common.loading')}</p>;
  }
  if (!query.data) {
    return <CabinetError error={query.error} onRetry={() => void query.refetch()} />;
  }

  const cabinet = query.data;
  const groups: { category: string; items: CabinetQuestion[] }[] = [];
  for (const question of cabinet.questions) {
    let group = groups.find((entry) => entry.category === question.category);
    if (!group) {
      group = { category: question.category, items: [] };
      groups.push(group);
    }
    group.items.push(question);
  }

  return (
    <>
      <Link className="link" to={`/q/${token}`}>
        {t('questionnaire.back')}
      </Link>
      <h1>{t('questionnaire.title')}</h1>
      <p className="muted">
        {t('cabinet.markedOf')}: {cabinet.marked} / {cabinet.total} · {t('cabinet.answered')}:{' '}
        {cabinet.answered}
      </p>
      <p className="cabinet-lead">{t('questionnaire.lead')}</p>

      {cabinet.closed ? <p className="closed-notice">{t('cabinet.closed')}</p> : null}
      <fieldset className="plain" disabled={cabinet.closed}>
        {groups.map((group) => (
          <section key={group.category} className="questionnaire-group">
            <h2 className="questionnaire-group-title">{group.category}</h2>
            {group.items.map((question) => (
              <QuestionCard key={question.id} queue={queue} question={question} />
            ))}
          </section>
        ))}
      </fieldset>

      {cabinet.closed ? null : (
        <section className="card questionnaire-submit">
          {cabinet.status === 'submitted' ? (
            <>
              <p>{t('questionnaire.submittedTitle')}</p>
              <p className="muted">{t('cabinet.submittedHint')}</p>
            </>
          ) : (
            <>
              <p>{t('questionnaire.submitLead')}</p>
              <button
                type="button"
                disabled={submit.isPending}
                onClick={() => setConfirmSubmit(true)}
              >
                {t('questionnaire.submit')}
              </button>
            </>
          )}
          {unsaved ? <p className="error">{t('questionnaire.unsaved')}</p> : null}
          {submit.isError ? <p className="error">{apiErrorMessage(submit.error)}</p> : null}
        </section>
      )}

      {confirmSubmit ? (
        <ConfirmDialog
          title={t('questionnaire.submit')}
          message={t('questionnaire.submitConfirm')}
          confirmLabel={t('questionnaire.submit')}
          busy={submitting || submit.isPending}
          onCancel={() => setConfirmSubmit(false)}
          onConfirm={() => void onSubmit()}
        />
      ) : null}
    </>
  );
}

function QuestionCard({
  queue,
  question,
}: {
  queue: SaveQueue<AnswerInput>;
  question: CabinetQuestion;
}) {
  const save = useSaveState(queue, question.id);
  // What is still on its way to the server shows as already entered.
  const { importance, text: initialText } = { ...question, ...queue.draft(question.id) };
  const [text, setText] = useState(initialText ?? '');

  function editText(value: string) {
    setText(value);
    queue.edit(question.id, { text: value });
  }

  function setImportance(value: Importance) {
    queue.edit(question.id, { importance: importance === value ? null : value }, 0);
  }

  return (
    <article className={`card q-card${importance ? ' marked' : ''}`}>
      <div className="q-head">
        <span className="q-num">{question.number}</span>
        <strong className="q-title">{question.title}</strong>
      </div>
      {question.prompt ? <p className="muted q-prompt">{question.prompt}</p> : null}

      <div className="q-importance">
        <span className="field-label">{t('questionnaire.importanceLabel')}</span>
        <span
          className="zone-picker"
          role="radiogroup"
          aria-label={t('questionnaire.importanceLabel')}
        >
          {IMPORTANCE_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={importance === option.value}
              className={`zone-option imp-${option.value}${
                importance === option.value ? ' selected' : ''
              }`}
              onClick={() => setImportance(option.value)}
            >
              {t(option.labelKey)}
            </button>
          ))}
        </span>
      </div>

      <label className="q-answer">
        {t('questionnaire.answerLabel')}
        <textarea
          value={text}
          rows={2}
          maxLength={4000}
          placeholder={t('questionnaire.answerPlaceholder')}
          onChange={(event) => editText(event.target.value)}
        />
      </label>

      <p className="q-state muted">
        {save.phase === 'saving'
          ? t('capture.saving')
          : save.phase === 'saved'
            ? t('capture.saved')
            : ''}
        {save.phase === 'error' ? (
          <>
            <span className="error">{t('capture.saveError')}</span>{' '}
            <button type="button" className="link" onClick={() => void queue.flush(question.id)}>
              {t('common.retry')}
            </button>
          </>
        ) : null}
      </p>
    </article>
  );
}
