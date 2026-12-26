import { z } from 'zod';
import { withPersistenceMeta } from '@rfc0/effect-runner';
import type { Account, AccountEntity, MovementParts } from '../account.js';
import {
  ASSET_REF_DESCRIPTION,
  AssetClass,
  AssetPricing,
  type Asset,
  type AssetPrice,
  type PriceStalenessThresholds,
} from './asset.js';
import { type CurrencyRate, type StalenessThresholds } from '../currency-rate.js';
import { IsoDate } from '../date.js';
import { UtcTimestamp } from '../timestamp.js';
import type { NotFound, ValidationError } from '../error.js';
import { ConfirmationValue, type Deletion } from '../deletion.js';
import { Id } from '../id.js';
import { CurrencyCode, Money, type DecimalsFor } from '../money.js';
import { DISCRIMINATOR_DESCRIPTION } from '../transaction.js';
import { PRODUCT_NAME } from '../package.js';

const HOST_COMPUTER = `on the computer running ${PRODUCT_NAME}`;
export const TODAY_NOTE = `"Today" is the date ${HOST_COMPUTER} (its time zone)`;

export const INVESTMENT_EVENT_ENTITY_TAG = 'investment_event';

const COST_BASIS_DESCRIPTION = 'quantity × avgCost, in the asset currency';
const ASSET_LABEL_DESCRIPTION = 'EXCHANGE:SYMBOL';
const NOTE_DESCRIPTION = 'Free-text note';
const TRADE_ACCOUNT_DESCRIPTION = 'Name or id of the investment account that holds the position';
const SPLIT_RATIO = 'Split ratio from:to';

export const INVESTMENTS_CATEGORY = 'Investments';
export const DIVIDEND_CATEGORY = INVESTMENTS_CATEGORY;

/** Decimals of the unit price in an event's key and of a reported shortfall: finer than any currency. */
export const TRADE_PRECISION_DECIMALS = 8;

export const NO_TRADE_FIELDS = { fees: null, cashAccountId: null } as const;
export const NO_SPLIT_FIELDS = { ratioFrom: null, ratioTo: null } as const;

export const CASH_CURRENCY_NOTE = 'its currency must equal the asset currency';
export const SPLIT_QUOTE_NOTE =
  'A quote dated (UTC) before a split of the asset is multiplied by ratioFrom/ratioTo for each such split that ' +
  "counts today (each split of the asset counted once, however many of the user's accounts recorded it), so price " +
  "and marketValue are in post-split units; priceAsOf stays the quote's own date.";
export const DIVIDEND_MOVE_NOTE =
  "A dividend (it carries assetId) can only move to a non-credit account in the asset's currency.";
export const DIVIDEND_DESCRIPTION_PREFIX = 'Dividend';
export const DIVIDEND_DESCRIPTION_DEFAULT = `${DIVIDEND_DESCRIPTION_PREFIX} ${ASSET_LABEL_DESCRIPTION}`;

export const InvestmentEventType = z.enum(['opening', 'buy', 'sell', 'split']);
export type InvestmentEventType = z.infer<typeof InvestmentEventType>;

export const InvestmentEventSchema = z.object({
  id: Id.describe('Unique investment event identifier'),
  accountId: Id.describe('The investment account that holds the position'),
  assetId: Id.describe('The asset held'),
  type: InvestmentEventType.describe('opening | buy | sell | split'),
  date: IsoDate.describe('YYYY-MM-DD the event takes effect'),
  quantity: z.number().positive().describe('Units; fractional shares allowed'),
  unitCost: z
    .number()
    .nonnegative()
    .describe('Cost of one unit in the asset currency: the average cost of an opening, the price of a buy or sell'),
  fees: z.number().nonnegative().nullable().describe('Trade fees in the asset currency; null off a buy or sell'),
  cashAccountId: Id.nullable().describe('The account the trade’s cash leg is on; null off a buy or sell'),
  ratioFrom: z.number().int().positive().nullable().describe(`${SPLIT_RATIO} — the units before; null off a split`),
  ratioTo: z.number().int().positive().nullable().describe(`${SPLIT_RATIO} — the units after; null off a split`),
  note: z.string().nullable().describe(`${NOTE_DESCRIPTION}, or null`),
});
export type InvestmentEvent = z.infer<typeof InvestmentEventSchema>;

