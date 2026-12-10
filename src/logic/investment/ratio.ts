import type { InvestmentEvent } from '../../models/investment/core.js';

type Ratio = Partial<Pick<InvestmentEvent, 'ratioFrom' | 'ratioTo'>>;

export const splitRatio = ({ ratioFrom, ratioTo }: Ratio): readonly [from: number, to: number] => [
  ratioFrom ?? 1,
  ratioTo ?? 1,
];

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

export const reducedRatio = (event: Ratio): readonly [from: number, to: number] => {
  const [from, to] = splitRatio(event);
  const divisor = gcd(from, to);
  return [from / divisor, to / divisor];
};
