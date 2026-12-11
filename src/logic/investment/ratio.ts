import type { SplitRatio, SplitRatioFields } from '../../models/investment/core.js';

export const of = ({ ratioFrom, ratioTo }: SplitRatioFields): SplitRatio => [ratioFrom ?? 1, ratioTo ?? 1];

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

export const reduced = (event: SplitRatioFields): SplitRatio => {
  const [from, to] = of(event);
  const divisor = gcd(from, to);
  return [from / divisor, to / divisor];
};

export const factor = (event: SplitRatioFields): number => {
  const [from, to] = of(event);
  return to / from;
};
