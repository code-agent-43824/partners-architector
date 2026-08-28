import type { QuestionnaireImportance } from '@prisma/client';

/**
 * D11 — divergence summary (FR-11.4). What the architect needs before (and
 * during) a session: where partners disagree about how important a question
 * is, and where they wrote different things about it.
 *
 * Deliberately narrow about what is *computed*: only the importance spread.
 * Answer texts are never compared automatically — we have no LLM (SEC-4, and
 * our own AI is Phases 7–8) — they are carried through so the UI can put them
 * side by side for the architect to read.
 */

const WEIGHT: Record<QuestionnaireImportance, number> = { low: 1, medium: 2, high: 3 };

/** Strong = «очень важно» vs «не важно»; moderate = one step apart. */
export type DivergenceLevel = 'strong' | 'moderate' | 'aligned' | 'insufficient';

export interface DivergenceMark {
  partnerId: string;
  importance: QuestionnaireImportance | null;
  text: string | null;
}

export interface DivergenceQuestion {
  number: number;
  title: string;
  category: string;
  isSensitive: boolean;
  /** One entry per partner, in partner order; unanswered ones included. */
  marks: DivergenceMark[];
  level: DivergenceLevel;
  /** max − min over the partners who marked it (0 when fewer than two did). */
  spread: number;
  respondents: number;
  /** Everyone who answered marked it «очень важно» — a shared priority. */
  sharedPriority: boolean;
  /** Two or more partners wrote their own answer — worth reading side by side. */
  hasTexts: boolean;
}

export interface DivergencePartner {
  partnerId: string;
  fullName: string;
  /** Questions this partner marked at all. */
  marked: number;
}

export interface DivergenceSummary {
  partners: DivergencePartner[];
  questions: DivergenceQuestion[];
  totals: {
    strong: number;
    moderate: number;
    aligned: number;
    insufficient: number;
    sharedPriorities: number;
    /** Partners who marked at least one question. */
    respondingPartners: number;
  };
}

export interface DivergenceInput {
  partners: { id: string; fullName: string }[];
  questions: {
    id: string;
    number: number;
    title: string;
    category: string;
    isSensitive: boolean;
  }[];
  answers: {
    questionId: string;
    partnerId: string;
    importance: QuestionnaireImportance | null;
    text: string | null;
  }[];
}

/** Pure builder — no database, so the rules stay testable in isolation. */
export function buildDivergenceSummary(input: DivergenceInput): DivergenceSummary {
  const byQuestion = new Map<string, Map<string, DivergenceMark>>();
  for (const answer of input.answers) {
    const perPartner = byQuestion.get(answer.questionId) ?? new Map<string, DivergenceMark>();
    perPartner.set(answer.partnerId, {
      partnerId: answer.partnerId,
      importance: answer.importance,
      text: normalize(answer.text),
    });
    byQuestion.set(answer.questionId, perPartner);
  }

  const markedByPartner = new Map<string, number>();
  const questions: DivergenceQuestion[] = input.questions.map((question) => {
    const perPartner = byQuestion.get(question.id);
    const marks: DivergenceMark[] = input.partners.map((partner) => {
      const mark = perPartner?.get(partner.id);
      return {
        partnerId: partner.id,
        importance: mark?.importance ?? null,
        text: mark?.text ?? null,
      };
    });

    const weights: number[] = [];
    for (const mark of marks) {
      if (mark.importance) {
        weights.push(WEIGHT[mark.importance]);
        markedByPartner.set(mark.partnerId, (markedByPartner.get(mark.partnerId) ?? 0) + 1);
      }
    }

    const respondents = weights.length;
    const spread = respondents >= 2 ? Math.max(...weights) - Math.min(...weights) : 0;
    const level: DivergenceLevel =
      respondents < 2
        ? 'insufficient'
        : spread >= 2
          ? 'strong'
          : spread === 1
            ? 'moderate'
            : 'aligned';

    return {
      number: question.number,
      title: question.title,
      category: question.category,
      isSensitive: question.isSensitive,
      marks,
      level,
      spread,
      respondents,
      sharedPriority:
        respondents >= 2 && marks.every((mark) => !mark.importance || mark.importance === 'high'),
      hasTexts: marks.filter((mark) => mark.text !== null).length >= 2,
    };
  });

  return {
    partners: input.partners.map((partner) => ({
      partnerId: partner.id,
      fullName: partner.fullName,
      marked: markedByPartner.get(partner.id) ?? 0,
    })),
    questions,
    totals: {
      strong: questions.filter((question) => question.level === 'strong').length,
      moderate: questions.filter((question) => question.level === 'moderate').length,
      aligned: questions.filter((question) => question.level === 'aligned').length,
      insufficient: questions.filter((question) => question.level === 'insufficient').length,
      sharedPriorities: questions.filter((question) => question.sharedPriority).length,
      respondingPartners: markedByPartner.size,
    },
  };
}

/** Order for the architect: strong first, heavy questions before light ones. */
export function divergenceRank(question: DivergenceQuestion): number {
  const byLevel = { strong: 0, moderate: 1, aligned: 2, insufficient: 3 }[question.level];
  return byLevel * 10 + (question.isSensitive ? 0 : 1);
}

function normalize(text: string | null): string | null {
  const trimmed = (text ?? '').trim();
  return trimmed === '' ? null : trimmed;
}
