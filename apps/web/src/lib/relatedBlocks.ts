import type { Clause } from '../api/scenario';

type QuestionText = Pick<Clause['question'], 'number' | 'prompt' | 'helperQuestions'>;

/** Neither agreed nor marked as not applicable. */
export function isOpen(clause: Clause): boolean {
  return clause.status !== 'agreed' && clause.status !== 'not_applicable';
}

/**
 * Blocks that a question's own text refers to: «вопрос № 29», «вопросы № 14–15».
 * The methodology texts are the only source, so the links change with them.
 */
export function relatedNumbers(question: QuestionText): number[] {
  const text = [question.prompt ?? '', ...question.helperQuestions].join('\n');
  const numbers = new Set<number>();
  for (const [, from, to] of text.matchAll(/№\s*(\d+)(?:\s*[–-]\s*(\d+))?/g)) {
    for (let n = Number(from); n <= Number(to ?? from); n += 1) {
      numbers.add(n);
    }
  }
  numbers.delete(question.number);
  return [...numbers].sort((a, b) => a - b);
}

export function relatedClauses(clause: Clause, clauses: Clause[]): Clause[] {
  const numbers = relatedNumbers(clause.question);
  return clauses.filter((c) => numbers.includes(c.question.number));
}
