import { withUntrustedRecords } from '../instructions.js';
import { WEEKDAY_HOURS_NOTE } from '../../../models/timestamp.js';
import { ToolName } from '../tool-name.js';
import * as assetAdapters from '../../../adapters/assets.js';
import * as assetPriceAdapters from '../../../adapters/asset-prices.js';
import * as investmentAdapters from '../../../adapters/investment-events.js';
import {
  deleteWithPrices,
  deletePrice,
  listAssets,
  registerAsset,
  setAssetPrice,
  updateRegistered,
} from '../../../controllers/investment/assets.js';
import {
  deleteInvestmentEvent,
  listInvestmentEvents,
  openPosition,
  updateInvestmentEvent,
} from '../../../controllers/investment/events.js';
import { recordDividend } from '../../../controllers/investment/dividends.js';
import { buyAsset, recordSplit, sellAsset } from '../../../controllers/investment/trades.js';
import { getPortfolio } from '../../../controllers/investment/portfolio.js';
import {
  DEFAULT_MANUAL_PRICE_STALE_DAYS,
  DEFAULT_PRICE_STALE_HOURS,
  ListAssetsSchema,
  RegisterAssetSchema,
  DeleteAssetPriceSchema,
  DeleteAssetSchema,
  UpdateAssetSchema,
} from '../../../models/investment/asset.js';
import {
  DeleteInvestmentEventSchema,
  GetPortfolioSchema,
  ListInvestmentEventsSchema,
  OpenPositionSchema,
  CASH_CURRENCY_NOTE,
  TODAY_NOTE,
  DIVIDEND_CATEGORY,
  DIVIDEND_DESCRIPTION_DEFAULT,
  RecordDividendSchema,
  RecordSplitSchema,
  TradeSchema,
  UpdateInvestmentEventSchema,
} from '../../../models/investment/core.js';
import { TransactionSource } from '../../../models/transaction.js';
import * as transactionAdapters from '../../../adapters/transactions.js';
import { SetAssetPricesSchema } from '../../../wire/in/assets.js';
import { PromptName } from '../../../models/prompts.js';
import { PRODUCT_NAME } from '../../../models/package.js';
import { withPreviewSteps } from '../deletion.js';
import { defineTool } from '../definition.js';
import { workflowCall } from '../workflow-call.js';
import { MUTATING, READ_ONLY } from '../annotations.js';
import { fromResult, json } from '../respond.js';
import * as assetRules from '../../../logic/investment/asset.js';

const T = ToolName.enum;

const PRICE_SOURCING_NOTE =
  `${PRODUCT_NAME} never fetches prices itself (local-first, zero external calls — ADR-026, Feature Design 023). ` +
  'The AI agent sources current quotes (or asks the user for a manually valued asset) and posts them with ' +
  `${T.set_asset_prices}; a price change is never a transaction, so cash-flow reports are untouched. ` +
  `The whole refresh is a workflow: ${workflowCall(PromptName.enum.refresh_quotes)}. `;

const SHARED_BY_ALL = 'shared by every user of the instance';
const SHARED_ASSETS_NOTE = `Assets are ${SHARED_BY_ALL}`;
const SHARED_PRICES_NOTE = `Assets and their prices are ${SHARED_BY_ALL}`;

const registerAssetTool = defineTool({
  name: T.register_asset,
  config: {
    annotations: MUTATING,
    title: 'Register asset',
    description:
      'Register something with a price: a stock, ETF, REIT (FII), BDR or fixed-income product, by symbol and ' +
      'exchange (e.g. NU on NYSE, KNCR11 on B3). `currency` is the quote currency; `pricing` is "market" (a public ' +
      'quote exists) or "manual" (the agent posts the value, e.g. a CDB). Idempotent on symbol + exchange: an ' +
      'asset already registered is returned unchanged (a new name only renames it) with a warning for any other ' +
      `field that differs; change them with ${T.update_asset} (the currency never changes). ` +
      `${SHARED_ASSETS_NOTE}. BTC and USDC are currencies, not ` +
      `assets: keep those as accounts in that currency. ${PRICE_SOURCING_NOTE}`,
    inputSchema: RegisterAssetSchema.shape,
  },
  handle: async (args, { deps, runEffects }) => {
    const flow = () => registerAsset(deps, args).map(assetAdapters.outcomeToDb);
    return fromResult(await runEffects(flow));
  },
});

