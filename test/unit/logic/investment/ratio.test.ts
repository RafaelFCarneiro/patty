import { describe, expect, it } from 'vitest';
import * as ratio from '../../../../src/logic/investment/ratio.js';

describe('ratio', () => {
  it.each([
    [2, 4, [1, 2]],
    [3, 6, [1, 2]],
    [1, 2, [1, 2]],
    [3, 2, [3, 2]],
    [10, 15, [2, 3]],
  ])('reduces %i:%i to %j', (ratioFrom, ratioTo, expected) => {
    expect(ratio.reduced({ ratioFrom, ratioTo })).toEqual(expected);
  });

  it('maps ratioFrom to from and ratioTo to to, defaulting a missing side to 1', () => {
    expect(ratio.of({ ratioFrom: 3, ratioTo: 5 })).toEqual([3, 5]);
    expect(ratio.of({ ratioFrom: null, ratioTo: null })).toEqual([1, 1]);
    expect(ratio.of({})).toEqual([1, 1]);
  });

  it('is to over from', () => {
    expect(ratio.factor({ ratioFrom: 1, ratioTo: 3 })).toBe(3);
    expect(ratio.factor({ ratioFrom: 4, ratioTo: 1 })).toBe(0.25);
  });
});
