import type { BalanceParts, PendingParts } from '../models/account.js';

export const computeBalance = (p: BalanceParts): number =>
  p.initialBalance + p.income - p.expenses + p.transfersIn - p.transfersOut - p.buyLegs + p.sellLegs;

export const computeProjectedBalance = (effective: number, pending: PendingParts, legsAhead = 0): number =>
  effective + pending.income - pending.expenses + pending.transfersIn - pending.transfersOut + legsAhead;

export const legsNet = (p: Pick<BalanceParts, 'buyLegs' | 'sellLegs'>): number => p.sellLegs - p.buyLegs;
