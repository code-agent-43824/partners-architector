import { type FormEvent, useState } from 'react';

import { apiErrorMessage } from '../api/errors';
import { MAX_PARTNERS, MIN_PARTNERS, type Partner } from '../api/partners';
import { t } from '../i18n';
import {
  useAddPartner,
  usePartners,
  useRemovalImpact,
  useRemovePartner,
  useReorderPartners,
  useUpdatePartner,
} from '../partnerships/partnerHooks';
import {
  cabinetUrl,
  type PartnerQuestionnaireStatus,
  useQuestionnaireSummary,
  useRotateInvite,
} from '../partnerships/questionnaireHooks';
import { ConfirmDialog } from './ConfirmDialog';
import { inviteStateLabel } from './QuestionnaireStatus';

export function PartnersSection({ partnershipId }: { partnershipId: string }) {
  const list = usePartners(partnershipId);
  const invites = useQuestionnaireSummary(partnershipId);
  const add = useAddPartner(partnershipId);
  const [removing, setRemoving] = useState<Partner | null>(null);
  const reorder = useReorderPartners(partnershipId);

  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState('');
  const [contact, setContact] = useState('');

  const partners = list.data ?? [];
  const atMax = partners.length >= MAX_PARTNERS;

  function onAdd(event: FormEvent) {
    event.preventDefault();
    add.mutate(
      { fullName: fullName.trim(), role: role.trim() || null, contact: contact.trim() || null },
      {
        onSuccess: () => {
          setFullName('');
          setRole('');
          setContact('');
        },
      },
    );
  }

  function move(index: number, direction: -1 | 1) {
    const ids = partners.map((partner) => partner.id);
    const target = index + direction;
    if (target < 0 || target >= ids.length) {
      return;
    }
    const current = ids[index];
    const swapped = ids[target];
    if (current === undefined || swapped === undefined) {
      return;
    }
    ids[index] = swapped;
    ids[target] = current;
    reorder.mutate(ids);
  }

  return (
    <section>
      <h2>{t('partners.title')}</h2>
      {partners.length < MIN_PARTNERS ? <p className="muted">{t('partners.minHint')}</p> : null}
      {list.isLoading ? <p className="muted">{t('common.loading')}</p> : null}
      {list.isError ? <p className="error">{apiErrorMessage(list.error)}</p> : null}
      {list.data && partners.length === 0 ? <p className="muted">{t('partners.empty')}</p> : null}

      <ul className="list">
        {partners.map((partner, index) => (
          <PartnerRow
            key={partner.id}
            partnershipId={partnershipId}
            partner={partner}
            invite={invites.data?.partners.find((row) => row.partnerId === partner.id)}
            isFirst={index === 0}
            isLast={index === partners.length - 1}
            reordering={reorder.isPending}
            onMoveUp={() => move(index, -1)}
            onMoveDown={() => move(index, 1)}
            onRemove={() => setRemoving(partner)}
          />
        ))}
      </ul>
      {removing ? (
        <RemovePartnerDialog
          partnershipId={partnershipId}
          partner={removing}
          onClose={() => setRemoving(null)}
        />
      ) : null}

      <form className="card" onSubmit={onAdd}>
        <h3>{t('partners.add')}</h3>
        <label>
          {t('partners.fullName')}
          <input
            value={fullName}
            onChange={(event) => setFullName(event.target.value)}
            maxLength={200}
            required
            disabled={atMax}
          />
        </label>
        <label>
          {t('partners.role')}
          <input
            value={role}
            onChange={(event) => setRole(event.target.value)}
            maxLength={200}
            disabled={atMax}
          />
        </label>
        <label>
          {t('partners.contact')}
          <input
            value={contact}
            onChange={(event) => setContact(event.target.value)}
            maxLength={200}
            disabled={atMax}
          />
        </label>
        <button type="submit" disabled={atMax || add.isPending || !fullName.trim()}>
          {t('partners.add')}
        </button>
        {atMax ? <p className="muted">{t('partners.maxReached')}</p> : null}
        {add.isError ? <p className="error">{apiErrorMessage(add.error)}</p> : null}
      </form>
    </section>
  );
}

/** Names what is deleted with the partner; with nothing to lose, just asks. */
function RemovePartnerDialog({
  partnershipId,
  partner,
  onClose,
}: {
  partnershipId: string;
  partner: Partner;
  onClose: () => void;
}) {
  const impact = useRemovalImpact(partnershipId, partner.id);
  const remove = useRemovePartner(partnershipId);
  const error = impact.error ?? remove.error;
  const { answers = 0, confirmations = 0, shares = [] } = impact.data ?? {};
  const losses = [
    answers > 0 ? `${t('partners.lostAnswers')}: ${answers}` : null,
    confirmations > 0 ? `${t('partners.lostConfirmations')}: ${confirmations}` : null,
    shares.length > 0
      ? `${t('partners.lostShare')}: ${shares.map((percent) => `${percent}%`).join(', ')}`
      : null,
  ].filter((loss) => loss !== null);
  return (
    <ConfirmDialog
      title={t('partners.removeConfirm')}
      message={partner.fullName}
      confirmLabel={t('partners.remove')}
      danger
      busy={!impact.data || impact.isFetching || remove.isPending}
      onCancel={onClose}
      onConfirm={() => remove.mutate(partner.id, { onSuccess: onClose })}
    >
      {impact.isFetching ? <p className="muted">{t('common.loading')}</p> : null}
      {losses.length > 0 ? (
        <div className="warn-text">
          <p>{t('partners.lost')}</p>
          <ul>
            {losses.map((loss) => (
              <li key={loss}>{loss}</li>
            ))}
          </ul>
          <p>{t('partners.lostLink')}</p>
        </div>
      ) : null}
      {error ? <p className="error">{apiErrorMessage(error)}</p> : null}
    </ConfirmDialog>
  );
}

