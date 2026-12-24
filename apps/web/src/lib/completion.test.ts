import { describe, expect, it } from 'vitest';

import type { Clause } from '../api/scenario';
import { completionState } from './completion';

function clause(number: number, patch: object = {}): Clause {
  return {
    status: 'agreed',
    signoffs: [
      { partnerId: 'a', agreed: true },
      { partnerId: 'b', agreed: true },
    ],
    structuredData: null,
    question: { number, isSensitive: false, prompt: null, helperQuestions: [] },
    ...patch,
  } as unknown as Clause;
}

const shares = (a: number, b: number) => ({
  shares: {
    mode: 'manual',
    allocations: [
      { partnerId: 'a', percent: a },
      { partnerId: 'b', percent: b },
    ],
  },
});

describe('completionState', () => {
  it('finds nothing in a finished session', () => {
    const clauses = [
      clause(1, { status: 'not_applicable', signoffs: [] }),
      clause(5, { structuredData: shares(33.3, 66.7) }),
    ];
    expect(completionState(clauses, ['a', 'b'], 5)).toEqual({
      open: 0,
      openHeavy: 0,
      unconfirmed: 0,
      waiting: [],
      sharesTotal: null,
    });
  });

  it('counts open blocks, missing confirmations and a wrong total', () => {
    const clauses = [
      clause(1, { status: 'parked' }),
      clause(2, {
        status: 'disputed',
        question: { number: 2, isSensitive: true, prompt: null, helperQuestions: [] },
      }),
      clause(3, { signoffs: [{ partnerId: 'a', agreed: true }] }),
      clause(5, { structuredData: shares(70, 20) }),
    ];
    expect(completionState(clauses, ['a', 'b'], 5)).toEqual({
      open: 2,
      openHeavy: 1,
      unconfirmed: 1,
      waiting: [],
      sharesTotal: 90,
    });
  });

  it('names agreed blocks that rely on a block still open', () => {
    const refersTo = (number: number, ...others: number[]) => ({
      question: {
        number,
        isSensitive: false,
        prompt: null,
        helperQuestions: others.map((other) => `вопрос № ${other}`),
      },
    });
    const clauses = [
      clause(4),
      clause(8, refersTo(8, 4)), // settled: №4 is agreed
      clause(9, { ...refersTo(9, 6, 29), status: 'in_progress' }), // open itself
      clause(28, refersTo(28, 4, 29)),
      clause(29, { status: 'not_started' }),
    ];
    expect(completionState(clauses, ['a', 'b'], 5).waiting).toEqual([{ block: 28, on: [29] }]);
    clauses[4] = clause(29, { status: 'not_applicable' });
    expect(completionState(clauses, ['a', 'b'], 5).waiting).toEqual([]);
  });
});
