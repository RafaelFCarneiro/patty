import { InvestmentEventType, type InvestmentEventIdentity } from '../../models/investment/core.js';
import { keyOf } from '../idempotency.js';
import { roundToDecimals } from '../money.js';
import { reducedRatio } from './ratio.js';

const ratioOf = (identity: InvestmentEventIdentity): number[] =>
  identity.type === InvestmentEventType.enum.split ? [...reducedRatio(identity)] : [];

export const deriveKey = (identity: InvestmentEventIdentity, decimals: number, discriminator?: string): string =>
  keyOf([
    identity.accountId,
    identity.assetId,
    identity.type,
    identity.date,
    identity.quantity,
    roundToDecimals(identity.unitCost, decimals),
    ...ratioOf(identity),
    discriminator ?? null,
  ]);
