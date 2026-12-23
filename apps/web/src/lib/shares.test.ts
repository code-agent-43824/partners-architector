import { describe, expect, it } from 'vitest';

import type { SharesData } from '../api/scenario';
import { percentText, withPercent } from './shares';

const STORED: SharesData = {
  mode: 'manual',
  allocations: [
    { partnerId: 'a', percent: 70 },
    { partnerId: 'b', percent: 30 },
  ],
};

describe('shares', () => {
  it('changes one partner and keeps the stored percentages of the others', () => {
    expect(withPercent(STORED, ['a', 'b', 'c'], 'a', 60).allocations).toEqual([
      { partnerId: 'a', percent: 60 },
      { partnerId: 'b', percent: 30 },
      { partnerId: 'c', percent: 0 },
    ]);
  });

  it('shows the stored percentage, or the typed text while it means the same', () => {
    expect(percentText(STORED, 'a', undefined)).toBe('70');
    expect(percentText(STORED, 'a', '70.0')).toBe('70.0');
    expect(percentText(STORED, 'c', undefined)).toBe('');
    // A restored version replaces what had been typed before.
    expect(percentText(STORED, 'a', '99')).toBe('70');
  });
});