export const InvestmentEventEntitySchema = withPersistenceMeta(InvestmentEventSchema);
export type InvestmentEventEntity = z.infer<typeof InvestmentEventEntitySchema>;

const QUANTITY_DESCRIPTION = 'Units held; fractional shares allowed';
const AVG_COST_DESCRIPTION = 'Average cost of one unit in the asset currency';
const REFERENCE_DATE_DESCRIPTION = 'YYYY-MM-DD; defaults to today';

export const OpenPositionSchema = z.object({
  account: z.string().min(1).describe(TRADE_ACCOUNT_DESCRIPTION),
  asset: z.string().min(1).describe(ASSET_REF_DESCRIPTION),
  quantity: z.number().positive().describe(QUANTITY_DESCRIPTION),
  avgCost: z
    .number()
    .nonnegative()
    .optional()
    .describe(
      `${AVG_COST_DESCRIPTION}; omit to start P&L from the latest price, split-adjusted to the opening date (a warning says so)`,
    ),
  date: IsoDate.optional().describe(REFERENCE_DATE_DESCRIPTION),
  remainingCash: z
    .number()
    .nonnegative()
    .optional()
    .describe(
      'The account cash balance after the conversion; the starting balance is set in the same write so the balance ' +
        'equals it whatever activity the account already has. Default 0',
    ),
  note: z.string().min(1).optional().describe(NOTE_DESCRIPTION),
});
export type OpenPositionInput = z.infer<typeof OpenPositionSchema>;

export const ListInvestmentEventsSchema = z.object({
  account: z.string().min(1).optional().describe('Only events of this investment account (name or id)'),
  asset: z.string().min(1).optional().describe('Only events of this asset (symbol or "EXCHANGE:SYMBOL")'),
});
export type ListInvestmentEventsInput = z.infer<typeof ListInvestmentEventsSchema>;

const TRADE_ASSET_DESCRIPTION = 'Asset symbol (e.g. "NU"), or "EXCHANGE:SYMBOL" when ambiguous';
const PRICE_DESCRIPTION = 'Price of one unit in the asset currency';
const FEES_DESCRIPTION = 'Fees and taxes of the trade, in the asset currency; default 0';
const CASH_ACCOUNT_DESCRIPTION = `Name or id of the cash account the trade settles on (${CASH_CURRENCY_NOTE}); default: the investment account itself`;
const RATIO_FROM_DESCRIPTION = `${SPLIT_RATIO} — units before the split, a positive integer (a 1:2 split doubles the units)`;
const RATIO_TO_DESCRIPTION = `${SPLIT_RATIO} — units after the split, a positive integer`;

export const TradeSchema = z.object({
  account: z.string().min(1).describe(TRADE_ACCOUNT_DESCRIPTION),
  asset: z.string().min(1).describe(TRADE_ASSET_DESCRIPTION),
  quantity: z.number().positive().describe('Units traded; fractional shares allowed'),
  price: z.number().nonnegative().describe(PRICE_DESCRIPTION),
  fees: z.number().nonnegative().optional().describe(FEES_DESCRIPTION),
  date: IsoDate.describe('YYYY-MM-DD the trade took place'),
  cashAccount: z.string().min(1).optional().describe(CASH_ACCOUNT_DESCRIPTION),
  discriminator: z.string().min(1).optional().describe(DISCRIMINATOR_DESCRIPTION),
  note: z.string().min(1).optional().describe(NOTE_DESCRIPTION),
});
export type TradeInput = z.infer<typeof TradeSchema>;

export const RecordSplitSchema = z.object({
  account: z.string().min(1).describe(TRADE_ACCOUNT_DESCRIPTION),
  asset: z.string().min(1).describe(TRADE_ASSET_DESCRIPTION),
  ratioFrom: z.number().int().positive().describe(RATIO_FROM_DESCRIPTION),
  ratioTo: z.number().int().positive().describe(RATIO_TO_DESCRIPTION),
  date: IsoDate.describe('YYYY-MM-DD the split takes effect'),
  note: z.string().min(1).optional().describe(NOTE_DESCRIPTION),
});
export type RecordSplitInput = z.infer<typeof RecordSplitSchema>;

