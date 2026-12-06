import type { FlowOutcome } from '@rfc0/effect-runner';
import * as persistence from '../logic/persistence.js';
import {
  INVESTMENT_EVENT_ENTITY_TAG,
  InvestmentEventEntitySchema,
  type InvestmentEventEntity,
} from '../models/investment/core.js';
import * as accountAdapters from './accounts.js';
import type { InvestmentEventRow } from '../wire/db/investment-events.js';

export const dbToEntity = (row: InvestmentEventRow): InvestmentEventEntity =>
  InvestmentEventEntitySchema.parse({
    id: row.id,
    accountId: row.accountId,
    assetId: row.assetId,
    type: row.type,
    date: row.date,
    quantity: row.quantity,
    unitCost: row.unitCost,
    fees: row.fees,
    cashAccountId: row.cashAccountId,
    ratioFrom: row.ratioFrom,
    ratioTo: row.ratioTo,
    note: row.note,
    version: row.version,
  });

export const modelToDb = (entity: InvestmentEventEntity): InvestmentEventRow => entity;

export const { persistableToDb, outcomeToDb } = persistence.entityDbAdapter(INVESTMENT_EVENT_ENTITY_TAG, modelToDb);

/** An investment event write also writes its accounts: both entities go through their adapters. */
export const eventOutcomeToDb = <T>(outcome: FlowOutcome<T>): FlowOutcome<T> =>
  outcomeToDb(accountAdapters.outcomeToDb(outcome));
