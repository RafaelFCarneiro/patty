import { ok, safeTry, type ResultAsync } from 'neverthrow';
import type { FlowOutcome } from '@rfc0/effect-runner';
import type { AppError } from '../../common/errors.js';
import * as dividends from '../../logic/investment/dividends.js';
import * as trades from '../../logic/investment/trades.js';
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
    const asset = yield* resolveAssetRef(deps, input.asset);
    yield* trades.guardCash(cash, asset);
    return ok(yield* addAccountIncome(deps, dividends.movement(input, cash, asset), source, { asset, account: cash }));
  });
