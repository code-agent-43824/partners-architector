import { apiFetch } from './client';
import type { ClauseStatus } from './scenario';

export interface AgreementParticipant {
  fullName: string;
  role: string | null;
}

export interface AgreementSignoff {
  partnerName: string;
  agreed: boolean;
}

export interface AgreementShares {
  allocations: { partnerName: string; percent: number }[];
  total: number;
}

export interface AgreementMeaning {
  voting: boolean;
  profit: boolean;
  ownership: boolean;
  losses: boolean;
}

export interface AgreementSection {
  number: number;
  title: string;
  category: string;
  isSensitive: boolean;
  status: ClauseStatus;
  text: string | null;
  rationale: string | null;
  naReason: string | null;
  signoffs: AgreementSignoff[];
  shares: AgreementShares | null;
  meaning: AgreementMeaning | null;
}

export interface AgreementPrinciple {
  title: string;
  body: string;
}

export interface AgreementSummary {
  total: number;
  applicable: number;
  agreed: number;
  fullyConfirmed: number;
}

export interface AgreementDocument {
  partnershipName: string;
  participants: AgreementParticipant[];
  sessionTitle: string | null;
  sessionKind: 'initial' | 'review';
  sessionStatus: 'draft' | 'in_progress' | 'completed';
  assembledAt: string;
  summary: AgreementSummary;
  principles: AgreementPrinciple[];
  sections: AgreementSection[];
}

/** The protocol stored when a session was completed. */
export interface AgreementSnapshot {
  id: string;
  completedAt: string;
}

/** The address of the protocol, or of a part of it; `snapshotId` picks a stored one. */
export function agreementPath(
  partnershipId: string,
  sessionId: string,
  part = '',
  snapshotId?: string,
): string {
  const query = snapshotId ? `?snapshot=${encodeURIComponent(snapshotId)}` : '';
  return `/partnerships/${partnershipId}/sessions/${sessionId}/agreement${part}${query}`;
}

export function getAgreement(
  partnershipId: string,
  sessionId: string,
  snapshotId?: string,
): Promise<AgreementDocument> {
  return apiFetch<AgreementDocument>(agreementPath(partnershipId, sessionId, '', snapshotId));
}

export function listSnapshots(
  partnershipId: string,
  sessionId: string,
): Promise<AgreementSnapshot[]> {
  return apiFetch<AgreementSnapshot[]>(agreementPath(partnershipId, sessionId, '/snapshots'));
}
