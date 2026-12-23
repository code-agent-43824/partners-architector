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
    question: { number, isSensitive: false },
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
      sharesTotal: null,
    });
  });

  it('counts open blocks, missing confirmations and a wrong total', () => {
    const clauses = [
      clause(1, { status: 'parked' }),
      clause(2, { status: 'disputed', question: { number: 2, isSensitive: true } }),
      clause(3, { signoffs: [{ partnerId: 'a', agreed: true }] }),
      clause(5, { structuredData: shares(70, 20) }),
    ];
    expect(completionState(clauses, ['a', 'b'], 5)).toEqual({
      open: 2,
      openHeavy: 1,
      unconfirmed: 1,
      sharesTotal: 90,
    });
  });
});