export const RecordDividendSchema = z.object({
  cashAccount: z
    .string()
    .min(1)
    .describe(`Name or id of the account the dividend was paid into (${CASH_CURRENCY_NOTE})`),
  asset: z.string().min(1).describe(TRADE_ASSET_DESCRIPTION),
  amount: Money.describe('Amount received, in full units of the asset currency'),
  date: IsoDate.describe('YYYY-MM-DD the dividend was paid'),
  description: z.string().min(1).optional().describe(`Defaults to "${DIVIDEND_DESCRIPTION_DEFAULT}"`),
  discriminator: z.string().min(1).optional().describe(DISCRIMINATOR_DESCRIPTION),
});
export type RecordDividendInput = z.infer<typeof RecordDividendSchema>;

export type SplitsByAsset = Readonly<Record<string, readonly InvestmentEvent[]>>;

export type DividendLink = { asset: Pick<Asset, 'id'>; account: Account };

export const UpdateInvestmentEventSchema = z.object({
  id: Id.describe('Event id, from the investment event list'),
  quantity: z.number().positive().optional().describe(`${QUANTITY_DESCRIPTION} (opening, buy, sell)`),
  avgCost: z.number().nonnegative().optional().describe(`${AVG_COST_DESCRIPTION} (opening only)`),
  price: z.number().nonnegative().optional().describe(`${PRICE_DESCRIPTION} (buy, sell)`),
  fees: z.number().nonnegative().optional().describe(`${FEES_DESCRIPTION} (buy, sell)`),
  cashAccount: z.string().min(1).optional().describe(`${CASH_ACCOUNT_DESCRIPTION} (buy, sell)`),
  ratioFrom: z.number().int().positive().optional().describe(`${RATIO_FROM_DESCRIPTION} (split)`),
  ratioTo: z.number().int().positive().optional().describe(`${RATIO_TO_DESCRIPTION} (split)`),
  date: IsoDate.optional().describe('YYYY-MM-DD'),
  note: z.string().min(1).nullable().optional().describe(`${NOTE_DESCRIPTION}; null clears it`),
});
export type UpdateInvestmentEventInput = z.infer<typeof UpdateInvestmentEventSchema>;

export const DeleteInvestmentEventResultSchema = z.object({
  deleted: z.boolean(),
  restoredCash: z
    .object({
      account: z.string().describe('Account name'),
      initialBalance: z.number().describe('The initialBalance the account was given back'),
    })
    .optional()
    .describe(
      'Present when deleting the account’s last investment event gave back the cash it held before its holdings',
    ),
});
export type DeleteInvestmentEventResult = z.infer<typeof DeleteInvestmentEventResultSchema>;

export const DeleteInvestmentEventSchema = z.object({
  id: Id.describe('Event id, from the investment event list'),
  confirmation: ConfirmationValue.optional(),
});
export type DeleteInvestmentEventInput = z.infer<typeof DeleteInvestmentEventSchema>;

export const InvestmentEventViewSchema = z.object({
  id: Id,
  account: z.string().describe('Account name'),
  asset: z.string().describe(ASSET_LABEL_DESCRIPTION),
  type: InvestmentEventType,
  date: IsoDate,
  quantity: z.number().nullable().describe('Units; null on a split'),
  avgCost: z
    .number()
    .nullable()
    .describe(
      'Unit cost in the asset currency: the average cost of an opening, the price of a buy or sell; null on a split',
    ),
  fees: z.number().nullable().describe('Fees of a buy or sell; null otherwise'),
  cashAccount: z.string().nullable().describe('Name of the account a buy or sell settles on; null otherwise'),
  ratioFrom: z.number().int().nullable().describe('Units before a split; null otherwise'),
  ratioTo: z.number().int().nullable().describe('Units after a split; null otherwise'),
  note: z.string().nullable(),
});
export type InvestmentEventView = z.infer<typeof InvestmentEventViewSchema>;

export const InvestmentEventDeletionPreviewSchema = z.object({
  event: InvestmentEventViewSchema,
  restoredCash: z
    .object({
      account: z.string().describe('Account name'),
      initialBalance: z.number().describe('The initialBalance the account gets back'),
      replaces: z.number().describe('The initialBalance it has now, which the restore overwrites'),
    })
    .optional()
    .describe('Present when deleting the account’s last investment event gives back the cash it held before'),
});
export type InvestmentEventDeletionPreview = z.infer<typeof InvestmentEventDeletionPreviewSchema>;
export type InvestmentEventDeletion = Deletion<InvestmentEventDeletionPreview, DeleteInvestmentEventResult>;

