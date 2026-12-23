import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';

import {
  type Clause,
  type ClauseSignoff,
  listClauses,
  listClauseVersions,
  restoreClauseVersion,
  saveClauseVersion,
  setClauseSignoff,
  updateClause,
  type UpdateClauseInput,
} from '../api/scenario';
import { attachToWindow, SaveQueue } from '../lib/saveQueue';

const clausesKey = (partnershipId: string, sessionId: string) => [
  'clauses',
  partnershipId,
  sessionId,
];

const versionsKey = (partnershipId: string, sessionId: string, clauseId: string) => [
  'clause-versions',
  partnershipId,
  sessionId,
  clauseId,
];

/**
 * Merge a mutation's clause result into the cached list without refetching all
 * 30. The API returns the full clause shape (question + signoffs), but we merge
 * rather than replace so a response that ever omits a relation can't blank the
 * scenario screen (`clause.question` must always be present to render).
 */
function replaceClause(
  qc: ReturnType<typeof useQueryClient>,
  partnershipId: string,
  sessionId: string,
  updated: Clause,
) {
  qc.setQueryData<Clause[]>(clausesKey(partnershipId, sessionId), (old) =>
    old ? old.map((c) => (c.id === updated.id ? { ...c, ...updated } : c)) : old,
  );
}

export function useClauses(partnershipId: string, sessionId: string) {
  return useQuery({
    queryKey: clausesKey(partnershipId, sessionId),
    queryFn: () => listClauses(partnershipId, sessionId),
  });
}

export function useUpdateClause(partnershipId: string, sessionId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: { clauseId: string; body: UpdateClauseInput }) =>
      updateClause(partnershipId, sessionId, args.clauseId, args.body),
    // The PATCH result goes straight into the cache, so changing one block
    // never refetches the whole 30-clause list.
    onSuccess: (updated) => {
      replaceClause(qc, partnershipId, sessionId, updated);
    },
  });
}

// Module-level on purpose: an unsaved edit must outlive the page it was made on.
const saveQueues = new Map<string, SaveQueue<UpdateClauseInput>>();

/** Saves what is outstanding in every session; false if something could not be. */
export async function flushClauseEdits(): Promise<boolean> {
  const results = await Promise.all([...saveQueues.values()].map((queue) => queue.flushAll()));
  return results.every(Boolean);
}

export function discardClauseEdits(): void {
  for (const queue of saveQueues.values()) {
    queue.discard();
  }
}

/** Autosave of a session's blocks (FR-4.1): debounced, ordered, retried. */
export function useClauseSaveQueue(
  partnershipId: string,
  sessionId: string,
): SaveQueue<UpdateClauseInput> {
  const qc = useQueryClient();
  return useMemo(() => {
    const id = `${partnershipId}/${sessionId}`;
    let queue = saveQueues.get(id);
    if (!queue) {
      queue = new SaveQueue<UpdateClauseInput>(async (clauseId, body) => {
        const updated = await updateClause(partnershipId, sessionId, clauseId, body);
        const key = clausesKey(partnershipId, sessionId);
        if (qc.getQueryData(key)) {
          // A list requested before this save must not bring the old text back.
          await qc.cancelQueries({ queryKey: key });
        }
        replaceClause(qc, partnershipId, sessionId, updated);
      }, 1000);
      attachToWindow(queue);
      saveQueues.set(id, queue);
    }
    return queue;
  }, [qc, partnershipId, sessionId]);
}

export function useSetSignoff(partnershipId: string, sessionId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: { clauseId: string; partnerId: string; agreed: boolean }) =>
      setClauseSignoff(partnershipId, sessionId, args.clauseId, args.partnerId, args.agreed),
    // The endpoint returns the single sign-off; merge it into its clause's list.
    onSuccess: (signoff: ClauseSignoff, args) => {
      qc.setQueryData<Clause[]>(clausesKey(partnershipId, sessionId), (old) =>
        old
          ? old.map((c) => {
              if (c.id !== args.clauseId) {
                return c;
              }
              const others = c.signoffs.filter((s) => s.partnerId !== signoff.partnerId);
              return { ...c, signoffs: [...others, signoff] };
            })
          : old,
      );
    },
  });
}

export function useClauseVersions(
  partnershipId: string,
  sessionId: string,
  clauseId: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: versionsKey(partnershipId, sessionId, clauseId),
    queryFn: () => listClauseVersions(partnershipId, sessionId, clauseId),
    enabled,
  });
}

export function useSaveVersion(partnershipId: string, sessionId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: { clauseId: string; note?: string }) =>
      saveClauseVersion(partnershipId, sessionId, args.clauseId, args.note),
    onSuccess: (_data, args) => {
      void qc.invalidateQueries({ queryKey: versionsKey(partnershipId, sessionId, args.clauseId) });
    },
  });
}

export function useRestoreVersion(partnershipId: string, sessionId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: { clauseId: string; versionId: string }) =>
      restoreClauseVersion(partnershipId, sessionId, args.clauseId, args.versionId),
    onSuccess: (updated, args) => {
      replaceClause(qc, partnershipId, sessionId, updated);
      void qc.invalidateQueries({ queryKey: versionsKey(partnershipId, sessionId, args.clauseId) });
    },
  });
}
