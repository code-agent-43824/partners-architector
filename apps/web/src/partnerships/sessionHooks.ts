import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { listPartners } from '../api/partners';
import { listClauses } from '../api/scenario';
import {
  completeSession,
  type CreateSessionInput,
  createSession,
  deleteSession,
  listSessions,
  reopenSession,
  startSession,
} from '../api/sessions';
import { completionState } from '../lib/completion';
import { SHARES_BLOCK } from '../lib/shares';
import { flushClauseEdits } from './clauseHooks';

const sessionsKey = (partnershipId: string) => ['sessions', partnershipId];

export function useSessions(partnershipId: string) {
  return useQuery({
    queryKey: sessionsKey(partnershipId),
    queryFn: () => listSessions(partnershipId),
  });
}

function useInvalidateSessions(partnershipId: string) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: sessionsKey(partnershipId) });
    // Completing or reopening changes what the protocol is taken from.
    qc.removeQueries({ queryKey: ['agreement', partnershipId], type: 'inactive' });
  };
}

export function useCreateSession(partnershipId: string) {
  const invalidate = useInvalidateSessions(partnershipId);
  return useMutation({
    mutationFn: (body: CreateSessionInput) => createSession(partnershipId, body),
    onSuccess: invalidate,
  });
}

export function useStartSession(partnershipId: string) {
  const invalidate = useInvalidateSessions(partnershipId);
  return useMutation({
    mutationFn: (sessionId: string) => startSession(partnershipId, sessionId),
    onSuccess: invalidate,
  });
}

export function useCompleteSession(partnershipId: string) {
  const invalidate = useInvalidateSessions(partnershipId);
  return useMutation({
    mutationFn: (sessionId: string) => completeSession(partnershipId, sessionId),
    onSuccess: invalidate,
  });
}

/** Looks at the session as it is stored now, before asking whether to complete it. */
export function useCompletionCheck(partnershipId: string) {
  return useMutation({
    mutationFn: async (sessionId: string) => {
      const saved = await flushClauseEdits();
      const [clauses, partners] = await Promise.all([
        listClauses(partnershipId, sessionId),
        listPartners(partnershipId),
      ]);
      const partnerIds = partners.map((partner) => partner.id);
      return { sessionId, saved, state: completionState(clauses, partnerIds, SHARES_BLOCK) };
    },
  });
}

export function useReopenSession(partnershipId: string) {
  const invalidate = useInvalidateSessions(partnershipId);
  return useMutation({
    mutationFn: (sessionId: string) => reopenSession(partnershipId, sessionId),
    onSuccess: invalidate,
  });
}

export function useDeleteSession(partnershipId: string) {
  const invalidate = useInvalidateSessions(partnershipId);
  return useMutation({
    mutationFn: (sessionId: string) => deleteSession(partnershipId, sessionId),
    onSuccess: invalidate,
  });
}
