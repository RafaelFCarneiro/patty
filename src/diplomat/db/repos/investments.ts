import { and, eq, inArray, lte } from 'drizzle-orm';
import * as investmentAdapters from '../../../adapters/investment-events.js';
import { TRADE_TYPES, type InvestmentEventEntity } from '../../../models/investment/core.js';
import type { Db } from '../driver.js';
import { investmentEvents } from '../schema.js';
import {
  ownedTableApplier,
  referenceViolationAsConflict,
  uniqueViolationAsConflict,
  type EntityApplier,
} from '../effects.js';
import { ownedWhere, type RepoScope } from '../queries/scope.js';

export type InvestmentEventFilter = { accountId?: string; assetId?: string };

export type InvestmentsRepo = {
  list: (filter?: InvestmentEventFilter) => Promise<InvestmentEventEntity[]>;
  findById: (id: string) => Promise<InvestmentEventEntity | null>;
  findByIdempotencyKey: (key: string) => Promise<InvestmentEventEntity | null>;
  countByAsset: (assetId: string) => Promise<number>;
  tradesSettlingOn: (cashAccountId: string, asOf: string) => Promise<InvestmentEventEntity[]>;
};

const list = async ({ db, userId }: RepoScope, filter: InvestmentEventFilter = {}) => {
  const narrowing = [
    filter.accountId === undefined ? undefined : eq(investmentEvents.accountId, filter.accountId),
    filter.assetId === undefined ? undefined : eq(investmentEvents.assetId, filter.assetId),
  ];
  const rows = await db
    .select()
    .from(investmentEvents)
    .where(ownedWhere(investmentEvents.userId, userId, and(...narrowing)))
    .orderBy(investmentEvents.date, investmentEvents.id);
  return rows.map(investmentAdapters.dbToEntity);
};

const findById = async ({ db, userId }: RepoScope, id: string): Promise<InvestmentEventEntity | null> => {
  const [row] = await db
    .select()
    .from(investmentEvents)
    .where(ownedWhere(investmentEvents.userId, userId, eq(investmentEvents.id, id)))
    .limit(1);
  return row ? investmentAdapters.dbToEntity(row) : null;
};

const findByIdempotencyKey = async (
  { db, userId }: RepoScope,
  key: string,
): ReturnType<InvestmentsRepo['findByIdempotencyKey']> => {
  const [row] = await db
    .select()
    .from(investmentEvents)
    .where(ownedWhere(investmentEvents.userId, userId, eq(investmentEvents.idempotencyKey, key)))
    .limit(1);
  return row ? investmentAdapters.dbToEntity(row) : null;
};

const countByAsset = async ({ db, userId }: RepoScope, assetId: string): Promise<number> =>
  db.$count(investmentEvents, ownedWhere(investmentEvents.userId, userId, eq(investmentEvents.assetId, assetId)));

const tradesSettlingOn = async (
  { db, userId }: RepoScope,
  cashAccountId: string,
  asOf: string,
): ReturnType<InvestmentsRepo['tradesSettlingOn']> => {
  const rows = await db
    .select()
    .from(investmentEvents)
    .where(
      ownedWhere(
        investmentEvents.userId,
        userId,
        and(
          eq(investmentEvents.cashAccountId, cashAccountId),
          inArray(investmentEvents.type, [...TRADE_TYPES]),
          lte(investmentEvents.date, asOf),
        ),
      ),
    );
  return rows.map(investmentAdapters.dbToEntity);
};

export const investmentsRepo = (db: Db, userId: string): InvestmentsRepo => {
  const scope: RepoScope = { db, userId };
  return {
    list: (filter) => list(scope, filter),
    findById: (id) => findById(scope, id),
    findByIdempotencyKey: (key) => findByIdempotencyKey(scope, key),
    countByAsset: (assetId) => countByAsset(scope, assetId),
    tradesSettlingOn: (cashAccountId, asOf) => tradesSettlingOn(scope, cashAccountId, asOf),
  };
};

export const investmentEventApplier = (userId: string): EntityApplier =>
  uniqueViolationAsConflict(
    referenceViolationAsConflict(ownedTableApplier(investmentEvents, userId, { readBack: async (_tx, id) => id })),
  );
