import { z } from 'zod';
import { ACCOUNT_ENTITY_TAG } from '../../../models/account.js';
import { BILL_ENTITY_TAG } from '../../../models/bill.js';
import { BUDGET_ENTITY_TAG } from '../../../models/budget.js';
import { CATEGORY_ENTITY_TAG } from '../../../models/category.js';
import { CREDIT_CARD_ENTITY_TAG } from '../../../models/credit-card.js';
import { CURRENCY_RATE_ENTITY_TAG } from '../../../models/currency-rate.js';
import { DASHBOARD_ENTITY_TAG } from '../../../models/dashboard.js';
import type { DomainEntityTag } from '../../../models/history.js';
import { ASSET_ENTITY_TAG, ASSET_PRICE_ENTITY_TAG } from '../../../models/investment/asset.js';
import { INVESTMENT_EVENT_ENTITY_TAG } from '../../../models/investment/core.js';
import { USER_SETTINGS_ENTITY_TAG } from '../../../models/locale.js';
import { MERCHANT_CATEGORY_ENTITY_TAG, MERCHANT_ENTITY_TAG } from '../../../models/merchant.js';
import { RECURRING_ENTITY_TAG } from '../../../models/recurring.js';
import { TAG_ENTITY_TAG } from '../../../models/tag.js';
import { TRANSACTION_ENTITY_TAG } from '../../../models/transaction.js';
import { TRANSACTION_TAG_ENTITY_TAG } from '../../../models/transaction-tag.js';
import * as records from './records.js';

export type RecordedEntity = {
  record: records.RecordDescription;
  /** The id of the record an insert or update writes, from the row-shaped model the applier is given. */
  idOf: (model: unknown, userId: string) => string;
};

const WithId = z.object({ id: z.string() });
const LinkModel = z.object({ transactionId: z.string() });
const MerchantModel = z.object({ key: z.string() });
const LearnedModel = z.object({ merchantKey: z.string(), categoryId: z.string() });

const byId = (model: unknown): string => WithId.parse(model).id;

const entity = (record: records.RecordDescription, idOf: RecordedEntity['idOf'] = byId): RecordedEntity => ({
  record,
  idOf,
});

const learnedId = (model: unknown): string => {
  const { merchantKey, categoryId } = LearnedModel.parse(model);
  return JSON.stringify([merchantKey, categoryId]);
};

export const RECORDED_ENTITIES: Record<DomainEntityTag, RecordedEntity> = {
  [TRANSACTION_ENTITY_TAG]: entity(records.transactionRecord),
  [TRANSACTION_TAG_ENTITY_TAG]: entity(records.transactionRecord, (model) => LinkModel.parse(model).transactionId),
  [ACCOUNT_ENTITY_TAG]: entity(records.accountRecord),
  [CREDIT_CARD_ENTITY_TAG]: entity(records.cardRecord),
  [BILL_ENTITY_TAG]: entity(records.billRecord),
  [BUDGET_ENTITY_TAG]: entity(records.budgetRecord),
  [TAG_ENTITY_TAG]: entity(records.tagRecord),
  [CATEGORY_ENTITY_TAG]: entity(records.categoryRecord),
  [RECURRING_ENTITY_TAG]: entity(records.recurringRecord),
  [INVESTMENT_EVENT_ENTITY_TAG]: entity(records.eventRecord),
  [ASSET_ENTITY_TAG]: entity(records.assetRecord),
  [ASSET_PRICE_ENTITY_TAG]: entity(records.priceRecord),
  [CURRENCY_RATE_ENTITY_TAG]: entity(records.rateRecord),
  [DASHBOARD_ENTITY_TAG]: entity(records.dashboardRecord),
  [USER_SETTINGS_ENTITY_TAG]: entity(records.settingsRecord, (_model, userId) => userId),
  [MERCHANT_ENTITY_TAG]: entity(records.merchantRecord, (model) => MerchantModel.parse(model).key),
  [MERCHANT_CATEGORY_ENTITY_TAG]: entity(records.merchantRuleRecord, learnedId),
};