interface PartnerRowProps {
  partnershipId: string;
  partner: Partner;
  /** Questionnaire invite backing this partner's secret cabinet link (D10). */
  invite?: PartnerQuestionnaireStatus;
  isFirst: boolean;
  isLast: boolean;
  reordering: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onRemove: () => void;
}

function PartnerRow({
  partnershipId,
  partner,
  invite,
  isFirst,
  isLast,
  reordering,
  onMoveUp,
  onMoveDown,
  onRemove,
}: PartnerRowProps) {
  const update = useUpdatePartner(partnershipId);
  const [editing, setEditing] = useState(false);
  const [fullName, setFullName] = useState(partner.fullName);
  const [role, setRole] = useState(partner.role ?? '');
  const [contact, setContact] = useState(partner.contact ?? '');

  function startEdit() {
    setFullName(partner.fullName);
    setRole(partner.role ?? '');
    setContact(partner.contact ?? '');
    setEditing(true);
  }

  function onSave(event: FormEvent) {
    event.preventDefault();
    update.mutate(
      {
        partnerId: partner.id,
        body: {
          fullName: fullName.trim(),
          role: role.trim() || null,
          contact: contact.trim() || null,
        },
      },
      { onSuccess: () => setEditing(false) },
    );
  }

  if (editing) {
    return (
      <li className="list-item">
        <form className="partner-edit" onSubmit={onSave}>
          <input
            value={fullName}
            onChange={(event) => setFullName(event.target.value)}
            maxLength={200}
            required
            placeholder={t('partners.fullName')}
          />
          <input
            value={role}
            onChange={(event) => setRole(event.target.value)}
            maxLength={200}
            placeholder={t('partners.role')}
          />
          <input
            value={contact}
            onChange={(event) => setContact(event.target.value)}
            maxLength={200}
            placeholder={t('partners.contact')}
          />
          <div className="partner-actions">
            <button type="submit" disabled={update.isPending || !fullName.trim()}>
              {t('partners.save')}
            </button>
            <button type="button" className="link" onClick={() => setEditing(false)}>
              {t('partners.cancel')}
            </button>
          </div>
        </form>
      </li>
    );
  }

  return (
    <li className="list-item partner-item">
      <span className="partner-name">
        {partner.fullName}
        {partner.role ? <span className="muted"> · {partner.role}</span> : null}
        {partner.contact ? <span className="muted"> · {partner.contact}</span> : null}
        {invite ? (
          <span className={`${inviteStateLabel(invite).className} partner-poll-badge`}>
            {inviteStateLabel(invite).label}
          </span>
        ) : null}
      </span>
      {invite ? <CabinetLink partnershipId={partnershipId} invite={invite} /> : null}
      <div className="partner-actions">
        <button
          type="button"
          className="link"
          onClick={onMoveUp}
          disabled={isFirst || reordering}
          title={t('partners.moveUp')}
        >
          ↑
        </button>
        <button
          type="button"
          className="link"
          onClick={onMoveDown}
          disabled={isLast || reordering}
          title={t('partners.moveDown')}
        >
          ↓
        </button>
        <button type="button" className="link" onClick={startEdit}>
          {t('partners.edit')}
        </button>
        <button type="button" className="link danger-link" onClick={onRemove}>
          {t('partners.remove')}
        </button>
      </div>
    </li>
  );
}

/** The partner's secret cabinet link: revealed on demand, copyable, rotatable. */
function CabinetLink({
  partnershipId,
  invite,
}: {
  partnershipId: string;
  invite: PartnerQuestionnaireStatus;
}) {
  const rotate = useRotateInvite(partnershipId);
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const url = cabinetUrl(invite.link);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked (insecure context or denied) — reveal it to copy by hand.
      setShown(true);
    }
  }

  return (
    <div className="partner-cabinet">
      <div className="partner-cabinet-actions">
        <span className="muted">{t('poll.link')}:</span>
        <button type="button" className="link" onClick={() => void copy()}>
          {copied ? t('poll.copied') : t('poll.copyLink')}
        </button>
        <button type="button" className="link" onClick={() => setShown((value) => !value)}>
          {shown ? t('poll.hideLink') : t('poll.showLink')}
        </button>
        <button type="button" className="link" onClick={() => setConfirmRotate(true)}>
          {t('poll.rotate')}
        </button>
      </div>
      {shown ? (
        <>
          <input
            className="partner-cabinet-url"
            value={url}
            readOnly
            onFocus={(e) => e.target.select()}
          />
          <p className="muted partner-cabinet-hint">{t('poll.linkHint')}</p>
        </>
      ) : null}
      {confirmRotate ? (
        <ConfirmDialog
          title={t('poll.rotate')}
          message={t('poll.rotateConfirm')}
          confirmLabel={t('poll.rotate')}
          busy={rotate.isPending}
          onCancel={() => setConfirmRotate(false)}
          onConfirm={() =>
            rotate.mutate(invite.partnerId, {
              onSuccess: () => {
                setConfirmRotate(false);
                setShown(true);
              },
            })
          }
        />
      ) : null}
    </div>
  );
}
