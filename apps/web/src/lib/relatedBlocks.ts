import type { Clause } from '../api/scenario';

type QuestionText = Pick<Clause['question'], 'number' | 'prompt' | 'helperQuestions'>;

/** Neither agreed nor marked as not applicable. */
export function isOpen(clause: Clause): boolean {
  return clause.status !== 'agreed' && clause.status !== 'not_applicable';
}

/**
 * Blocks that a question's own text refers to: «вопрос № 29», «вопросы № 14–15».
 * The links change together with the methodology texts.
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

const REFERENCE = String.raw`№\s*\d+(?:\s*[–-]\s*\d+)?`;
// «блок» or «вопрос» in any form, then a number or several: «блоки №4, №7 и №9».
// No lookbehind: Safari before 16.4 rejects it, and the whole bundle fails to load.
const MENTION = new RegExp(
  String.raw`(?:^|[^а-яё])(?:блок|вопрос)(?:а|у|ом|е|и|ы|ов|ам|ами|ах)?\s*(${REFERENCE}(?:\s*(?:,|и)\s*${REFERENCE})*)`,
  'giu',
);

/**
 * Blocks that the architect's own words refer to, as ranges. Here a bare «№ 12»
 * may be the number of a contract, so only «блок № 12» or «вопрос № 12» counts.
 */
function mentionedRanges(html: string): [number, number][] {
  const text = html
    .replace(/<\/?(?:p|li|ul|ol|br|h\d|blockquote|pre)\b[^>]*>/gi, '|')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ');
  return [...text.matchAll(MENTION)].flatMap(([, list = '']) =>
    [...list.matchAll(/(\d+)(?:\s*[–-]\s*(\d+))?/g)].map(([, from, to]): [number, number] => [
      Number(from),
      Number(to ?? from),
    ]),
  );
}

/** Blocks that a block's question, wording or rationale refers to. */
export function relatedClauses(clause: Clause, clauses: Clause[]): Clause[] {
  const numbers = relatedNumbers(clause.question);
  const ranges = [clause.text, clause.rationale].flatMap((text) => mentionedRanges(text ?? ''));
  return clauses.filter(
    ({ question: { number } }) =>
      number !== clause.question.number &&
      (numbers.includes(number) || ranges.some(([from, to]) => from <= number && number <= to)),
  );
}
