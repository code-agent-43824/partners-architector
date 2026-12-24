import { describe, expect, it } from 'vitest';

import { relatedNumbers } from './relatedBlocks';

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
