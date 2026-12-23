import type { QuestionnaireImportance, QuestionnaireInviteStatus } from '@prisma/client';

/** One partner's questionnaire state, as the architect sees it. */
export interface PartnerQuestionnaireStatus {
  partnerId: string;
  fullName: string;
  inviteId: string;
  /** Cabinet path to hand to the partner, e.g. `/q/<token>`. */
  link: string;
  status: QuestionnaireInviteStatus;
  openedAt: string | null;
  submittedAt: string | null;
  /** Questions with an importance set. */
  marked: number;
  /** Questions with a non-empty answer text. */
  answered: number;
  total: number;
}

/** Readiness of the whole case: what to show before working on questions. */
export interface QuestionnaireSummary {
  partners: PartnerQuestionnaireStatus[];
  total: number;
  submitted: number;
  inProgress: number;
  notStarted: number;
  /** True when at least one partner has not submitted yet. */
  incomplete: boolean;
}

/** One partner's reaction to one question — overlaid on the architect's list. */
export interface QuestionnaireReaction {
  questionId: string;
  /** Methodology block number 1–30 — how the web keys its question list. */
  questionNumber: number;
  partnerId: string;
  partnerName: string;
  importance: QuestionnaireImportance | null;
  text: string | null;
}

/** A question as shown in the partner cabinet. */
export interface CabinetQuestion {
  id: string;
  number: number;
  title: string;
  prompt: string | null;
  category: string;
  importance: QuestionnaireImportance | null;
  text: string | null;
}

/** Everything the partner cabinet renders for one secret link. */
export interface CabinetView {
  partnershipName: string;
  partnerName: string;
  status: QuestionnaireInviteStatus;
  /** The case is archived: the answers can be read but not changed. */
  closed: boolean;
  submittedAt: string | null;
  marked: number;
  answered: number;
  total: number;
  questions: CabinetQuestion[];
}
