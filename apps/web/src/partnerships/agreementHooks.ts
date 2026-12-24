import { useQuery } from '@tanstack/react-query';

import { getAgreement, listSnapshots } from '../api/agreement';

export function useAgreement(
  partnershipId: string,
  sessionId: string,
  { enabled = true, snapshotId }: { enabled?: boolean; snapshotId?: string } = {},
) {
  return useQuery({
    queryKey: ['agreement', partnershipId, sessionId, snapshotId ?? null],
    queryFn: () => getAgreement(partnershipId, sessionId, snapshotId),
    enabled,
  });
}

export function useAgreementSnapshots(partnershipId: string, sessionId: string) {
  return useQuery({
    queryKey: ['agreement', partnershipId, sessionId, 'snapshots'],
    queryFn: () => listSnapshots(partnershipId, sessionId),
  });
}
