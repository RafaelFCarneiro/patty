import * as R from 'remeda';
import type { TradeLegs } from '../../models/account.js';
import { InvestmentEventType, type InvestmentEvent, type TradeType } from '../../models/investment/core.js';
import { legsNet } from '../balance.js';

const feesOf = (event: InvestmentEvent): number => event.fees ?? 0;

export const buyLeg = (event: InvestmentEvent): number => event.quantity * event.unitCost + feesOf(event);

export const sellLeg = (event: InvestmentEvent): number => event.quantity * event.unitCost - feesOf(event);

const isTradeOn =
  (type: TradeType, date: string) =>
  (trade: InvestmentEvent): boolean =>
    trade.type === type && trade.date <= date;

const settled = (
  trades: readonly InvestmentEvent[],
  type: TradeType,
  date: string,
  leg: (event: InvestmentEvent) => number,
): number => R.pipe(trades, R.filter(isTradeOn(type, date)), R.sumBy(leg));

export const through = (trades: readonly InvestmentEvent[], date: string): TradeLegs => ({
  buyLegs: settled(trades, InvestmentEventType.enum.buy, date, buyLeg),
  sellLegs: settled(trades, InvestmentEventType.enum.sell, date, sellLeg),
});

/** The net cash the legs dated after `today` and through `horizon` will still move. */
export const ahead = (trades: readonly InvestmentEvent[], today: string, horizon: string): number =>
  legsNet(through(trades, horizon)) - legsNet(through(trades, today));

/** The cash accounts a write reads for the version it guards: each id once, never the investment account itself. */
export const cashAccountIds = (investmentAccountId: string, ids: ReadonlyArray<string | null | undefined>): string[] =>
  R.pipe(
    ids,
    R.filter(R.isNonNullish),
    R.filter((id) => id !== investmentAccountId),
    R.unique(),
  );
