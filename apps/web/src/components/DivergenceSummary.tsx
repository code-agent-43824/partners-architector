import { useState } from 'react';

import { apiErrorMessage } from '../api/errors';
import { t, type TranslationKey } from '../i18n';
import {
  type DivergenceLevel,
  type DivergenceQuestion,
  type DivergenceSummary as Summary,
  divergenceRank,
  initialsOf,
  useDivergences,
} from '../partnerships/questionnaireHooks';

const levelLabelKey: Record<DivergenceLevel, TranslationKey> = {
  strong: 'diverge.level.strong',
  moderate: 'diverge.level.moderate',
  aligned: 'diverge.level.aligned',
  insufficient: 'diverge.level.insufficient',
};

const importanceLabelKey = {
  low: 'questionnaire.importance.low',
  medium: 'questionnaire.importance.medium',
  high: 'questionnaire.importance.high',
} as const;

/**
 * Equal importance is not agreement: once a partner has written an answer, the
 * block loses the green until the architect has read what the answers say.
 */
function levelClass(question: DivergenceQuestion): string {
  const unread = question.level === 'aligned' && question.marks.some((mark) => mark.text !== null);
  return unread ? 'level-unread' : `level-${question.level}`;
}

function anchorId(number: number): string {
  return `diverge-q-${number}`;
}

/**
 * D11 (FR-11.4): the divergence summary. Three layers on one screen — the
 * headline numbers, a questions × partners matrix (the visual snapshot, in
 * the same language as the ПЕСП matrix), and the divergence cards with the
 * partners' own answers side by side.
 *
 * Only the importance spread is computed; answer texts are shown, never
 * compared automatically — the UI says so explicitly.
 */