export const PositionSummarySchema = z.object({
  account: z.string().describe('Account name'),
  asset: z.string().describe(ASSET_LABEL_DESCRIPTION),
  quantity: z.number().describe('Units held after the write; 0 when nothing is left'),
  avgCost: z.number().describe('Average cost of one unit, in the asset currency'),
  costBasis: z.number().describe(COST_BASIS_DESCRIPTION),
});
export type PositionSummary = z.infer<typeof PositionSummarySchema>;

export const TradeResultSchema = z.object({
  event: InvestmentEventViewSchema,
  position: PositionSummarySchema.describe('The position once the event is part of its timeline'),
  created: z
    .boolean()
    .describe('False when the same event was already recorded: the event is then the stored one, nothing changed'),
});
export type TradeResult = z.infer<typeof TradeResultSchema>;

export const SellResultSchema = TradeResultSchema.extend({
  realizedPnl: z.number().describe('quantity × price − fees − quantity × average cost, in the asset currency'),
});
export type SellResult = z.infer<typeof SellResultSchema>;

export const OpenPositionResultSchema = InvestmentEventViewSchema.extend({
  costBasis: z.number().describe(COST_BASIS_DESCRIPTION),
  warnings: z.array(z.string()).describe('Things the caller should know, e.g. P&L starting at the latest price'),
  created: z
    .boolean()
    .describe('False when the same opening was already recorded: the id is then the stored event’s, nothing changed'),
  existingActivity: z
    .object({
      transactions: z.number().int().describe('Transactions already on the account'),
      net: z.number().describe('Their net movement (income − expenses ± transfers), in the account currency'),
    })
    .describe('What the account already held in activity: the cash was set so the balance still equals remainingCash'),
});
export type OpenPositionResult = z.infer<typeof OpenPositionResultSchema>;

export type Position = { accountId: string; assetId: string; quantity: number; avgCost: number };

export const PositionExclusionReason = z.enum(['no_price', 'no_rate']);
export type PositionExclusionReason = z.infer<typeof PositionExclusionReason>;

export const ExcludedPositionSchema = z.object({
  account: z.string().describe('Account name'),
  asset: z.string().describe(ASSET_LABEL_DESCRIPTION),
  reason: PositionExclusionReason.describe(
    'no_price: no price on file | no_rate: no exchange rate to the base currency',
  ),
});
export type ExcludedPosition = z.infer<typeof ExcludedPositionSchema>;

export const BaseValuationSchema = z.object({
  currency: CurrencyCode.describe('The base currency these figures are expressed in'),
  rate: z.number().positive().describe('Exchange rate applied (1 when the asset already is in the base currency)'),
  rateAsOf: UtcTimestamp.describe('When the applied rate was observed/sourced'),
  costBasis: z.number(),
  marketValue: z.number().nullable().describe('Null when the position has no price — never 0'),
  unrealized: z.number().nullable(),
});
export type BaseValuation = z.infer<typeof BaseValuationSchema>;

export const PositionValuationSchema = z.object({
  accountId: Id,
  account: z.string().describe('Account name'),
  assetId: Id,
  asset: z.string().describe(ASSET_LABEL_DESCRIPTION),
  name: z.string(),
  assetClass: AssetClass,
  pricing: AssetPricing,
  currency: CurrencyCode.describe('Asset (quote) currency'),
  quantity: z.number(),
  avgCost: z.number(),
  costBasis: z.number().describe(COST_BASIS_DESCRIPTION),
  price: z.number().nullable().describe(`Latest price of one unit; null when none is on file. ${SPLIT_QUOTE_NOTE}`),
  priceAsOf: UtcTimestamp.nullable(),
  priceStale: z.boolean().describe('True when the price is older than its pricing class allows'),
  marketValue: z
    .number()
    .nullable()
    .describe(`quantity × price in the asset currency; null with no price — never 0. ${SPLIT_QUOTE_NOTE}`),
  unrealized: z.number().nullable().describe('marketValue − costBasis in the asset currency'),
  base: BaseValuationSchema.nullable().describe('The same figures in the base currency; null with no exchange rate'),
  asOf: UtcTimestamp.nullable().describe('The older of the price and the rate used'),
  stale: z.boolean().describe('priceStale or rateStale'),
  noPrice: z.boolean(),
  rateAsOf: UtcTimestamp.nullable().describe('When the rate to the base currency was observed; null without a rate'),
  rateStale: z.boolean().describe('True when the rate to the base currency is older than its class allows'),
  noRate: z.boolean(),
});
export type PositionValuation = z.infer<typeof PositionValuationSchema>;

