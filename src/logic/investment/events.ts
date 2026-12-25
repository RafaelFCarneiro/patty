import type { Persistable, PersistOutcome } from '@rfc0/effect-runner';
import * as R from 'remeda';
import { ACCOUNT_ENTITY_TAG, type Account, type AccountEntity } from '../../models/account.js';
import { Id } from '../../models/id.js';
import type { Asset } from '../../models/investment/asset.js';
import {
  InvestmentEventType,
  UpdateInvestmentEventSchema,
  type InvestmentEvent,
  type InvestmentEventEntity,
  type EventRow,
  type InvestmentEventView,
  type PersistedEvent,
  type PatchField,
  type UpdateInvestmentEventInput,
} from '../../models/investment/core.js';
import * as persistence from '../persistence.js';
import * as assetRules from './asset.js';

export const view = (
  event: InvestmentEvent,
  account: Pick<Account, 'name'>,
  asset: Pick<Asset, 'symbol' | 'exchange'>,
  cash?: Pick<Account, 'name'>,
): InvestmentEventView => {
  const split = isSplit(event);
  return {
    id: event.id,
    account: account.name,
    asset: assetRules.label(asset),
    type: event.type,
    date: event.date,
    quantity: split ? null : event.quantity,
    avgCost: split ? null : event.unitCost,
    fees: event.fees,
    cashAccount: cash?.name ?? null,
    ratioFrom: event.ratioFrom,
    ratioTo: event.ratioTo,
    note: event.note,
  };
};

export const isSplit = (event: Pick<InvestmentEvent, 'type'>): boolean => event.type === InvestmentEventType.enum.split;

export const isOpening = (event: Pick<InvestmentEvent, 'type'>): boolean =>
  event.type === InvestmentEventType.enum.opening;

export const isFutureOpening = (event: Pick<InvestmentEvent, 'type' | 'date'>, today: string): boolean =>
  isOpening(event) && event.date > today;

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

export const persisted = (outcome: PersistOutcome): PersistedEvent => ({
  id: Id.parse(outcome.read),
  created: outcome.applied,
});

/** Every investment event write also writes the accounts it settles on, each once: two writes on one account conflict
 *  and the later retries. */
export const accountWrites = (snapshots: ReadonlyArray<AccountEntity | undefined>): Persistable[] =>
  R.pipe(
    snapshots,
    R.filter(R.isNonNullish),
    R.uniqueBy((snapshot) => snapshot.id),
    R.map((snapshot) => persistence.update({ entity: ACCOUNT_ENTITY_TAG, model: snapshot })),
  );

/** A replay writes nothing, but the answer was read in pieces: it holds only while the account still has the version
 *  read, which every write of the original also bumped. */
export const replayChecks = (snapshot: AccountEntity): Persistable[] => [
  persistence.check({ entity: ACCOUNT_ENTITY_TAG, id: snapshot.id, version: snapshot.version }),
];

const isDisplayable = (row: EventRow): row is { event: InvestmentEvent; account: Account; asset: Asset } =>
  row.account !== undefined && row.asset !== undefined;

export const views = (
  events: readonly InvestmentEvent[],
  accounts: readonly Account[],
  assets: readonly Asset[],
): InvestmentEventView[] => {
  const accountById = R.indexBy(accounts, (account) => account.id);
  const assetById = R.indexBy(assets, (asset) => asset.id);
  return R.pipe(
    events,
    R.map((event) => ({ event, account: accountById[event.accountId], asset: assetById[event.assetId] })),
    R.filter(isDisplayable),
    R.map((row) =>
      view(
        row.event,
        row.account,
        row.asset,
        row.event.cashAccountId === null ? undefined : accountById[row.event.cashAccountId],
      ),
    ),
  );
};
