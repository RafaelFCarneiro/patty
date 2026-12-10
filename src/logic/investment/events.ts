import type { PersistOutcome } from '@rfc0/effect-runner';
import * as R from 'remeda';
import type { Account } from '../../models/account.js';
import { Id } from '../../models/id.js';
import type { Asset } from '../../models/investment/asset.js';
import {
  InvestmentEventType,
  UpdateInvestmentEventSchema,
  type InvestmentEvent,
  type InvestmentEventEntity,
  type InvestmentEventView,
  type PersistedEvent,
  type PatchField,
  type UpdateInvestmentEventInput,
} from '../../models/investment/core.js';
import * as assetRules from './asset.js';

export const isSplit = (event: Pick<InvestmentEvent, 'type'>): boolean => event.type === InvestmentEventType.enum.split;

export const view = (
  event: InvestmentEvent,
  account: Pick<Account, 'name'>,
  asset: Pick<Asset, 'symbol' | 'exchange'>,
  cash?: Pick<Account, 'name'>,
): InvestmentEventView => ({
  id: event.id,
  account: account.name,
  asset: assetRules.label(asset),
  type: event.type,
  date: event.date,
  quantity: isSplit(event) ? null : event.quantity,
  avgCost: isSplit(event) ? null : event.unitCost,
  fees: event.fees,
  cashAccount: cash?.name ?? null,
  ratioFrom: event.ratioFrom,
  ratioTo: event.ratioTo,
  note: event.note,
});

export const isOpening = (event: Pick<InvestmentEvent, 'type'>): boolean =>
  event.type === InvestmentEventType.enum.opening;

const TRADE_FIELDS = ['quantity', 'price', 'fees', 'cashAccount', 'date', 'note'] as const;

const STORED_FIELDS = {
  [InvestmentEventType.enum.opening]: ['quantity', 'avgCost', 'date', 'note'],
  [InvestmentEventType.enum.buy]: TRADE_FIELDS,
  [InvestmentEventType.enum.sell]: TRADE_FIELDS,
  [InvestmentEventType.enum.split]: ['ratioFrom', 'ratioTo', 'date', 'note'],
} as const satisfies Record<InvestmentEventType, readonly PatchField[]>;

const PATCH_FIELDS: readonly PatchField[] = UpdateInvestmentEventSchema.omit({ id: true }).keyof().options;

const isGiven = (patch: UpdateInvestmentEventInput) => (field: PatchField) => patch[field] !== undefined;

export const unstoredFields = (type: InvestmentEventType, patch: UpdateInvestmentEventInput): PatchField[] => {
  const stored: readonly PatchField[] = STORED_FIELDS[type];
  return R.pipe(
    PATCH_FIELDS,
    R.filter(isGiven(patch)),
    R.filter((field) => !stored.includes(field)),
  );
};

const keepUnlessGiven = <T>(given: T | undefined, current: T): T => given ?? current;

const clearsNote = (patch: UpdateInvestmentEventInput): boolean => patch.note === null;

/** An opening's average cost and a trade's price are one column, named differently on the wire. */
const unitCostOf = (patch: UpdateInvestmentEventInput): number | undefined => patch.avgCost ?? patch.price;

export const mergePatch = (
  existing: InvestmentEventEntity,
  patch: UpdateInvestmentEventInput,
  cash?: Pick<Account, 'id'>,
): InvestmentEventEntity => ({
  ...existing,
  quantity: keepUnlessGiven(patch.quantity, existing.quantity),
  unitCost: keepUnlessGiven(unitCostOf(patch), existing.unitCost),
  fees: keepUnlessGiven(patch.fees, existing.fees),
  cashAccountId: keepUnlessGiven(cash?.id, existing.cashAccountId),
  ratioFrom: keepUnlessGiven(patch.ratioFrom, existing.ratioFrom),
  ratioTo: keepUnlessGiven(patch.ratioTo, existing.ratioTo),
  date: keepUnlessGiven(patch.date, existing.date),
  note: clearsNote(patch) ? null : keepUnlessGiven(patch.note, existing.note),
});

/** What the persisted insert says about an event: the id it holds and whether this write created it. */
export const persisted = (outcome: PersistOutcome): PersistedEvent => ({
  id: Id.parse(outcome.read),
  created: outcome.applied,
});
