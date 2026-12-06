import * as R from 'remeda';
import type { MovementParts } from '../../models/account.js';
import { InvestmentEventType, type InvestmentEvent, type TradeType } from '../../models/investment/core.js';
import { legsNet } from '../balance.js';

export const feesOf = (event: InvestmentEvent): number => event.fees ?? 0;

/** The cash a buy takes out of its cash account. */
export const buyLeg = (event: InvestmentEvent): number => event.quantity * event.unitCost + feesOf(event);

/** The cash a sell puts into its cash account. */
export const sellLeg = (event: InvestmentEvent): number => event.quantity * event.unitCost - feesOf(event);

type Legs = Pick<MovementParts, 'buyLegs' | 'sellLegs'>;

const settled = (
  trades: readonly InvestmentEvent[],
  type: TradeType,
  date: string,
  leg: (event: InvestmentEvent) => number,
): number =>
  R.sumBy(
    trades.filter((trade) => trade.type === type && trade.date <= date),
    leg,
  );

/** The legs of one cash account's trades that are dated on or before `date`. */
export const through = (trades: readonly InvestmentEvent[], date: string): Legs => ({
  buyLegs: settled(trades, InvestmentEventType.enum.buy, date, buyLeg),
  sellLegs: settled(trades, InvestmentEventType.enum.sell, date, sellLeg),
});

/** The net cash the legs dated after `today` and through `horizon` will still move. */
export const ahead = (trades: readonly InvestmentEvent[], today: string, horizon: string): number =>
  legsNet(through(trades, horizon)) - legsNet(through(trades, today));