const listAssetsTool = defineTool({
  name: T.list_assets,
  config: {
    annotations: READ_ONLY,
    title: 'List assets',
    description:
      'Registered assets with their latest price, `priceAsOf`, `stale` and `noPrice`. Staleness is per pricing ' +
      `class: market quotes after PRICE_STALE_HOURS (default ${DEFAULT_PRICE_STALE_HOURS} h of weekdays), manual ` +
      `values after MANUAL_PRICE_STALE_DAYS (default ${DEFAULT_MANUAL_PRICE_STALE_DAYS} elapsed days). ` +
      `${WEEKDAY_HOURS_NOTE} ` +
      'Filter by `assetClass`, or pass `staleOnly` for the ' +
      `assets that need a fresh price. ${PRICE_SOURCING_NOTE}`,
    inputSchema: ListAssetsSchema.shape,
  },
  handle: async (args, { deps }) => json(await listAssets(deps, args)),
});

const setAssetPricesTool = defineTool({
  name: T.set_asset_prices,
  config: {
    annotations: MUTATING,
    title: 'Set asset prices (bulk)',
    description:
      'Post the price of ONE unit of each asset, in the asset currency, as of an ISO 8601 `asOf`. `asset` is a ' +
      'symbol, or EXCHANGE:SYMBOL when one symbol is quoted on two exchanges. Prices are kept as history (the ' +
      'newest `asOf` is the current one); a price for an instant already on file is revised. Partial success: an ' +
      "unknown asset fails only its own item — check each item's status. " +
      `${SHARED_PRICES_NOTE}. ` +
      PRICE_SOURCING_NOTE,
    inputSchema: SetAssetPricesSchema.shape,
  },
  handle: async (args, { deps, runEffectsSequence }) => {
    const outcomes = await runEffectsSequence(
      args.prices,
      (item) => () => setAssetPrice(deps, item).map(assetPriceAdapters.outcomeToDb),
    );
    return json(assetPriceAdapters.bulkResultToWireOut(assetRules.buildBulkResult(args.prices, outcomes)));
  },
});

const updateAssetTool = defineTool({
  name: T.update_asset,
  config: {
    annotations: MUTATING,
    title: 'Update asset',
    description:
      'Change the symbol, exchange, name, assetClass or pricing of a registered asset, normalized as ' +
      `${T.register_asset} does; only provided fields change. Its events and prices follow. The currency can't ` +
      'change: every price and cost already saved is in it, so sending `currency` is refused (an unused asset can ' +
      'be deleted and registered again). A symbol and exchange that belong to another asset are refused. ' +
      `${SHARED_ASSETS_NOTE}.`,
    inputSchema: UpdateAssetSchema.shape,
  },
  handle: async (args, { deps, runEffects }) => {
    const flow = () => updateRegistered(deps, args).map(assetAdapters.outcomeToDb);
    return fromResult(await runEffects(flow));
  },
});

const deleteAssetTool = defineTool({
  name: T.delete_asset,
  config: {
    annotations: MUTATING,
    title: 'Delete asset',
    description: withPreviewSteps(
      'Delete a registered asset and every price saved for it. The preview shows the asset, how many prices go with ' +
        'it and their first and last dates. Refused (`in_use`, with the counts) while you have investment events or ' +
        `dividends on it. ${SHARED_ASSETS_NOTE}: one another user still uses is not ` +
        'deleted and nothing is removed, the answer being `conflict`; a conflict that repeats means the asset is ' +
        'still used on this instance.',
    ),
    inputSchema: DeleteAssetSchema.shape,
  },
  handle: async (args, { deps, runEffects }) => {
    const flow = () => deleteWithPrices(deps, args).map(assetPriceAdapters.outcomeToDb).map(assetAdapters.outcomeToDb);
    return fromResult(await runEffects(flow));
  },
});

