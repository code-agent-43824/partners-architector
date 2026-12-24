import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';

import { errorCode } from '../api/errors';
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
import { t } from '../i18n';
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
function replaceClause(qc: QueryClient, partnershipId: string, sessionId: string, updated: Clause) {
  qc.setQueryData<Clause[]>(clausesKey(partnershipId, sessionId), (old) =>
    old ? old.map((c) => (c.id === updated.id ? { ...c, ...updated } : c)) : old,
  );
}

/**
 * The `updatedAt` of each block's state that the screen shows and the user's
 * edits build on. The server refuses a change made to an older state, so two
 * tabs cannot silently overwrite each other.
 */
const shownVersions = new Map<string, string>();

/** Whether a block's state is news to the screen; if so, records it as shown. */
export function acceptNewerVersion(clause: Clause): boolean {
  const shown = shownVersions.get(clause.id);
  if (shown !== undefined && clause.updatedAt <= shown) {
    return false;
  }
  shownVersions.set(clause.id, clause.updatedAt);
  return true;
}

/** Sends a change and takes the answer as the state now shown. */
async function changeClause(
  qc: QueryClient,
  partnershipId: string,
  sessionId: string,
  clauseId: string,
  request: () => Promise<Clause>,
): Promise<Clause> {
  const updated = await request();
  const key = clausesKey(partnershipId, sessionId);
  if (qc.getQueryData(key)) {
    // A list requested before this change must not bring the old state back.
    await qc.cancelQueries({ queryKey: key });
  }
  shownVersions.set(clauseId, updated.updatedAt);
  replaceClause(qc, partnershipId, sessionId, updated);
  return updated;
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
    // The PATCH result goes straight into the cache, so changing one block
    // never refetches the whole 30-clause list.
    mutationFn: (args: { clauseId: string; body: UpdateClauseInput }) =>
      changeClause(qc, partnershipId, sessionId, args.clauseId, () =>
        updateClause(partnershipId, sessionId, args.clauseId, {
          ...args.body,
          expectedUpdatedAt: shownVersions.get(args.clauseId),
        }),
      ),
    onError: (error) => {
      if (errorCode(error) === 'clause_changed') {
        // Show what the block looks like now, so that the user can decide again.
        void qc.invalidateQueries({ queryKey: clausesKey(partnershipId, sessionId) });
      }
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
  shownVersions.clear();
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
        await changeClause(qc, partnershipId, sessionId, clauseId, () =>
          updateClause(partnershipId, sessionId, clauseId, {
            ...body,
            expectedUpdatedAt: shownVersions.get(clauseId),
          }),
        );
      }, 1000);
      attachToWindow(queue);
      saveQueues.set(id, queue);
    }
    return queue;
  }, [qc, partnershipId, sessionId]);
}

/** The two ways out when a block was changed elsewhere while it was being edited. */
export function useResolveConflict(partnershipId: string, sessionId: string) {
  const qc = useQueryClient();
  const queue = useClauseSaveQueue(partnershipId, sessionId);
  return useMutation({
    /** Returns the block to show, or nothing if the edits still could not be saved. */
    mutationFn: async ({
      clauseId,
      keepMine,
    }: {
      clauseId: string;
      keepMine: boolean;
    }): Promise<Clause | undefined> => {
      if (!keepMine) {
        queue.discard(clauseId);
      }
      const clauses = await qc.fetchQuery({
        queryKey: clausesKey(partnershipId, sessionId),
        queryFn: () => listClauses(partnershipId, sessionId),
      });
      const current = clauses.find((clause) => clause.id === clauseId);
      if (!current) {
        return undefined;
      }
      if (!keepMine) {
        shownVersions.set(clauseId, current.updatedAt);
        return current;
      }
      // Versions do not hold the notes, so the other tab's go below mine.
      const notes = queue.draft(clauseId)?.notes;
      if (notes !== undefined && current.notes && current.notes !== notes) {
        queue.edit(clauseId, { notes: [notes, current.notes].filter(Boolean).join('\n\n') });
      }
      // The other variant goes to the history before it is written over.
      await saveClauseVersion(partnershipId, sessionId, clauseId, t('conflict.versionNote'));
      shownVersions.set(clauseId, current.updatedAt);
      const saved = await queue.flush(clauseId);
      void qc.invalidateQueries({ queryKey: versionsKey(partnershipId, sessionId, clauseId) });
      return saved
        ? qc
            .getQueryData<Clause[]>(clausesKey(partnershipId, sessionId))
            ?.find((clause) => clause.id === clauseId)
        : undefined;
    },
  });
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
      changeClause(qc, partnershipId, sessionId, args.clauseId, () =>
        restoreClauseVersion(partnershipId, sessionId, args.clauseId, args.versionId),
      ),
    onSuccess: (_updated, args) => {
      void qc.invalidateQueries({ queryKey: versionsKey(partnershipId, sessionId, args.clauseId) });
    },
  });
}
