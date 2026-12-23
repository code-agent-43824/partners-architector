import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';

import { apiFetch } from '../api/client';
import { attachToWindow, SaveQueue } from '../lib/saveQueue';

export type Importance = 'low' | 'medium' | 'high';
export type InviteStatus = 'sent' | 'opened' | 'submitted';

export interface CabinetQuestion {
  id: string;
  number: number;
  title: string;
  prompt: string | null;
  category: string;
  importance: Importance | null;
  text: string | null;
}

export interface CabinetView {
  partnershipName: string;
  partnerName: string;
  status: InviteStatus;
  /** The case is archived: the answers can no longer be changed. */
  closed: boolean;
  submittedAt: string | null;
  marked: number;
  answered: number;
  total: number;
  questions: CabinetQuestion[];
}

const cabinetKey = (token: string) => ['cabinet', token];

/** The partner's own questionnaire, addressed by the secret token (ADR 0004). */
export function useCabinet(token: string) {
  return useQuery({
    queryKey: cabinetKey(token),
    queryFn: () => apiFetch<CabinetView>(`/public/questionnaire/${token}`),
    retry: false,
  });
}

export interface AnswerInput {
  importance?: Importance | null;
  text?: string | null;
}

// Module-level on purpose: an unsaved answer must outlive the page it was made on.
const saveQueues = new Map<string, SaveQueue<AnswerInput>>();

/** Autosave of the questionnaire's answers, by question id. */
export function useAnswerSaveQueue(token: string): SaveQueue<AnswerInput> {
  const qc = useQueryClient();
  return useMemo(() => {
    let queue = saveQueues.get(token);
    if (!queue) {
      queue = new SaveQueue<AnswerInput>(async (questionId, body) => {
        // The server returns the whole cabinet, so the progress counters and the
        // status stay correct without a refetch (same pattern as clause autosave).
        const view = await apiFetch<CabinetView>(
          `/public/questionnaire/${token}/answers/${questionId}`,
          { method: 'PATCH', body },
        );
        // A cabinet requested before this save must not bring the old answer back.
        await qc.cancelQueries({ queryKey: cabinetKey(token) });
        qc.setQueryData(cabinetKey(token), view);
      }, 800);
      attachToWindow(queue);
      saveQueues.set(token, queue);
    }
    return queue;
  }, [qc, token]);
}

export function useSubmitQuestionnaire(token: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiFetch<CabinetView>(`/public/questionnaire/${token}/submit`, { method: 'POST' }),
    onSuccess: (view) => qc.setQueryData(cabinetKey(token), view),
  });
}
