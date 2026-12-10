import { InvestmentEventType, type InvestmentEventIdentity } from '../../models/investment/core.js';
import { keyOf } from '../idempotency.js';
import { roundToDecimals } from '../money.js';

const ratioOf = (identity: InvestmentEventIdentity): number[] =>
  identity.type === InvestmentEventType.enum.split ? [identity.ratioFrom ?? 0, identity.ratioTo ?? 0] : [];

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
