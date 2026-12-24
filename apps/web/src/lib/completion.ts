import type { Clause } from '../api/scenario';
import { isOpen, relatedClauses } from './relatedBlocks';
import { percentOf } from './shares';

export interface CompletionState {
  /** Blocks neither agreed nor marked as not applicable. */
  open: number;
  /** Those of them that are sensitive («тяжёлые»). */
  openHeavy: number;
  /** Agreed blocks that not every partner has confirmed. */
  unconfirmed: number;
  /** Agreed blocks that refer to blocks still open. */
  waiting: { block: number; on: number[] }[];
  /** The total of the shares when it is not 100 %. */
  sharesTotal: number | null;
}

/** What is still open in a session about to be completed (FR-2.5, FR-7.1). */
export function completionState(
  clauses: Clause[],
  partnerIds: string[],
  sharesBlock: number,
): CompletionState {
  const open = clauses.filter(isOpen);
  const unconfirmed = clauses.filter(
    (c) =>
      c.status === 'agreed' &&
      !partnerIds.every((id) => c.signoffs.some((s) => s.partnerId === id && s.agreed)),
  );
  const shares = clauses.find((c) => c.question.number === sharesBlock);
  const total = partnerIds.reduce(
    (sum, id) => sum + percentOf(shares?.structuredData?.shares, id),
    0,
  );
  return {
    open: open.length,
    openHeavy: open.filter((c) => c.question.isSensitive).length,
    unconfirmed: unconfirmed.length,
    waiting: clauses
      .filter((c) => c.status === 'agreed')
      .map((c) => ({
        block: c.question.number,
        on: relatedClauses(c, clauses)
          .filter(isOpen)
          .map((related) => related.question.number),
      }))
      .filter(({ on }) => on.length > 0),
    sharesTotal:
      shares && shares.status !== 'not_applicable' && Math.abs(total - 100) >= 0.01
        ? Math.round(total * 100) / 100
        : null,
  };
}
