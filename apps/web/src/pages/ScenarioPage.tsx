import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';

import { apiErrorMessage, errorCode } from '../api/errors';
import type { AgreementSection } from '../api/agreement';
import type { Partner } from '../api/partners';
import type { Clause, ClauseStatus, StructuredData, UpdateClauseInput } from '../api/scenario';
import {
  activeImport,
  attentionByQuestion,
  type AttentionZone,
  worstZone,
} from '../compat/constructs';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { MeaningEditor } from '../components/MeaningEditor';
import { Modal } from '../components/Modal';
import { RichTextEditor } from '../components/RichTextEditor';
import { SharesEditor } from '../components/SharesEditor';
import { t, type TranslationKey } from '../i18n';
import { isOpen, relatedClauses } from '../lib/relatedBlocks';
import { useSaveState } from '../lib/saveQueue';
import { SHARES_BLOCK } from '../lib/shares';
import { useAgreement } from '../partnerships/agreementHooks';
import {
  acceptNewerVersion,
  useClauses,
  useClauseSaveQueue,
  useClauseVersions,
  useResolveConflict,
  useRestoreVersion,
  useSaveVersion,
  useSetSignoff,
  useUpdateClause,
} from '../partnerships/clauseHooks';
import { useTestImports } from '../partnerships/compatHooks';
import { usePartnership } from '../partnerships/hooks';
import { usePartners } from '../partnerships/partnerHooks';
import {
  highImportanceCount,
  type QuestionnaireReaction,
  reactionsByQuestion,
  useQuestionnaireReactions,
} from '../partnerships/questionnaireHooks';
import { useReopenSession, useSessions } from '../partnerships/sessionHooks';

const STATUSES: ClauseStatus[] = [
  'not_started',
  'in_progress',
  'parked',
  'agreed',
  'disputed',
  'not_applicable',
];

const statusLabelKey: Record<ClauseStatus, TranslationKey> = {
  not_started: 'scenario.status.not_started',
  in_progress: 'scenario.status.in_progress',
  parked: 'scenario.status.parked',
  agreed: 'scenario.status.agreed',
  disputed: 'scenario.status.disputed',
  not_applicable: 'scenario.status.not_applicable',
};

const importanceLabelKey: Record<'low' | 'medium' | 'high', TranslationKey> = {
  low: 'questionnaire.importance.low',
  medium: 'questionnaire.importance.medium',
  high: 'questionnaire.importance.high',
};

// Methodology block №6 with the «смысл долей» flags (FR-5.8); №5 is SHARES_BLOCK.
const MEANING_BLOCK = 6;