const deleteAssetPriceTool = defineTool({
  name: T.delete_asset_price,
  config: {
    annotations: MUTATING,
    title: 'Delete asset price',
    description: withPreviewSteps(
      'Delete one saved price, identified by `asset` and `asOf` (any offset; `priceAsOf` of the asset list works as ' +
        'it is). The preview shows the price and, when it is the current one, which price becomes current, or that ' +
        'the asset is left with no price (`noPrice`, value null, never 0). A price that is not on file deletes ' +
        'nothing ({ deleted: false }). Older prices are not listed: delete one by the `asOf` it was posted with. ' +
        'Exchange rates have no delete: setting a rate again overwrites it. ' +
        `${SHARED_PRICES_NOTE}: deleting the current price changes the value every user sees.`,
    ),
    inputSchema: DeleteAssetPriceSchema.shape,
  },
  handle: async (args, { deps, runEffects }) => {
    const flow = () => deletePrice(deps, args).map(assetPriceAdapters.outcomeToDb);
    return fromResult(await runEffects(flow));
  },
});

const openPositionTool = defineTool({
  name: T.open_position,
  config: {
    annotations: MUTATING,
    title: 'Open position',
    description: withUntrustedRecords(
      'Convert a static investment account into a holding: record the quantity of an asset held in an ' +
        'investment account, at an average cost (default: the latest price, with a warning that P&L starts there; ' +
        'with no price either the call is refused — set a price or give avgCost). `remainingCash` (default 0) ' +
        "is the account's cash balance AFTER the conversion: the account's starting balance is set in the SAME " +
        'write so that balance equals it, whatever activity the account already has (existing transactions are ' +
        'offset, not erased; the response reports `existingActivity`). Delete entries that only recorded market ' +
        'moves (e.g. "Rendimentos" adjustments) BEFORE converting: they are not money and would stay in ' +
        'cash-flow reports. The account remembers its earlier starting balance, which comes back with its last ' +
        'event. `date` defaults to today and cannot be after it. ' +
        `${TODAY_NOTE}. One opening ` +
        `per account and asset (enforced by the database): edit it with ${T.update_investment_event}. Not a ` +
        'transaction — nothing here touches spending summaries. Positions are derived from events, never stored; ' +
        `read them with ${T.get_portfolio}.`,
    ),
    inputSchema: OpenPositionSchema.shape,
  },
  handle: async (args, { deps, runEffects }) => {
    const flow = () => openPosition(deps, args).map(investmentAdapters.outcomeToDb);
    return fromResult(await runEffects(flow));
  },
});

const listInvestmentEventsTool = defineTool({
  name: T.list_investment_events,
  config: {
    annotations: READ_ONLY,
    title: 'List investment events',
    description: withUntrustedRecords(
      'The events that make up the positions (openings, buys, sells and splits), oldest first, optionally for one ' +
        `account and/or asset. Each carries its id, for ${T.update_investment_event} / ${T.delete_investment_event}. ` +
        'A buy or sell shows its fees and cash account; a split its ratio.',
    ),
    inputSchema: ListInvestmentEventsSchema.shape,
  },
  handle: async (args, { deps }) => fromResult(await listInvestmentEvents(deps, args)),
});

