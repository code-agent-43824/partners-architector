import { describe, expect, it } from 'vitest';

import type { Clause } from '../api/scenario';
import { relatedClauses, relatedNumbers } from './relatedBlocks';

const question = (number: number, prompt: string | null, ...helperQuestions: string[]) => ({
  number,
  prompt,
  helperQuestions,
});

describe('relatedNumbers', () => {
  it('reads single references and ranges from the prompt and the helpers', () => {
    expect(
      relatedNumbers(
        question(
          9,
          'Сверьтесь с матрицей (вопросы № 14–15).',
          'По оценке стоимости (вопрос № 29)?',
          'Этап из вопроса № 4 или вопрос № 29.',
        ),
      ),
    ).toEqual([4, 14, 15, 29]);
  });

  it('ignores a reference to the block itself and plain numbers', () => {
    expect(relatedNumbers(question(5, null, 'Вариант 1: 50% (вопрос № 5)'))).toEqual([]);
  });
});

describe('relatedClauses', () => {
  const block = (number: number, patch: object = {}): Clause =>
    ({
      status: 'agreed',
      text: null,
      rationale: null,
      notes: null,
      signoffs: [],
      question: question(number, null),
      ...patch,
    }) as unknown as Clause;
  const all = Array.from({ length: 30 }, (_, i) => block(i + 1));
  const linked = (patch: object) =>
    relatedClauses(block(1, patch), all).map((clause) => clause.question.number);

  it.each([
    ['по правилам блока №25', [25]],
    ['Вопросы № 14–15 решаем вместе', [14, 15]],
    ['см. блоки №4, №7 и № 9', [4, 7, 9]],
    ['в <strong>блоке</strong>&nbsp;№3', [3]],
    ['договор № 12 и приложение №2', []],
    ['блокировка № 12, блокнот №3', []],
    ['<p>Обсудили этот блок</p><p>№5 по списку</p>', []],
    ['блок 7 и вопрос 8', []],
    ['блок №1', []],
    ['блоки № 1–999999999999', all.slice(1).map((clause) => clause.question.number)],
  ])('reads the wording and the rationale: %s', (text, expected) => {
    expect(linked({ text })).toEqual(expected);
    expect(linked({ rationale: text })).toEqual(expected);
    expect(linked({ notes: text })).toEqual([]);
  });
});
