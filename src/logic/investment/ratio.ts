import type { InvestmentEventIdentity, SplitRatio } from '../../models/investment/core.js';

export const of = ({ ratioFrom, ratioTo }: Pick<InvestmentEventIdentity, 'ratioFrom' | 'ratioTo'>): SplitRatio => [
  ratioFrom ?? 1,
  ratioTo ?? 1,
];

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

export const reduced = (event: Pick<InvestmentEventIdentity, 'ratioFrom' | 'ratioTo'>): SplitRatio => {
  const [from, to] = of(event);
  const divisor = gcd(from, to);
  return [from / divisor, to / divisor];
};

export const factor = (event: Pick<InvestmentEventIdentity, 'ratioFrom' | 'ratioTo'>): number => {
  const [from, to] = of(event);
  return to / from;
};