export const PortfolioTotalsSchema = z.object({
  baseCurrency: CurrencyCode,
  marketValue: z.number().describe('Sum of every valued position in the base currency'),
  costBasis: z.number().describe('Cost of the same positions in the base currency'),
  unrealized: z.number(),
  stale: z.boolean().describe('priceStale or rateStale'),
  priceStale: z.boolean().describe('True when any contributing price is stale'),
  rateStale: z.boolean().describe('True when any contributing rate is stale'),
  asOf: UtcTimestamp.nullable().describe('The oldest contributing price or rate; null when nothing was valued'),
  excluded: z.array(ExcludedPositionSchema).describe('Positions left out of the totals, and why'),
});
export type PortfolioTotals = z.infer<typeof PortfolioTotalsSchema>;

export const AllocationSliceSchema = z.object({
  key: z.string().describe('The asset class or the currency'),
  value: z.number().describe('Market value in the base currency'),
  pct: z.number().describe('Share of the valued total, in percent'),
});
export type AllocationSlice = z.infer<typeof AllocationSliceSchema>;

export const PortfolioViewSchema = z.object({
  baseCurrency: CurrencyCode,
  positions: z.array(PositionValuationSchema),
  totals: PortfolioTotalsSchema,
  allocation: z.object({
    byAssetClass: z.array(AllocationSliceSchema),
    byCurrency: z.array(AllocationSliceSchema),
  }),
});
export type PortfolioView = z.infer<typeof PortfolioViewSchema>;

export const GetPortfolioSchema = z.object({
  account: z.string().min(1).optional().describe('Only this investment account (name or id); omit for every account'),
});
export type GetPortfolioInput = z.infer<typeof GetPortfolioSchema>;

export const AccountHoldingsSchema = z.object({
  cashBalance: z.number().describe('The cash balance in the account currency — the same figure as `balance`'),
  holdingsValue: z.number().describe('Market value of the positions in the base currency'),
  baseCurrency: CurrencyCode,
  total: z.number().nullable().describe('Cash converted to the base currency + holdingsValue; null without a rate'),
  stale: z.boolean().describe('priceStale or rateStale'),
  priceStale: z.boolean().describe('True when any contributing price is stale'),
  rateStale: z.boolean().describe('True when any contributing rate (cash included) is stale'),
  asOf: UtcTimestamp.nullable(),
  excluded: z.array(ExcludedPositionSchema).describe('Positions left out of holdingsValue, and why'),
});
export type AccountHoldings = z.infer<typeof AccountHoldingsSchema>;

export const NetWorthHoldingsSchema = z.object({
  value: z.number().describe('Market value of the valued positions in the base currency'),
  stale: z.boolean().describe('priceStale or rateStale'),
  priceStale: z.boolean().describe('True when any contributing price is stale'),
  rateStale: z.boolean().describe('True when any contributing rate is stale'),
  asOf: UtcTimestamp.nullable(),
  excluded: z.array(ExcludedPositionSchema),
});
export type NetWorthHoldings = z.infer<typeof NetWorthHoldingsSchema>;

export type InvestmentError = NotFound<'investment_event'> | ValidationError;

const NOT_AN_INVESTMENT_ACCOUNT = (account: string, type: string): string =>
  `account "${account}" is a ${type} account — positions live in investment accounts`;

/** Plain decimal text, never exponent form, so a tiny quantity reads as typed. */
const plainDecimal = (value: number): string =>
  value.toLocaleString('en-US', { useGrouping: false, maximumSignificantDigits: 15, maximumFractionDigits: 100 });