/** Plain-text preview of a stored formulation (which may be TipTap HTML). */
function previewText(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

export function ScenarioPage() {
  const { partnershipId = '', sessionId = '' } = useParams();
  const query = useClauses(partnershipId, sessionId);
  const partnersQuery = usePartners(partnershipId);
  const testImports = useTestImports(partnershipId);
  const questionnaire = useQuestionnaireReactions(partnershipId);
  const clauses = query.data;
  const archived = usePartnership(partnershipId).data?.status === 'archived';
  const completed =
    useSessions(partnershipId).data?.find((s) => s.id === sessionId)?.status === 'completed';
  const reopen = useReopenSession(partnershipId);
  // The partners look at this screen too: what is personal shows only on request.
  const [showPrivate, setShowPrivate] = useState(false);
  // The partners may have changed since: a completed session shows its protocol's.
  const protocol = useAgreement(partnershipId, sessionId, { enabled: completed });
  // The focused block is in the address, so that a reload returns to it.
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedNumber = Number(searchParams.get('block'));
  const select = useCallback(
    (clause: Clause) =>
      setSearchParams({ block: String(clause.question.number) }, { replace: true }),
    [setSearchParams],
  );

  // D9: yellow/red zones of the latest compatibility-test import, mapped to
  // question numbers — they adapt the TOC and the focused block.
  const attention = useMemo(
    () => attentionByQuestion(activeImport(testImports.data)?.payload),
    [testImports.data],
  );
  // D10: what each partner said about a question in the pre-session questionnaire.
  const reactions = useMemo(() => reactionsByQuestion(questionnaire.data), [questionnaire.data]);

  // Resolve the focused block (default: the first) from the loaded list.
  const selectedIndex = useMemo(() => {
    if (!clauses || clauses.length === 0) {
      return 0;
    }
    const i = clauses.findIndex((c) => c.question.number === selectedNumber);
    return i >= 0 ? i : 0;
  }, [clauses, selectedNumber]);

  // FR-3.2: linear forward/back navigation between blocks.
  const go = useCallback(
    (delta: number) => {
      if (!clauses || clauses.length === 0) {
        return;
      }
      const next = Math.min(Math.max(selectedIndex + delta, 0), clauses.length - 1);
      const target = clauses[next];
      if (target) {
        select(target);
      }
    },
    [clauses, select, selectedIndex],
  );

  // Keyboard navigation — only when not typing and no dialog is open.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (document.querySelector('.modal-overlay')) {
        return;
      }
      const el = event.target as HTMLElement | null;
      if (
        el &&
        (el.isContentEditable ||
          el.tagName === 'INPUT' ||
          el.tagName === 'TEXTAREA' ||
          el.tagName === 'SELECT')
      ) {
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        go(-1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        go(1);
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [go]);

  if (query.isLoading) {
    return <p className="muted">{t('common.loading')}</p>;
  }
  if (!clauses) {
    return <p className="error">{apiErrorMessage(query.error)}</p>;
  }

  const partners = partnersQuery.data ?? [];
  // A list from the cache may lack a partner, whose share an edit would then drop.
  const partnersLoaded = partnersQuery.isFetchedAfterMount && partnersQuery.data !== undefined;
  const total = clauses.length;
  const agreed = clauses.filter((c) => c.status === 'agreed').length;
  const heavyOpen = clauses.filter((c) => c.question.isSensitive && isOpen(c)).length;
  const disputedParked = clauses.filter(
    (c) => c.status === 'disputed' || c.status === 'parked',
  ).length;

  // Table of contents grouped by contour (category), preserving block order.
  const groups: { category: string; items: Clause[] }[] = [];
  for (const clause of clauses) {
    const category = clause.question.category;
    let group = groups.find((g) => g.category === category);
    if (!group) {
      group = { category, items: [] };
      groups.push(group);
    }
    group.items.push(clause);
  }

  const selected = clauses[selectedIndex];
  const pesp = activeImport(testImports.data)?.payload ?? null;

  return (
    <>
      <div className="scenario-links">
        <Link className="link scenario-back" to={`/partnerships/${partnershipId}/sessions`}>
          {t('scenario.back')}
        </Link>
        <Link
          className="link"
          to={`/partnerships/${partnershipId}/sessions/${sessionId}/agreement`}
        >
          {t('agreement.assemble')}
        </Link>
        <Link className="link" to={`/partnerships/${partnershipId}/compatibility`}>
          {t('diverge.openLink')}
        </Link>
        {pesp?.score !== undefined || attention.size > 0 || reactions.size > 0 ? (
          <button
            type="button"
            className="link"
            aria-pressed={showPrivate}
            onClick={() => setShowPrivate((value) => !value)}
          >
            {showPrivate ? t('private.hide') : t('private.show')}
          </button>
        ) : null}
      </div>
      <div className="scenario-title">
        <h1>{t('scenario.title')}</h1>
        <p className="muted progress">
          {t('scenario.agreedOf')}: {agreed} / {total} · {t('scenario.heavyOpen')}: {heavyOpen} ·{' '}
          {t('scenario.disputedParked')}: {disputedParked}
          {showPrivate && attention.size > 0 ? (
            <span title={t('compat.adaptedBanner')}>
              {' '}
              · {t('compat.adaptedCount')}: {attention.size}
            </span>
          ) : null}
        </p>
      </div>
      {archived || completed ? (
        <p className="closed-notice">
          {archived ? t('partnerships.archivedNotice') : t('sessions.completedNotice')}
          {archived ? null : (
            <button
              type="button"
              className="link"
              disabled={reopen.isPending}
              onClick={() => reopen.mutate(sessionId)}
            >
              {t('sessions.reopen')}
            </button>
          )}
          {reopen.isError ? <span className="error">{apiErrorMessage(reopen.error)}</span> : null}
        </p>
      ) : null}
      {protocol.isError ? <p className="error">{apiErrorMessage(protocol.error)}</p> : null}
      {showPrivate && pesp?.score !== undefined ? (
        <p className="compat-banner">
          <span>
            {t('poll.pespScore')}: <strong>{Math.round(pesp.score)}</strong>
            {pesp.level ? ` · ${t('poll.pespLevel')} ${pesp.level}` : ''}
          </span>
        </p>
      ) : null}
      {selected ? (
        <div className="scenario">
          <nav className="toc" aria-label={t('scenario.tocTitle')}>
            {groups.map((group) => (
              <div key={group.category} className="toc-group">
                <p className="toc-group-title">{group.category}</p>
                {group.items.map((clause) => (
                  <button
                    key={clause.id}
                    type="button"
                    className={`toc-item${clause.id === selected.id ? ' active' : ''}`}
                    aria-current={clause.id === selected.id ? 'true' : undefined}
                    onClick={() => select(clause)}
                  >
                    <span
                      className={`dot dot-${clause.status}`}
                      title={t(statusLabelKey[clause.status])}
                    />
                    <span className="toc-num">{clause.question.number}</span>
                    <span className="toc-item-title">{clause.question.title}</span>
                    {clause.question.isSensitive ? (
                      <span className="toc-heavy" title={t('scenario.heavyBadge')}>
                        ⬤
                      </span>
                    ) : null}
                    {(() => {
                      const zone = worstZone(attention.get(clause.question.number));
                      return showPrivate && zone ? (
                        <span
                          className={`toc-zone zone-chip zone-${zone}`}
                          title={t('compat.tocZoneTitle')}
                        />
                      ) : null;
                    })()}
                    {(() => {
                      const flagged = highImportanceCount(reactions.get(clause.question.number));
                      return showPrivate && flagged > 0 ? (
                        <span className="toc-poll" title={t('poll.tocImportant')}>
                          ★{flagged}
                        </span>
                      ) : null;
                    })()}
                  </button>
                ))}
              </div>
            ))}
          </nav>

          <div className="focus">
            <div className="focus-nav">
              <button
                type="button"
                className="link"
                disabled={selectedIndex === 0}
                onClick={() => go(-1)}
              >
                {t('scenario.prevBlock')}
              </button>
              <span className="focus-counter">
                {t('scenario.blockLabel')} {selectedIndex + 1} / {total}
              </span>
              <button
                type="button"
                className="link"
                disabled={selectedIndex === total - 1}
                onClick={() => go(1)}
              >
                {t('scenario.nextBlock')}
              </button>
              <span className="spacer" />
              <span className="muted kbd-hint">{t('scenario.kbdHint')}</span>
            </div>

            <ClauseCard
              key={selected.id}
              partnershipId={partnershipId}
              sessionId={sessionId}
              clause={selected}
              related={relatedClauses(selected, clauses)}
              onSelect={select}
              partners={partners}
              partnersLoaded={partnersLoaded}
              completed={completed}
              protocolSection={
                completed
                  ? protocol.data?.sections.find((s) => s.number === selected.question.number)
                  : undefined
              }
              attention={attention.get(selected.question.number)}
              reactions={reactions.get(selected.question.number)}
              readOnly={archived || completed}
            />
          </div>
        </div>
      ) : (
        <p className="muted">{t('sessions.empty')}</p>
      )}
    </>
  );
}

interface ClauseCardProps {
  partnershipId: string;
  sessionId: string;
  clause: Clause;
  /** Blocks this one refers to in its text. */
  related: Clause[];
  onSelect: (clause: Clause) => void;
  partners: Partner[];
  partnersLoaded: boolean;
  completed: boolean;
  /** The block in the protocol of a completed session, once loaded. */
  protocolSection?: AgreementSection;
  /** Compatibility-test zones mapped to this block (D9), red first. */
  attention?: AttentionZone[];
  /** What partners said about this question in the questionnaire (D10). */
  reactions?: QuestionnaireReaction[];
  /** The session is completed or the case archived. */
  readOnly: boolean;
}

/** The shares as the protocol of a completed session holds them. */
function CompletedShares({ section }: { section: AgreementSection | undefined }) {
  if (!section) {
    return <p className="muted">{t('common.loading')}</p>;
  }
  const allocations = section.shares?.allocations ?? [];
  if (allocations.length === 0) {
    return null;
  }
  return (
    <SharesEditor
      partners={allocations.map((a, index) => ({ id: String(index), fullName: a.partnerName }))}
      value={{
        mode: 'manual',
        allocations: allocations.map((a, index) => ({
          partnerId: String(index),
          percent: a.percent,
        })),
      }}
      onChange={() => undefined}
    />
  );
}

type Dialog = { kind: 'na' } | { kind: 'restore'; versionId: string } | null;

function ClauseCard({
  partnershipId,
  sessionId,
  clause,
  related,
  onSelect,
  partners,
  partnersLoaded,
  completed,
  protocolSection,
  attention,
  reactions,
  readOnly,
}: ClauseCardProps) {
  const update = useUpdateClause(partnershipId, sessionId);
  const queue = useClauseSaveQueue(partnershipId, sessionId);
  const save = useSaveState(queue, clause.id);
  const signoff = useSetSignoff(partnershipId, sessionId);
  const [showVersions, setShowVersions] = useState(false);
  const versions = useClauseVersions(partnershipId, sessionId, clause.id, showVersions);
  const saveVersion = useSaveVersion(partnershipId, sessionId);
  const restoreVersion = useRestoreVersion(partnershipId, sessionId);
  // An edit the server has not confirmed yet goes over the block's last known state.
  const [initial] = useState(() => ({ ...clause, ...queue.draft(clause.id) }));
  const [text, setText] = useState(initial.text ?? '');
  const [rationale, setRationale] = useState(initial.rationale ?? '');
  const [notes, setNotes] = useState(initial.notes ?? '');
  const [structuredData, setStructuredData] = useState<StructuredData>(
    initial.structuredData ?? {},
  );
  const [dialog, setDialog] = useState<Dialog>(null);
  const [naReason, setNaReason] = useState(clause.naReason ?? '');

  const resolveConflict = useResolveConflict(partnershipId, sessionId);

  function show(stored: Clause) {
    setText(stored.text ?? '');
    setRationale(stored.rationale ?? '');
    setNotes(stored.notes ?? '');
    setStructuredData(stored.structuredData ?? {});
    setNaReason(stored.naReason ?? '');
  }

  // The block was changed elsewhere and nothing here is waiting to be saved.
  useEffect(() => {
    if (!queue.draft(clause.id) && acceptNewerVersion(clause)) {
      show(clause);
    }
  }, [queue, clause]);

  // Leaving the block: no reason to wait for the debounce any longer.
  useEffect(() => () => void queue.flush(clause.id), [queue, clause.id]);

  function edit(patch: UpdateClauseInput) {
    if (update.isError) {
      update.reset(); // the message is about an earlier attempt
    }
    queue.edit(clause.id, patch);
  }

  function editText(value: string) {
    setText(value);
    edit({ text: value });
  }

  function editRationale(value: string) {
    setRationale(value);
    edit({ rationale: value });
  }

  function editNotes(value: string) {
    setNotes(value);
    edit({ notes: value });
  }

  function editStructuredData(patch: StructuredData) {
    const next = { ...structuredData, ...patch };
    setStructuredData(next);
    edit({ structuredData: next });
  }

  function onStatusChange(status: ClauseStatus) {
    if (status === clause.status) {
      return;
    }
    if (status === 'not_applicable') {
      setNaReason(clause.naReason ?? '');
      setDialog({ kind: 'na' });
      return;
    }
    void queue.afterSaving(clause.id, () =>
      update.mutateAsync({ clauseId: clause.id, body: { status } }),
    );
  }

  function confirmNa() {
    const reason = naReason.trim();
    if (!reason) {
      return;
    }
    void queue.afterSaving(clause.id, () =>
      update.mutateAsync(
        { clauseId: clause.id, body: { status: 'not_applicable', naReason: reason } },
        { onSuccess: () => setDialog(null) },
      ),
    );
  }

  function confirmRestore(versionId: string) {
    void queue
      .afterSaving(clause.id, () =>
        restoreVersion.mutateAsync(
          { clauseId: clause.id, versionId },
          {
            onSuccess: (updated) => {
              show(updated);
              setDialog(null);
            },
          },
        ),
      )
      .then((saved) => {
        if (!saved) {
          setDialog(null); // the save error is on the block itself
        }
      });
  }

  const hasText = text.trim().length > 0;
  const signoffByPartner = new Map(clause.signoffs.map((s) => [s.partnerId, s]));
  const saveError = save.phase === 'error' ? save.error : update.isError ? update.error : undefined;
  const conflict = save.phase === 'error' && errorCode(save.error) === 'clause_changed';
  const saving = save.phase === 'saving' || update.isPending;
  const confirmations = completed
    ? (protocolSection?.signoffs ?? []).map((s, index) => ({
        id: String(index),
        fullName: s.partnerName,
        agreed: s.agreed,
      }))
    : partners.map(({ id, fullName }) => ({
        id,
        fullName,
        agreed: signoffByPartner.get(id)?.agreed ?? false,
      }));
  const allAgreed = confirmations.length > 0 && confirmations.every((c) => c.agreed);

  return (
    <div className="card clause">
      <div className="clause-head">
        <strong>
          {clause.question.number}. {clause.question.title}
        </strong>
        <span className="badge badge-outline">{clause.question.category}</span>
        {clause.question.isSensitive ? (
          <span className="badge badge-heavy">{t('scenario.heavyBadge')}</span>
        ) : null}
        <span className={`badge badge-${clause.status}`}>{t(statusLabelKey[clause.status])}</span>
      </div>

      {clause.question.prompt ? <p className="clause-prompt">{clause.question.prompt}</p> : null}
      <div className="folds">
        {clause.question.helperQuestions.length > 0 ? (
          <details className="fold">
            <summary>
              {t('scenario.helpers')} ({clause.question.helperQuestions.length})
            </summary>
            <ul className="helpers">
              {clause.question.helperQuestions.map((helper) => (
                <li key={helper} className="muted">
                  {helper}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        {attention?.length || reactions?.length ? (
          <details className="fold">
            <summary>{t('private.block')}</summary>
            {attention && attention.length > 0 ? (
              <div className="compat-callout">
                <p className="compat-callout-title">{t('compat.calloutTitle')}</p>
                <ul>
                  {attention.map((zone) => (
                    <li key={zone.code}>
                      <span className={`zone-chip zone-${zone.zone}`} aria-hidden="true" />
                      <span>{zone.name}</span>
                      {zone.values ? (
                        <span className="muted"> — {zone.values.map(Math.round).join(' | ')}</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
                <p className="muted compat-callout-hint">{t('compat.calloutHint')}</p>
              </div>
            ) : null}

            {reactions && reactions.length > 0 ? (
              <div className="poll-callout">
                <p className="poll-callout-title">{t('poll.blockTitle')}</p>
                <ul>
                  {reactions.map((reaction) => (
                    <li key={reaction.partnerId}>
                      <span
                        className={`imp-chip imp-${reaction.importance ?? 'none'}`}
                        aria-hidden="true"
                      />
                      <span className="poll-partner">{reaction.partnerName}</span>
                      {reaction.importance ? (
                        <span className="muted">
                          {' '}
                          — {t(importanceLabelKey[reaction.importance])}
                        </span>
                      ) : null}
                      {reaction.text ? (
                        <p className="poll-answer">{reaction.text}</p>
                      ) : (
                        <p className="poll-answer muted">{t('poll.noAnswer')}</p>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </details>
        ) : null}
      </div>

      {related.length > 0 ? (
        <p className="muted related">
          {t('scenario.related')}:
          {related.map((other) => (
            <span key={other.id}>
              <span className={`dot dot-${other.status}`} aria-hidden="true" />
              <button
                type="button"
                className="link"
                title={other.question.title}
                onClick={() => onSelect(other)}
              >
                №{other.question.number}
              </button>{' '}
              — {t(statusLabelKey[other.status])}
            </span>
          ))}
        </p>
      ) : null}

      {clause.status === 'not_applicable' && clause.naReason ? (
        <p className="muted na-reason">
          {t('scenario.naReasonLabel')}: {clause.naReason}
        </p>
      ) : null}

      {conflict ? (
        <div className="conflict" role="alert">
          <strong>{t('conflict.title')}</strong>
          <p>{t('conflict.text')}</p>
          {([true, false] as const).map((keepMine) => (
            <button
              key={String(keepMine)}
              type="button"
              className={keepMine ? undefined : 'button-secondary'}
              disabled={resolveConflict.isPending}
              onClick={() =>
                resolveConflict.mutate(
                  { clauseId: clause.id, keepMine },
                  { onSuccess: (stored) => stored && show(stored) },
                )
              }
            >
              {keepMine ? t('conflict.keepMine') : t('conflict.takeTheirs')}
            </button>
          ))}
          {resolveConflict.isError ? (
            <p className="error">{apiErrorMessage(resolveConflict.error)}</p>
          ) : null}
        </div>
      ) : null}

      <fieldset className="plain" disabled={readOnly}>
        <div className="field">
          <span className="field-label">{t('capture.textLabel')}</span>
          <RichTextEditor
            value={text}
            onChange={editText}
            ariaLabel={t('capture.textLabel')}
            readOnly={readOnly}
          />
        </div>
        <label>
          {t('capture.rationaleLabel')}
          <textarea
            value={rationale}
            onChange={(event) => editRationale(event.target.value)}
            rows={2}
          />
        </label>

        {clause.question.number === SHARES_BLOCK ? (
          completed ? (
            <CompletedShares section={protocolSection} />
          ) : partnersLoaded ? (
            <SharesEditor
              partners={partners}
              value={structuredData.shares}
              onChange={(shares) => editStructuredData({ shares })}
            />
          ) : (
            <p className="muted">{t('common.loading')}</p>
          )
        ) : null}
        {clause.question.number === MEANING_BLOCK ? (
          <MeaningEditor
            value={structuredData.meaning}
            onChange={(meaning) => editStructuredData({ meaning })}
          />
        ) : null}

        {confirmations.length > 0 ? (
          <div className="signoffs">
            <span className="muted">{t('capture.signoffs')}:</span>
            {confirmations.map((partner) => (
              <label key={partner.id} className="checkbox">
                <input
                  type="checkbox"
                  checked={partner.agreed}
                  disabled={signoff.isPending}
                  onChange={(event) => {
                    const agreed = event.target.checked;
                    void queue.afterSaving(clause.id, () =>
                      signoff.mutateAsync({ clauseId: clause.id, partnerId: partner.id, agreed }),
                    );
                  }}
                />
                {partner.fullName}
              </label>
            ))}
            {allAgreed ? (
              <span className="badge badge-agreed">{t('capture.confirmed')}</span>
            ) : null}
            {!completed && clause.signoffs.some((s) => s.agreed) ? (
              <span className="muted">{t('capture.signoffsHint')}</span>
            ) : null}
          </div>
        ) : null}

        <details className="fold">
          <summary>
            {t('capture.notes')}
            {notes.trim() ? <span className="muted"> · {t('capture.notesPresent')}</span> : null}
          </summary>
          <p className="muted">{t('capture.notesHint')}</p>
          <textarea
            aria-label={t('capture.notes')}
            value={notes}
            maxLength={10_000}
            onChange={(event) => editNotes(event.target.value)}
            rows={4}
          />
        </details>

        <div className="clause-foot">
          <label className="status-control">
            {t('scenario.statusLabel')}
            <select
              value={clause.status}
              disabled={saving}
              onChange={(event) => onStatusChange(event.target.value as ClauseStatus)}
            >
              {STATUSES.map((status) => (
                <option key={status} value={status} disabled={status === 'agreed' && !hasText}>
                  {t(statusLabelKey[status])}
                </option>
              ))}
            </select>
          </label>
          <span className={`save-state ${saveError ? 'save-error' : 'muted'}`}>
            {saving
              ? t('capture.saving')
              : saveError
                ? apiErrorMessage(saveError)
                : save.phase === 'saved'
                  ? t('capture.saved')
                  : ''}
          </span>
          {saveError && !saving && !conflict ? (
            <button
              type="button"
              className="link"
              onClick={() => {
                if (save.phase === 'error') {
                  void queue.flush(clause.id);
                } else if (update.variables) {
                  update.mutate(update.variables);
                }
              }}
            >
              {t('common.retry')}
            </button>
          ) : null}
        </div>
      </fieldset>

      <div className="versions">
        <button type="button" className="link" onClick={() => setShowVersions((value) => !value)}>
          {showVersions ? t('history.hide') : t('history.show')}
        </button>
        {readOnly ? null : (
          <button
            type="button"
            className="link"
            disabled={saveVersion.isPending}
            onClick={() =>
              void queue.afterSaving(clause.id, () =>
                saveVersion.mutateAsync({ clauseId: clause.id }),
              )
            }
          >
            {t('history.save')}
          </button>
        )}
        {showVersions ? (
          <ul className="list versions-list">
            {versions.isLoading ? <li className="muted">{t('common.loading')}</li> : null}
            {versions.data && versions.data.length === 0 ? (
              <li className="muted">{t('history.empty')}</li>
            ) : null}
            {(versions.data ?? []).map((version) => (
              <li key={version.id} className="list-item">
                <span className="partner-name">
                  {new Date(version.editedAt).toLocaleString('ru-RU')} ·{' '}
                  {t(statusLabelKey[version.status])}
                  {version.note ? ` · ${version.note}` : ''}
                  {version.text && previewText(version.text) ? (
                    <span className="muted"> — {previewText(version.text)}</span>
                  ) : null}
                </span>
                {readOnly ? null : (
                  <button
                    type="button"
                    className="link"
                    disabled={restoreVersion.isPending}
                    onClick={() => setDialog({ kind: 'restore', versionId: version.id })}
                  >
                    {t('history.restore')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      {dialog?.kind === 'na' ? (
        <Modal
          title={t('scenario.naDialogTitle')}
          onClose={() => setDialog(null)}
          footer={
            <>
              <button type="button" className="link" onClick={() => setDialog(null)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="danger"
                disabled={!naReason.trim() || saving}
                onClick={confirmNa}
              >
                {t('scenario.naConfirm')}
              </button>
            </>
          }
        >
          <p className="warn-text">{t('scenario.naWarning')}</p>
          <label className="field">
            <span className="field-label">{t('scenario.naReasonLabel')}</span>
            <textarea
              autoFocus
              rows={3}
              value={naReason}
              onChange={(event) => setNaReason(event.target.value)}
              placeholder={t('scenario.naReasonPrompt')}
            />
          </label>
          {saveError ? <p className="error">{apiErrorMessage(saveError)}</p> : null}
        </Modal>
      ) : null}

      {dialog?.kind === 'restore' ? (
        <ConfirmDialog
          title={t('history.restoreTitle')}
          message={t('history.restoreConfirm')}
          confirmLabel={t('history.restore')}
          danger
          busy={restoreVersion.isPending}
          onCancel={() => setDialog(null)}
          onConfirm={() => confirmRestore(dialog.versionId)}
        />
      ) : null}
    </div>
  );
}
