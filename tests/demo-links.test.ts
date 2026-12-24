import { describe, expect, it } from 'vitest';

import { DEMO_CLAUSES } from '../apps/api/src/seed/demo';
import { QUESTIONS } from '../apps/api/src/seed/questions';
import type { Clause } from '../apps/web/src/api/scenario';
import { completionState } from '../apps/web/src/lib/completion';
import { relatedClauses } from '../apps/web/src/lib/relatedBlocks';

// Here and not in apps/web: the web image is type-checked without the API's packages.
describe('links between the blocks of the demo case', () => {
  const demo = DEMO_CLAUSES.map(
    (clause) =>
      ({
        ...clause,
        signoffs: [],
        question: QUESTIONS.find((item) => item.number === clause.number),
      }) as unknown as Clause,
  );
  const links = (number: number) =>
    demo
      .filter((clause) => clause.question.number === number)
      .flatMap((clause) => relatedClauses(clause, demo))
      .map((clause) => clause.question.number);

  it('come from the questions, the wording and the rationale', () => {
    expect(links(20)).toEqual([15, 25]);
    expect(links(25)).toEqual([29]);
    expect(links(29)).toEqual([4, 25]);
  });

  it('name the agreed blocks that wait for open ones', () => {
    expect(completionState(demo, [], 5).waiting).toEqual([
      { block: 10, on: [15] },
      { block: 20, on: [15, 25] },
      { block: 28, on: [29] },
    ]);
  });
});
