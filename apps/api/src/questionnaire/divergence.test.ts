import { describe, expect, it } from 'vitest';

import { buildDivergenceSummary, type DivergenceInput, divergenceRank } from './divergence';

const PARTNERS = [
  { id: 'p1', fullName: 'Иван' },
  { id: 'p2', fullName: 'Мария' },
  { id: 'p3', fullName: 'Алексей' },
];

const QUESTIONS = [
  { id: 'q1', number: 1, title: 'Состав', category: 'Партнёрский', isSensitive: false },
  { id: 'q9', number: 9, title: 'Убытки', category: 'Экономика', isSensitive: true },
  { id: 'q5', number: 5, title: 'Доли', category: 'Доли', isSensitive: true },
  { id: 'q20', number: 20, title: 'Тупик', category: 'Конфликты', isSensitive: false },
];

function build(answers: DivergenceInput['answers']) {
  return buildDivergenceSummary({ partners: PARTNERS, questions: QUESTIONS, answers });
}

describe('buildDivergenceSummary', () => {
  it('classifies the importance spread', () => {
    const summary = build([
      // «очень важно» vs «не важно» — сильное расхождение.
      { questionId: 'q9', partnerId: 'p1', importance: 'high', text: null },
      { questionId: 'q9', partnerId: 'p2', importance: 'low', text: null },
      // на шаг — умеренное.
      { questionId: 'q1', partnerId: 'p1', importance: 'medium', text: null },
      { questionId: 'q1', partnerId: 'p2', importance: 'high', text: null },
      // одинаково — согласие.
      { questionId: 'q20', partnerId: 'p1', importance: 'medium', text: null },
      { questionId: 'q20', partnerId: 'p2', importance: 'medium', text: null },
      // отметил один — данных не хватает.
      { questionId: 'q5', partnerId: 'p1', importance: 'high', text: null },
    ]);

    const byNumber = new Map(summary.questions.map((question) => [question.number, question]));
    expect(byNumber.get(9)).toMatchObject({ level: 'strong', spread: 2, respondents: 2 });
    expect(byNumber.get(1)).toMatchObject({ level: 'moderate', spread: 1 });
    expect(byNumber.get(20)).toMatchObject({ level: 'aligned', spread: 0 });
    expect(byNumber.get(5)).toMatchObject({ level: 'insufficient', respondents: 1 });
    expect(summary.totals).toMatchObject({
      strong: 1,
      moderate: 1,
      aligned: 1,
      insufficient: 1,
      respondingPartners: 2,
    });
  });

  it('keeps a slot for every partner, including silent ones', () => {
    const summary = build([{ questionId: 'q1', partnerId: 'p1', importance: 'high', text: null }]);

    const question = summary.questions[0]!;
    expect(question.marks.map((mark) => mark.partnerId)).toEqual(['p1', 'p2', 'p3']);
    expect(question.marks[1]!.importance).toBeNull();
    expect(summary.partners).toEqual([
      { partnerId: 'p1', fullName: 'Иван', marked: 1 },
      { partnerId: 'p2', fullName: 'Мария', marked: 0 },
      { partnerId: 'p3', fullName: 'Алексей', marked: 0 },
    ]);
  });

  it('flags a shared priority only when everyone who answered said «очень важно»', () => {
    const shared = build([
      { questionId: 'q5', partnerId: 'p1', importance: 'high', text: null },
      { questionId: 'q5', partnerId: 'p2', importance: 'high', text: null },
    ]);
    expect(shared.questions.find((q) => q.number === 5)?.sharedPriority).toBe(true);
    expect(shared.totals.sharedPriorities).toBe(1);

    const mixed = build([
      { questionId: 'q5', partnerId: 'p1', importance: 'high', text: null },
      { questionId: 'q5', partnerId: 'p2', importance: 'medium', text: null },
    ]);
    expect(mixed.questions.find((q) => q.number === 5)?.sharedPriority).toBe(false);
  });

  it('carries texts side by side and trims blanks — never compares them', () => {
    const summary = build([
      { questionId: 'q5', partnerId: 'p1', importance: 'high', text: '  Считать по вкладу  ' },
      { questionId: 'q5', partnerId: 'p2', importance: 'high', text: 'Поровну' },
      { questionId: 'q1', partnerId: 'p1', importance: 'low', text: '   ' },
      { questionId: 'q1', partnerId: 'p2', importance: 'low', text: 'Только я' },
    ]);

    const shares = summary.questions.find((question) => question.number === 5)!;
    expect(shares.hasTexts).toBe(true);
    expect(shares.marks[0]!.text).toBe('Считать по вкладу');
    expect(shares.marks[1]!.text).toBe('Поровну');
    // Одинаковая важность при разных текстах остаётся «согласием» по важности:
    // сравнение смыслов — работа архитектора, не наша.
    expect(shares.level).toBe('aligned');

    const single = summary.questions.find((question) => question.number === 1)!;
    expect(single.marks[0]!.text).toBeNull();
    expect(single.hasTexts).toBe(false);
  });

  it('handles an empty questionnaire without inventing divergences', () => {
    const summary = build([]);
    expect(summary.totals).toMatchObject({
      strong: 0,
      moderate: 0,
      aligned: 0,
      insufficient: QUESTIONS.length,
      respondingPartners: 0,
    });
  });

  it('ranks strong and heavy questions to the top', () => {
    const summary = build([
      { questionId: 'q9', partnerId: 'p1', importance: 'high', text: null },
      { questionId: 'q9', partnerId: 'p2', importance: 'low', text: null },
      { questionId: 'q1', partnerId: 'p1', importance: 'high', text: null },
      { questionId: 'q1', partnerId: 'p2', importance: 'low', text: null },
      { questionId: 'q20', partnerId: 'p1', importance: 'medium', text: null },
      { questionId: 'q20', partnerId: 'p2', importance: 'high', text: null },
    ]);

    const order = [...summary.questions]
      .sort((a, b) => divergenceRank(a) - divergenceRank(b) || a.number - b.number)
      .map((question) => question.number);
    // Сильные (тяжёлый №9 раньше лёгкого №1), затем умеренное №20, затем без данных.
    expect(order.slice(0, 3)).toEqual([9, 1, 20]);
  });
});