const updateInvestmentEventTool = defineTool({
  name: T.update_investment_event,
  config: {
    annotations: MUTATING,
    title: 'Update investment event',
    description: withUntrustedRecords(
      'Change an event by id, of any type (its type never changes). Only provided fields change, and only the ' +
        'ones its type stores: an opening takes quantity, avgCost, date, note; a buy or sell quantity, price, fees, ' +
        'cashAccount, date, note; a split ratioFrom, ratioTo, date, note. A field the type does not store is ' +
        'refused. The position is recomputed from its events: an edit that leaves a later sell short is refused, ' +
        'with the date and the shortfall, and so is one that leaves an opening dated after today. ' +
        `${TODAY_NOTE}.`,
    ),
    inputSchema: UpdateInvestmentEventSchema.shape,
  },
  handle: async (args, { deps, runEffects }) => {
    const flow = () => updateInvestmentEvent(deps, args).map(investmentAdapters.outcomeToDb);
    return fromResult(await runEffects(flow));
  },
});

const deleteInvestmentEventTool = defineTool({
  name: T.delete_investment_event,
  config: {
    annotations: MUTATING,
    title: 'Delete investment event',
    description: withUntrustedRecords(
      withPreviewSteps(
        `Delete an event by id, of any type; the position is recomputed (an opening's disappears from ` +
          `${T.get_portfolio}), and a deletion that leaves a later sell short is refused, with the date and the ` +
          'shortfall. The cash that stayed in the account (its initialBalance) stays as it is, except that deleting the ' +
          "account's LAST investment event gives back, in the same write, the cash it held before its holdings " +
          '(`restoredCash` in the response); deleting an event while others remain restores nothing. A deleted buy or ' +
          'sell takes its cash leg with it. Adjust the cash afterwards with ' +
          `${T.update_account} if needed. An id that isn't yours or is already gone deletes nothing ({ deleted: false }).`,
      ),
    ),
    inputSchema: DeleteInvestmentEventSchema.shape,
  },
  handle: async (args, { deps, runEffects }) => {
    const flow = () => deleteInvestmentEvent(deps, args).map(investmentAdapters.outcomeToDb);
    return fromResult(await runEffects(flow));
  },
});

const TRADE_NOTE =
  'The trade settles on `cashAccount` (default: the investment account itself, which then holds broker cash); ' +
  `${CASH_CURRENCY_NOTE}. The cash leg lives on the event, not in transactions: spending ` +
  `summaries, budgets and correlations never see it, while ${T.get_account_balances} does. The position is the fold ` +
  'of its events in date order (same day: opening, split, buy, sell), at average cost. Idempotent on account, ' +
  'asset, type, date, quantity, price and `discriminator` (fees and the cash account are not part of it): a ' +
  'replay returns the stored event with created: false.';

const buyAssetTool = defineTool({
  name: T.buy_asset,
  config: {
    annotations: MUTATING,
    title: 'Buy asset',
    description: withUntrustedRecords(
      'Record a purchase in an investment account: quantity at price, plus fees, on a date. It raises the ' +
        'position and its average cost ((held × avg + quantity × price + fees) / new quantity) and takes ' +
        `quantity × price + fees out of the cash account. Bonus shares are a buy at price 0. ${TRADE_NOTE} ` +
        'Returns the event, the position after and `created`.',
    ),
    inputSchema: TradeSchema.shape,
  },
  handle: async (args, { deps, runEffects }) => {
    const flow = () => buyAsset(deps, args).map(investmentAdapters.outcomeToDb);
    return fromResult(await runEffects(flow));
  },
});

const sellAssetTool = defineTool({
  name: T.sell_asset,
  config: {
    annotations: MUTATING,
    title: 'Sell asset',
    description: withUntrustedRecords(
      'Record a sale in an investment account: quantity at price, minus fees, on a date. The average cost does ' +
        'not change; `realizedPnl` is quantity × price − fees − quantity × average cost, in the asset currency, ' +
        'and quantity × price − fees comes into the cash account. A sale of more than the position held at that ' +
        `date is refused with the date and the shortfall. ${TRADE_NOTE} Returns the event, the position after, ` +
        '`realizedPnl` and `created`.',
    ),
    inputSchema: TradeSchema.shape,
  },
  handle: async (args, { deps, runEffects }) => {
    const flow = () => sellAsset(deps, args).map(investmentAdapters.outcomeToDb);
    return fromResult(await runEffects(flow));
  },
});