export const investmentErrors = {
  notInvestmentAccount: (account: string, type: string): InvestmentError => ({
    code: 'validation',
    issues: [NOT_AN_INVESTMENT_ACCOUNT(account, type)],
  }),
  openingExists: (account: string, asset: string): InvestmentError => ({
    code: 'validation',
    issues: [`${account} already has an opening for ${asset} — update or delete that event instead`],
  }),
  noPriceNoCost: (asset: string): InvestmentError => ({
    code: 'validation',
    issues: [`no price is on file for ${asset} and no avgCost was given — set a price or give avgCost`],
  }),
  noopSplit: (asset: string): InvestmentError => ({
    code: 'validation',
    issues: [`a split of ${asset} with the same units before and after changes nothing`],
  }),
  futureOpening: (date: string): InvestmentError => ({
    code: 'validation',
    issues: [`an opening cannot be dated after today ${HOST_COMPUTER}: ${date} is in the future`],
  }),
  unknownEvent: (id: string): InvestmentError => ({ code: 'unknown_investment_event', query: id, candidates: [] }),
  precedesOpening: (asset: string, earlier: Precedence): InvestmentError => ({
    code: 'validation',
    issues: [
      `a ${earlier.type} of ${asset} on ${earlier.date} precedes the opening on ${earlier.openingDate} — ` +
        'an opening must be the first event of its position',
    ],
  }),
  negativePosition: (asset: string, shortfall: Shortfall): InvestmentError => ({
    code: 'validation',
    issues: [
      `${asset} would be short by ${plainDecimal(shortfall.quantity)} unit(s) on ${shortfall.date} — more is sold than held`,
    ],
  }),
  cashCurrencyMismatch: (
    cash: { name: string; currency: string },
    asset: { label: string; currency: string },
  ): InvestmentError => ({
    code: 'validation',
    issues: [
      `cash account "${cash.name}" is in ${cash.currency} but ${asset.label} is quoted in ${asset.currency} — ` +
        'cash and asset must share a currency',
    ],
  }),
  cashAccountNotOwned: (account: string, type: string): InvestmentError => ({
    code: 'validation',
    issues: [
      `account "${account}" is a ${type} account — cash settles on a checking, savings, wallet or investment account`,
    ],
  }),
  fieldNotStored: (type: InvestmentEventType, fields: readonly string[]): InvestmentError => ({
    code: 'validation',
    issues: [`${fields.join(', ')} cannot be set on a ${type} event`],
  }),
};

export const investmentWarnings = {
  costFromPrice: (asset: string, { price, asOf, splitAdjusted }: CostQuote): string =>
    `no avgCost given: P&L for ${asset} starts at the latest price${splitAdjusted ? ', split-adjusted' : ''} ` +
    `(${price} as of ${asOf})`,
  existingActivity: (transactions: number, net: number): string =>
    `the account already has ${transactions} transaction(s), net ${net}: ` +
    'its cash was set so the balance equals remainingCash. ' +
    'Entries that recorded market moves are not money; delete them so they do not stay in cash-flow reports',
};

export type PositionState = Pick<Position, 'quantity' | 'avgCost'>;

export type Shortfall = { date: string; quantity: number };

export type Precedence = { type: InvestmentEventType; date: string; openingDate: string };

export type Walk = {
  state: PositionState;
  realized: Record<string, number>;
  shortfall: Shortfall | null;
  /** Bounds the float error in `state.quantity`; 0 once the position is emptied. */
  errorBound: number;
};

/** How an event updates the bound; `raw` is the state after the event, before residue is cleared. */
export type BoundStep = (bound: number, before: PositionState, event: InvestmentEvent, raw: PositionState) => number;

export type Timeline = Omit<Walk, 'errorBound'> & { precedesOpening: Precedence | null };

export type SplitRatioFields = Partial<Pick<InvestmentEvent, 'ratioFrom' | 'ratioTo'>>;

export type InvestmentEventIdentity = Pick<
  InvestmentEvent,
  'accountId' | 'assetId' | 'type' | 'date' | 'quantity' | 'unitCost'
> &
  SplitRatioFields;

export type SplitRatio = readonly [from: number, to: number];

export type OpeningFacts = {
  id: string;
  today: string;
  input: OpenPositionInput;
  account: Pick<AccountEntity, 'id' | 'name' | 'type' | 'initialBalance' | 'cashBeforeHoldings'>;
  asset: Asset;
  price: AssetPrice | undefined;
  assetEvents: readonly InvestmentEvent[];
  decimals: number;
  accountDecimals: number;
  activity: AccountActivity;
};

export type CostQuote = Pick<AssetPrice, 'price' | 'asOf'> & { splitAdjusted: boolean };

export type AccountActivity = { transactions: number; movements: MovementParts };

export type OpeningPlan = {
  event: InvestmentEvent;
  idempotencyKey: string;
  initialBalance: number;
  cashBeforeHoldings: number | null;
  warnings: string[];
  recordedBefore: InvestmentEvent | null;
  existingActivity: OpenPositionResult['existingActivity'];
};

export type CostResolution = { unitCost: number; warnings: string[] };

