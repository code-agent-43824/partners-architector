import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { apiFetch } from '../api/client';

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

export interface SaveAnswerInput {
  questionId: string;
  importance?: Importance | null;
  text?: string | null;
}

export function useSaveAnswer(token: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ questionId, ...body }: SaveAnswerInput) =>
      apiFetch<CabinetView>(`/public/questionnaire/${token}/answers/${questionId}`, {
        method: 'PATCH',
        body,
      }),
    // The server returns the whole cabinet, so the progress counters and the
    // status stay correct without a refetch (same pattern as clause autosave).
    onSuccess: (view) => qc.setQueryData(cabinetKey(token), view),
  });
}

export function useSubmitQuestionnaire(token: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiFetch<CabinetView>(`/public/questionnaire/${token}/submit`, { method: 'POST' }),
    onSuccess: (view) => qc.setQueryData(cabinetKey(token), view),
  });
}