const recordSplitTool = defineTool({
  name: T.record_split,
  config: {
    annotations: MUTATING,
    title: 'Record split',
    description: withUntrustedRecords(
      'Record a stock split or reverse split as a ratio from:to (1:2 doubles the units, 10:1 is a reverse split). ' +
        'Units are multiplied by to/from and the average cost divided by it, so the position value is unchanged; ' +
        'no cash moves. On a date shared with other events, the split applies after an opening and before trades. ' +
        'Idempotent on account, asset, date and the gcd-reduced ratio: 2:4 after 1:2 on the same day, account and ' +
        'asset is a replay (`created: false`, the stored event). A position held through a split must record that ' +
        "split in its own account: the asset's splits normalize the quote for every position. " +
        'Returns the event, the position after and `created`.',
    ),
    inputSchema: RecordSplitSchema.shape,
  },
  handle: async (args, { deps, runEffects }) => {
    const flow = () => recordSplit(deps, args).map(investmentAdapters.outcomeToDb);
    return fromResult(await runEffects(flow));
  },
});

const recordDividendTool = defineTool({
  name: T.record_dividend,
  config: {
    annotations: MUTATING,
    title: 'Record dividend',
    description: withUntrustedRecords(
      'Record a dividend or distribution (e.g. a monthly FII yield) as real income: an income transaction on ' +
        `\`cashAccount\`, linked to the asset (\`assetId\`), in category "${DIVIDEND_CATEGORY}" and described ` +
        `"${DIVIDEND_DESCRIPTION_DEFAULT}" unless \`description\` is given. ` +
        "It counts in cash flow and spending summaries. The default description holds the asset's symbol and " +
        'exchange: to repeat a dividend recorded before either changed, pass its original `description`. The ' +
        'asset must exist and its currency must equal the account currency. Idempotent like any transaction ' +
        '(account, asset, date, description, amount, `discriminator`): two assets paying the same amount the ' +
        'same day stay apart, a replay returns the stored transaction with created: false.',
    ),
    inputSchema: RecordDividendSchema.shape,
  },
  handle: async (args, { deps, runEffects }) => {
    const flow = () => recordDividend(deps, args, TransactionSource.enum.mcp).map(transactionAdapters.outcomeToDb);
    return fromResult((await runEffects(flow)).map(transactionAdapters.createResultToWireOut));
  },
});

const getPortfolioTool = defineTool({
  name: T.get_portfolio,
  config: {
    annotations: READ_ONLY,
    title: 'Get portfolio',
    description:
      'The positions, valued at read time: quantity, average cost, latest price, market value, cost basis and ' +
      'unrealized P&L, in the asset currency and in the base currency, each with `asOf`, `stale`, `noPrice` and ' +
      '`noRate`. `stale` is `priceStale` or `rateStale` (the price or the rate to the base currency is old), with ' +
      '`priceAsOf` and `rateAsOf` beside them; fiat rates and market prices age by weekday hours. A position with no price or no exchange rate is listed with null values — never 0 — and named in ' +
      '`totals.excluded`. Also totals in the base currency and the allocation by asset class and by currency. ' +
      'Optionally one account by name or id.',
    inputSchema: GetPortfolioSchema.shape,
  },
  handle: async (args, { deps }) => fromResult(await getPortfolio(deps, args)),
});

export const investmentTools = [
  registerAssetTool,
  listAssetsTool,
  setAssetPricesTool,
  updateAssetTool,
  deleteAssetTool,
  deleteAssetPriceTool,
  openPositionTool,
  buyAssetTool,
  sellAssetTool,
  recordSplitTool,
  recordDividendTool,
  listInvestmentEventsTool,
  updateInvestmentEventTool,
  deleteInvestmentEventTool,
  getPortfolioTool,
];
