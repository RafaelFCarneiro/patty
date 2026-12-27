import { ok, safeTry, type ResultAsync } from 'neverthrow';
import { INITIAL_VERSION, type FlowOutcome } from '@rfc0/effect-runner';
import * as R from 'remeda';
import type { AppError } from '../common/errors.js';
import { okOr } from '../common/result.js';
import * as historyLogic from '../logic/history.js';
import { remove } from '../logic/persistence.js';
import { authErrors } from '../models/auth/errors.js';
import type { Principal } from '../models/auth/principal.js';
import {
  HISTORY_CLEARING_ENTITY_TAG,
  MAX_CHANGES_PER_ACTION,
  type ClearHistory,
  type HistoryCaller,
  type HistoryFilter,
  type HistoryPage,
  type ListChanges,
} from '../models/history.js';
import { confirmedUser } from './auth/step-up.js';
import type { Deps, HistoryClearingDeps } from './deps.js';

/** The callers are what a first page offers to filter by, and what `who` is matched against. */
const gatherCallers = async (deps: Deps, input: ListChanges): Promise<HistoryCaller[]> =>
  input.cursor === undefined || input.who !== undefined ? deps.history.callers() : [];

const firstPageCallers = (input: ListChanges, callers: HistoryCaller[]) =>
  input.cursor === undefined ? { callers: historyLogic.callerViews(callers) } : {};

const listActions = (deps: Deps, input: ListChanges, filter: HistoryFilter) =>
  safeTry(async function* () {
    const key = yield* historyLogic.actionKeyOf(input.cursor);
    const found = await deps.history.page(filter, key, input.limit + 1);
    const actions = found.slice(0, input.limit);
    const ids = actions.map((action) => action.id);
    const [locale, counts, changes] = await Promise.all([
      deps.locale(),
      deps.history.counts(ids, filter),
      deps.history.leading(ids, filter, MAX_CHANGES_PER_ACTION),
    ]);
    const last = R.last(actions);
    return ok<HistoryPage, AppError>({
      items: historyLogic.actionViews(actions, counts, changes, locale),
      ...(found.length > input.limit && last ? { nextCursor: historyLogic.actionCursor(last) } : {}),
    });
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
    const changes = found.slice(0, input.limit);
    const last = R.last(changes);
    return ok<HistoryPage, AppError>({
      items: [historyLogic.actionView({ action, counts, changes }, locale, false)],
      ...(found.length > input.limit && last ? { nextCursor: historyLogic.changeCursor(actionId, last) } : {}),
    });
  });

/** A page of actions, newest first, or one action with a page of its changes. */
export const list = (deps: Deps, input: ListChanges): ResultAsync<HistoryPage, AppError> =>
  safeTry(async function* () {
    const callers = await gatherCallers(deps, input);
    const filter = historyLogic.filterOf(input, callers);
    const read = input.action
      ? yield* readAction(deps, input, input.action, filter)
      : yield* listActions(deps, input, filter);
    return ok({ ...read, ...firstPageCallers(input, callers) });
  });

/** Removes what the page announced: every action recorded up to `upTo`. Asked for again, it removes nothing. */
export const clear = (
  deps: HistoryClearingDeps,
  principal: Principal,
  input: ClearHistory,
): ResultAsync<FlowOutcome<null>, AppError> =>
  safeTry(async function* () {
    const user = await deps.users.findById(principal.userId);
    yield* okOr(await confirmedUser(deps, user, input.password), authErrors.invalidCredentials);
    const known = await deps.history.has(input.upTo);
    const persist = known
      ? [remove({ entity: HISTORY_CLEARING_ENTITY_TAG, id: input.upTo, version: INITIAL_VERSION })]
      : [];
    return ok({ persist, response: null });
  });