export function DivergenceSummary({ partnershipId }: { partnershipId: string }) {
  const query = useDivergences(partnershipId);
  const [onlyDivergences, setOnlyDivergences] = useState(true);

  if (query.isLoading) {
    return <p className="muted">{t('common.loading')}</p>;
  }
  if (!query.data) {
    return <p className="error">{apiErrorMessage(query.error)}</p>;
  }

  const summary = query.data;
  const answered = summary.totals.respondingPartners;
  if (answered < 2) {
    return (
      <section className="card diverge">
        <h3>{t('diverge.title')}</h3>
        <p className="muted">{t('diverge.needTwo')}</p>
      </section>
    );
  }

  const diverging = summary.questions.filter(
    (question) => question.level === 'strong' || question.level === 'moderate',
  );
  const rows = onlyDivergences ? diverging : summary.questions;
  const cards = [...diverging].sort(
    (a, b) => divergenceRank(a) - divergenceRank(b) || a.number - b.number,
  );
  const sharedPriorities = summary.questions.filter((question) => question.sharedPriority);
  const textPairs = summary.questions.filter(
    (question) => question.hasTexts && question.level === 'aligned',
  );

  return (
    <section className="card diverge">
      <div className="diverge-head">
        <h3>{t('diverge.title')}</h3>
        <span className="muted">
          {t('diverge.answeredBy')}: {answered} / {summary.partners.length}
        </span>
      </div>

      <ul className="diverge-totals">
        <li>
          <span className="diverge-count strong">{summary.totals.strong}</span>
          {t('diverge.level.strong')}
        </li>
        <li>
          <span className="diverge-count moderate">{summary.totals.moderate}</span>
          {t('diverge.level.moderate')}
        </li>
        <li>
          <span className="diverge-count">{summary.totals.aligned}</span>
          {t('diverge.level.aligned')}
        </li>
        <li>
          <span className="diverge-count">{summary.totals.insufficient}</span>
          {t('diverge.level.insufficient')}
        </li>
      </ul>
      <p className="muted diverge-method">{t('diverge.method')}</p>

      <Matrix
        summary={summary}
        rows={rows}
        onlyDivergences={onlyDivergences}
        onToggle={() => setOnlyDivergences((value) => !value)}
      />

      {cards.length > 0 ? (
        <div className="diverge-cards">
          <p className="diverge-section-title">{t('diverge.pointsTitle')}</p>
          {cards.map((question) => (
            <QuestionCard key={question.number} question={question} summary={summary} />
          ))}
        </div>
      ) : (
        <p className="muted">{t('diverge.noPoints')}</p>
      )}

      {textPairs.length > 0 ? (
        <div className="diverge-cards">
          <p className="diverge-section-title">{t('diverge.sameImportanceTitle')}</p>
          <p className="muted diverge-hint">{t('diverge.sameImportanceHint')}</p>
          {textPairs.map((question) => (
            <QuestionCard key={question.number} question={question} summary={summary} />
          ))}
        </div>
      ) : null}

      {sharedPriorities.length > 0 ? (
        <div className="diverge-agree">
          <p className="diverge-section-title">{t('diverge.agreeTitle')}</p>
          <ul>
            {sharedPriorities.map((question) => (
              <li key={question.number}>
                <span className="diverge-num">{question.number}</span> {question.title}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function Matrix({
  summary,
  rows,
  onlyDivergences,
  onToggle,
}: {
  summary: Summary;
  rows: DivergenceQuestion[];
  onlyDivergences: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="diverge-matrix-wrap">
      <div className="diverge-matrix-head">
        <p className="diverge-section-title">{t('diverge.matrixTitle')}</p>
        <button type="button" className="link" onClick={onToggle}>
          {onlyDivergences ? t('diverge.showAll') : t('diverge.showDiverging')}
        </button>
      </div>

      <table className="diverge-matrix">
        <thead>
          <tr>
            <th scope="col" className="diverge-q-col">
              {t('diverge.questionCol')}
            </th>
            {summary.partners.map((partner) => (
              <th key={partner.partnerId} scope="col" title={partner.fullName}>
                {initialsOf(partner.fullName)}
              </th>
            ))}
            <th scope="col" className="diverge-level-col">
              {t('diverge.levelCol')}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((question) => (
            <tr key={question.number} className={`diverge-row ${levelClass(question)}`}>
              <th scope="row">
                <a href={`#${anchorId(question.number)}`} className="diverge-row-link">
                  <span className="diverge-num">{question.number}</span>
                  <span className="diverge-row-title">{question.title}</span>
                  {question.isSensitive ? (
                    <span className="toc-heavy" title={t('scenario.heavyBadge')}>
                      ⬤
                    </span>
                  ) : null}
                </a>
              </th>
              {question.marks.map((mark) => (
                <td key={mark.partnerId}>
                  <span
                    className={`imp-cell imp-${mark.importance ?? 'none'}`}
                    title={`${
                      summary.partners.find((partner) => partner.partnerId === mark.partnerId)
                        ?.fullName ?? ''
                    }: ${
                      mark.importance ? t(importanceLabelKey[mark.importance]) : t('diverge.noMark')
                    }${mark.text ? ` · ${t('diverge.hasText')}` : ''}`}
                  >
                    {mark.text ? <span className="imp-text-dot" aria-hidden="true" /> : null}
                  </span>
                </td>
              ))}
              <td>
                <span className={`diverge-bar ${levelClass(question)}`}>
                  {t(levelLabelKey[question.level])}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <ul className="diverge-legend">
        <li>
          <span className="imp-cell imp-high" /> {t('questionnaire.importance.high')}
        </li>
        <li>
          <span className="imp-cell imp-medium" /> {t('questionnaire.importance.medium')}
        </li>
        <li>
          <span className="imp-cell imp-low" /> {t('questionnaire.importance.low')}
        </li>
        <li>
          <span className="imp-cell imp-none" /> {t('diverge.noMark')}
        </li>
        <li>
          <span className="imp-cell imp-none">
            <span className="imp-text-dot" />
          </span>{' '}
          {t('diverge.hasText')}
        </li>
      </ul>
    </div>
  );
}

function QuestionCard({ question, summary }: { question: DivergenceQuestion; summary: Summary }) {
  return (
    <article id={anchorId(question.number)} className={`diverge-card ${levelClass(question)}`}>
      <div className="diverge-card-head">
        <span className="diverge-num">{question.number}</span>
        <strong>{question.title}</strong>
        {question.isSensitive ? (
          <span className="badge badge-heavy">{t('scenario.heavyBadge')}</span>
        ) : null}
        <span className={`diverge-bar ${levelClass(question)}`}>
          {t(levelLabelKey[question.level])}
        </span>
      </div>

      <ul className="diverge-marks">
        {question.marks.map((mark) => {
          const partner = summary.partners.find((entry) => entry.partnerId === mark.partnerId);
          return (
            <li key={mark.partnerId}>
              <span className={`imp-cell imp-${mark.importance ?? 'none'}`} aria-hidden="true" />
              <span className="diverge-partner">{partner?.fullName}</span>
              <span className="muted">
                {' '}
                — {mark.importance ? t(importanceLabelKey[mark.importance]) : t('diverge.noMark')}
              </span>
              {mark.text ? <p className="diverge-answer">{mark.text}</p> : null}
            </li>
          );
        })}
      </ul>
    </article>
  );
}