export type ValuationContext = {
  rates: readonly CurrencyRate[];
  baseCurrency: CurrencyCode;
  decimalsOf: DecimalsFor;
  now: Date;
  rateThresholds: StalenessThresholds;
  priceThresholds: PriceStalenessThresholds;
};

export type ValuationBasis = { baseCurrency: CurrencyCode; baseDecimals: number; context: ValuationContext };

export type PositionFacts = {
  position: Position;
  account: Pick<Account, 'id' | 'name'>;
  asset: Asset;
  price: AssetPrice | undefined;
};

export type AssetFigures = Pick<PositionValuation, 'costBasis' | 'marketValue' | 'unrealized'>;

export type BaseFigures = { base: BaseValuation; rateStale: boolean };

export type PriceReading = Pick<PositionValuation, 'price' | 'priceAsOf' | 'noPrice' | 'priceStale'>;

export type RateReading = Pick<PositionValuation, 'base' | 'noRate' | 'rateAsOf' | 'rateStale'>;

export type ValuedPosition = PositionValuation & { base: BaseValuation & { marketValue: number } };

export type BaseCurrencyFacts = { currency: CurrencyCode; decimals: number };

export type CashConversion = { value: number; stale: boolean; asOf: string };

export type HoldingsHost = { id: string; balance: number; converted?: CashConversion };

export type EventRow = { event: InvestmentEvent; account: Account | undefined; asset: Asset | undefined };

export type OpeningRule = readonly [
  isViolated: (facts: OpeningFacts) => boolean,
  refusal: (facts: OpeningFacts) => InvestmentError,
];

export type AccountConversion = { initialBalance: number; cashBeforeHoldings: number | null };

export type AccountAfterDeletion = AccountConversion & { restored: boolean };

const TradeTypeSchema = InvestmentEventType.extract([InvestmentEventType.enum.buy, InvestmentEventType.enum.sell]);
export type TradeType = z.infer<typeof TradeTypeSchema>;
export const TRADE_TYPES = TradeTypeSchema.options;

export type EventDraftFacts = {
  id: string;
  account: Pick<Account, 'id'>;
  asset: Pick<Asset, 'id'>;
};

export type TradeDraftFacts = EventDraftFacts & { cash: Pick<Account, 'id'> };

export type CashAccountFacts = Pick<Account, 'id' | 'name' | 'type' | 'currency'>;

export type RuleFacts = {
  candidate: InvestmentEvent;
  account: Pick<Account, 'id' | 'name' | 'type'>;
  asset: Asset;
  cash?: CashAccountFacts;
};

export type EventFacts = RuleFacts & {
  idempotencyKey: string;
  recorded: InvestmentEvent | undefined;
  events: readonly InvestmentEvent[];
};

export type EventPlan = { event: InvestmentEvent; idempotencyKey: string; created: boolean; timeline: Timeline };

export type EventRule = readonly [
  isViolated: (facts: RuleFacts) => boolean,
  refusal: (facts: RuleFacts) => InvestmentError,
];

export type ResultSettlement = {
  account: Pick<Account, 'name'>;
  asset: Pick<Asset, 'symbol' | 'exchange'>;
  cash?: Pick<Account, 'name'>;
};

export type ResultParts = { plan: EventPlan; decimals: number; settlement: ResultSettlement };

export type PersistedEvent = { id: string; created: boolean };

export type PositionRef = Pick<TradeInput, 'account' | 'asset'>;

export type PatchField = Exclude<keyof UpdateInvestmentEventInput, 'id'>;

export type Settlement = { account: AccountEntity; asset: Asset };

export type TradeSettlement = Settlement & { cash: AccountEntity };

export type EditFacts = {
  entity: InvestmentEventEntity;
  snapshot: AccountEntity;
  asset: Asset;
  events: readonly InvestmentEvent[];
  cash: AccountEntity | undefined;
  today: string;
};

export type DecidedSettlement = Settlement & { cash?: AccountEntity };

export type Decision = { plan: EventPlan; decimals: number; settlement: DecidedSettlement };

export type EditGather = {
  facts: EditFacts;
  cashSnapshots: AccountEntity[];
  accounts: readonly Account[];
  assets: readonly Asset[];
};

export type DeletionFacts = {
  event: InvestmentEvent;
  account: AccountConversion;
  events: readonly InvestmentEvent[];
  asset: Pick<Asset, 'symbol' | 'exchange'>;
};

export type DeletionPlan = { after: AccountAfterDeletion };
