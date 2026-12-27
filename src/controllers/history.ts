import { ok, safeTry, type ResultAsync } from 'neverthrow';
import { INITIAL_VERSION, type FlowOutcome } from '@rfc0/effect-runner';
import type { AppError } from '../common/errors.js';
import { guard, okOr } from '../common/result.js';
import * as historyLogic from '../logic/history.js';
import { remove } from '../logic/persistence.js';
import { authErrors } from '../models/auth/errors.js';
import { PrincipalVia, type Principal } from '../models/auth/principal.js';
import {
  HISTORY_CLEARING_ENTITY_TAG,
  MAX_CHANGES_PER_ACTION,
  type ClearHistory,
  type HistoryCaller,
  type HistoryExtent,
  type HistoryFilter,
  type HistoryPage,
  type ListChanges,
} from '../models/history.js';
import type { Locale } from '../models/locale.js';
import { confirmedUser } from './auth/step-up.js';
import type { Deps, HistoryClearingDeps } from './deps.js';

const gatherCallers = async (deps: Deps, input: ListChanges): Promise<HistoryCaller[]> =>
  input.cursor === undefined || input.who !== undefined ? deps.history.callers() : [];

const listActions = (deps: Deps, input: ListChanges, filter: HistoryFilter) =>
  safeTry(async function* () {
    const key = yield* historyLogic.actionKeyOf(input.cursor);
    const found = await deps.history.page(filter, key, input.limit + 1);
    const { items: actions, next } = historyLogic.pageOf(found, input.limit, historyLogic.actionCursor);
    const ids = actions.map((action) => action.id);
    const [locale, counts, changes] = await Promise.all([
      deps.locale(),
      deps.history.counts(ids, filter),
      deps.history.leading(ids, filter, MAX_CHANGES_PER_ACTION),
    ]);
    return ok<HistoryPage, AppError>({ items: historyLogic.actionViews(actions, counts, changes, locale), ...next });
  });

const readAction = (deps: Deps, input: ListChanges, actionId: string, filter: HistoryFilter) =>
  safeTry(async function* () {
    const key = yield* historyLogic.changeKeyOf(input.cursor, actionId);
    const [action] = await deps.history.page(filter, null, 1);
    if (!action) return ok<HistoryPage, AppError>({ items: [] });
    const [locale, counts, found] = await Promise.all([
      deps.locale(),
      deps.history.counts([actionId], filter),
      deps.history.changesOf(actionId, filter, key, input.limit + 1),
    ]);
    const { items: changes, next } = historyLogic.pageOf(found, input.limit, (last) =>
      historyLogic.changeCursor(actionId, last),
    );
    const whole = historyLogic.actionView({ action, counts, changes }, { locale, maxReferences: null });
    return ok<HistoryPage, AppError>({ items: [whole], ...next });
  });

export const list = (deps: Deps, input: ListChanges): ResultAsync<HistoryPage, AppError> =>
  safeTry(async function* () {
    const callers = await gatherCallers(deps, input);
    const filter = historyLogic.filterOf(input, callers);
    const read = input.action
      ? yield* readAction(deps, input, input.action, filter)
      : yield* listActions(deps, input, filter);
    return ok({ ...read, ...historyLogic.firstPageCallers(input, callers) });
  });

/** What the page that clears the history announces, in the person's language. */
export const clearingNotice = async (
  deps: Pick<Deps, 'history' | 'locale'>,
): Promise<{ locale: Locale; extent: HistoryExtent | null }> => {
  const [locale, extent] = await Promise.all([deps.locale(), deps.history.extent()]);
  return { locale, extent };
};

/** Removes what the page announced: every change recorded up to `upTo`. Asked for again, it removes nothing. */
export const clear = (
  deps: HistoryClearingDeps,
  principal: Principal,
  input: ClearHistory,
): ResultAsync<FlowOutcome<null>, AppError> =>
  safeTry(async function* () {
    yield* guard(principal.via === PrincipalVia.enum.session, authErrors.sessionRequired);
    const user = await deps.users.findById(principal.userId);
    yield* okOr(await confirmedUser(deps, user, input.password), authErrors.invalidCredentials);
    const persist = [remove({ entity: HISTORY_CLEARING_ENTITY_TAG, id: String(input.upTo), version: INITIAL_VERSION })];
    return ok({ persist, response: null });
  });
