import { ok, safeTry, type ResultAsync } from 'neverthrow';
import type { FlowOutcome } from '@rfc0/effect-runner';
import type { AppError } from '../../common/errors.js';
import { okOr } from '../../common/result.js';
import * as dividends from '../../logic/investment/dividends.js';
import * as persistence from '../../logic/persistence.js';
import * as trades from '../../logic/investment/trades.js';
import { notFound } from '../../models/error.js';
import { ASSET_ENTITY_TAG } from '../../models/investment/asset.js';
import type { RecordDividendInput } from '../../models/investment/core.js';
import type { ClassifiedUpsertResult, TransactionSource } from '../../models/transaction.js';
import { addAccountIncome } from '../account/transaction.js';
import type { Deps } from '../deps.js';
import { resolveAccountRef, resolveAssetRef } from '../resolve.js';

export const recordDividend = (
  deps: Deps,
  input: RecordDividendInput,
  source: TransactionSource,
): ResultAsync<FlowOutcome<ClassifiedUpsertResult>, AppError> =>
  safeTry(async function* () {
    const cash = yield* resolveAccountRef(deps, input.cashAccount);
    const { id } = yield* resolveAssetRef(deps, input.asset);
    const asset = yield* okOr(await deps.assets.findById(id), notFound('asset', input.asset, []));
    yield* trades.guardCash(cash, asset);
    const link = { asset, account: cash };
    const income = yield* addAccountIncome(deps, dividends.movement(input, asset), source, link);
    const assetRead = persistence.check({ entity: ASSET_ENTITY_TAG, id: asset.id, version: asset.version });
    return ok({ ...income, persist: [assetRead, ...income.persist] });
  });
