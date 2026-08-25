import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { ConfirmDialog } from '../../components/ConfirmDialog';
import { t, type TranslationKey } from '../../i18n';
import {
  type CabinetQuestion,
  type Importance,
  useCabinet,
  useSaveAnswer,
  useSubmitQuestionnaire,
} from '../../partner/cabinetHooks';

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
  const [confirmSubmit, setConfirmSubmit] = useState(false);

  if (query.isLoading) {
    return <p className="muted">{t('common.loading')}</p>;
  }
  if (query.isError || !query.data) {
    return (
      <section className="card cabinet-invalid">
        <h1>{t('cabinet.invalidTitle')}</h1>
        <p className="muted">{t('cabinet.invalidHint')}</p>
      </section>
    );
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

      {groups.map((group) => (
        <section key={group.category} className="questionnaire-group">
          <h2 className="questionnaire-group-title">{group.category}</h2>
          {group.items.map((question) => (
            <QuestionCard key={question.id} token={token} question={question} />
          ))}
        </section>
      ))}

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
        {submit.isError ? <p className="error">{t('common.error')}</p> : null}
      </section>

      {confirmSubmit ? (
        <ConfirmDialog
          title={t('questionnaire.submit')}
          message={t('questionnaire.submitConfirm')}
          confirmLabel={t('questionnaire.submit')}
          busy={submit.isPending}
          onCancel={() => setConfirmSubmit(false)}
          onConfirm={() => submit.mutate(undefined, { onSuccess: () => setConfirmSubmit(false) })}
        />
      ) : null}
    </>
  );
}

function QuestionCard({ token, question }: { token: string; question: CabinetQuestion }) {
  const save = useSaveAnswer(token);
  const [text, setText] = useState(question.text ?? '');
  const [saved, setSaved] = useState(false);
  const savedTextRef = useRef(question.text ?? '');

  // Autosave the free-text answer with a short debounce, like the architect's
  // formulation editor; importance clicks save immediately.
  useEffect(() => {
    if (text === savedTextRef.current) {
      return;
    }
    const handle = setTimeout(() => {
      savedTextRef.current = text;
      save.mutate({ questionId: question.id, text }, { onSuccess: () => setSaved(true) });
    }, 800);
    return () => clearTimeout(handle);
  }, [text, question.id]);

  function setImportance(value: Importance) {
    const next = question.importance === value ? null : value;
    save.mutate({ questionId: question.id, importance: next }, { onSuccess: () => setSaved(true) });
  }

  return (
    <article className={`card q-card${question.importance ? ' marked' : ''}`}>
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
              aria-checked={question.importance === option.value}
              className={`zone-option imp-${option.value}${
                question.importance === option.value ? ' selected' : ''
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
          onChange={(event) => {
            setSaved(false);
            setText(event.target.value);
          }}
        />
      </label>

      <p className="q-state muted">
        {save.isPending ? t('capture.saving') : saved ? t('capture.saved') : ''}
        {save.isError ? <span className="error">{t('capture.saveError')}</span> : null}
      </p>
    </article>
  );
}
