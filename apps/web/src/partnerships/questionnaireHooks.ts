import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { apiFetch } from '../api/client';
import type { Importance, InviteStatus } from '../partner/cabinetHooks';

export interface PartnerQuestionnaireStatus {
  partnerId: string;
  fullName: string;
  inviteId: string;
  /** Cabinet path, e.g. `/q/<token>` — the architect hands it to the partner. */
  link: string;
  status: InviteStatus;
  openedAt: string | null;
  submittedAt: string | null;
  marked: number;
  answered: number;
  total: number;
}

export interface QuestionnaireSummary {
  partners: PartnerQuestionnaireStatus[];
  total: number;
  submitted: number;
  inProgress: number;
  notStarted: number;
  incomplete: boolean;
}

export interface QuestionnaireReaction {
  questionId: string;
  /** Methodology block number 1–30. */
  questionNumber: number;
  partnerId: string;
  partnerName: string;
  importance: Importance | null;
  text: string | null;
}

const summaryKey = (partnershipId: string) => ['questionnaire', partnershipId];
const reactionsKey = (partnershipId: string) => ['questionnaire-reactions', partnershipId];

export function useQuestionnaireSummary(partnershipId: string) {
  return useQuery({
    queryKey: summaryKey(partnershipId),
    queryFn: () => apiFetch<QuestionnaireSummary>(`/partnerships/${partnershipId}/questionnaire`),
  });
}

/** Partner reactions overlaid on the architect's question list. */
export function useQuestionnaireReactions(partnershipId: string) {
  return useQuery({
    queryKey: reactionsKey(partnershipId),
    queryFn: () =>
      apiFetch<QuestionnaireReaction[]>(`/partnerships/${partnershipId}/questionnaire/reactions`),
  });
}

export function useRotateInvite(partnershipId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (partnerId: string) =>
      apiFetch<PartnerQuestionnaireStatus>(
        `/partnerships/${partnershipId}/questionnaire/${partnerId}/rotate`,
        { method: 'POST' },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: summaryKey(partnershipId) });
    },
  });
}

export type DivergenceLevel = 'strong' | 'moderate' | 'aligned' | 'insufficient';

export interface DivergenceMark {
  partnerId: string;
  importance: Importance | null;
  text: string | null;
}

export interface DivergenceQuestion {
  number: number;
  title: string;
  category: string;
  isSensitive: boolean;
  /** One entry per partner, in partner order. */
  marks: DivergenceMark[];
  level: DivergenceLevel;
  spread: number;
  respondents: number;
  sharedPriority: boolean;
  hasTexts: boolean;
}

export interface DivergenceSummary {
  partners: { partnerId: string; fullName: string; marked: number }[];
  questions: DivergenceQuestion[];
  totals: {
    strong: number;
    moderate: number;
    aligned: number;
    insufficient: number;
    sharedPriorities: number;
    respondingPartners: number;
  };
}

const divergencesKey = (partnershipId: string) => ['questionnaire-divergences', partnershipId];

/** D11 (FR-11.4): where partner positions diverge, computed server-side. */
export function useDivergences(partnershipId: string) {
  return useQuery({
    queryKey: divergencesKey(partnershipId),
    queryFn: () =>
      apiFetch<DivergenceSummary>(`/partnerships/${partnershipId}/questionnaire/divergences`),
  });
}

/** Architect's reading order: strong first, heavy questions before light ones. */
export function divergenceRank(question: DivergenceQuestion): number {
  const byLevel = { strong: 0, moderate: 1, aligned: 2, insufficient: 3 }[question.level];
  return byLevel * 10 + (question.isSensitive ? 0 : 1);
}

/** «И. Петров» → «ИП»: column headers of the matrix stay narrow. */
export function initialsOf(fullName: string): string {
  return fullName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

/** Absolute cabinet URL for copying — the partner opens it in any browser. */
export function cabinetUrl(link: string): string {
  return `${window.location.origin}${link}`;
}

/** Groups reactions by methodology block number for the scenario overlay. */
export function reactionsByQuestion(
  reactions: QuestionnaireReaction[] | undefined,
): Map<number, QuestionnaireReaction[]> {
  const map = new Map<number, QuestionnaireReaction[]>();
  for (const reaction of reactions ?? []) {
    const list = map.get(reaction.questionNumber) ?? [];
    list.push(reaction);
    map.set(reaction.questionNumber, list);
  }
  // «Очень важно» first, then «важно», then the rest — the architect scans top-down.
  const rank: Record<string, number> = { high: 0, medium: 1, low: 2 };
  for (const list of map.values()) {
    list.sort((a, b) => (rank[a.importance ?? 'low'] ?? 3) - (rank[b.importance ?? 'low'] ?? 3));
  }
  return map;
}

/** How many partners flagged the question as «очень важно». */
export function highImportanceCount(reactions: QuestionnaireReaction[] | undefined): number {
  return (reactions ?? []).filter((reaction) => reaction.importance === 'high').length;
}
