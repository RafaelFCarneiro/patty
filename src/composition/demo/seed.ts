import * as R from 'remeda';
import { err, ok, okAsync, type Result, type ResultAsync } from 'neverthrow';
import type { FlowOutcome } from '@rfc0/effect-runner';
import * as demoAdapters from '../../adapters/demo.js';
import { formatAppError, type AppError } from '../../common/errors.js';
import { addAccountExpense, addAccountIncome } from '../../controllers/account/transaction.js';
import { createAccount } from '../../controllers/account/account.js';
import { createTransfer } from '../../controllers/account/transfer.js';
import { createBudget } from '../../controllers/budgets.js';
import { payBill, revertBillPayment } from '../../controllers/credit-card/bill.js';
import { createCreditCard } from '../../controllers/credit-card/credit-card.js';
import { addCardPurchase } from '../../controllers/credit-card/transaction.js';
import { setExchangeRate } from '../../controllers/currency-rates.js';
import { scopedFor, type Deps, type Scoped } from '../../controllers/deps.js';
import { completeDemoSeed, demoSeedStatus, markDemoInstance } from '../../controllers/demo/seed.js';
import { applyDueRecurring, createRecurring } from '../../controllers/recurring.js';
import { setBaseCurrency, setLocale } from '../../controllers/settings.js';
import { createTag } from '../../controllers/tags.js';
import type { Db } from '../../diplomat/db/driver.js';
import { DEMO_PACKS } from '../../diplomat/db/seed/demo/index.js';
import { clockDateOf, planDemo } from '../../logic/demo/plan.js';
import { isDeletePreview } from '../../logic/deletion.js';
import { toIsoDate } from '../../logic/period.js';
import { OWNER_PRINCIPAL } from '../../models/auth/principal.js';
import {
  DEMO_SEED_FRESH,
  demoErrors,
  DemoSeedStatus,
  DemoStepKind,
  type DemoCountry,
  type DemoSeedReport,
  type DemoStep,
} from '../../models/demo/core.js';
import type { RevertBillPayment } from '../../models/bill.js';
import { TransactionSource } from '../../models/transaction.js';
import { instanceSettingsRepo } from '../../diplomat/db/repos/instance-settings.js';
import { bindAuthRunEffects } from '../auth.js';
import { createRuntime, type Runtime, type RuntimeConfig } from '../runtime.js';

/**
 * Composition root of the demo seed: runs the generator's plan (`logic/demo/plan.ts`) through the same write flows the
 * MCP tools and REST routes run — one runner, the clock set to each item's date — so bills, idempotency keys,
 * classification and merchant learning behave exactly as in real use. No demo-only write path, no raw SQL.
 */

const SOURCE = TransactionSource.enum.mcp;
const NOON = 12;

export type DemoSeedOptions = {
  country: DemoCountry;
  today: Date;
  config: Omit<RuntimeConfig, 'PATTY_LOCALE'>;
};

type Step<Kind extends DemoStepKind> = Extract<DemoStep, { kind: Kind }>;
type Handlers = { [Kind in DemoStepKind]: (scoped: Scoped, step: Step<Kind>) => ResultAsync<unknown, AppError> };

const run = <T>(scoped: Scoped, flow: (deps: Deps) => ResultAsync<FlowOutcome<T>, AppError>) =>
  scoped.runEffects(() => flow(scoped.deps).map(demoAdapters.outcomeToDb));

const K = DemoStepKind.enum;

/** A revert takes the two calls a person's does: the preview, then the confirmation it issued. */
const revertConfirmed = (scoped: Scoped, input: RevertBillPayment) =>
  run(scoped, (deps) => revertBillPayment(deps, input)).andThen((answer) =>
    isDeletePreview(answer)
      ? run(scoped, (deps) => revertBillPayment(deps, { ...input, confirmation: answer.confirmation }))
      : okAsync(answer),
  );

const HANDLERS: Handlers = {
  [K.locale]: (scoped, { input }) => run(scoped, (deps) => setLocale(deps, input)).map(() => scoped.resetLocale()),
  [K.baseCurrency]: (scoped, { input }) => run(scoped, (deps) => setBaseCurrency(deps, input)),
  [K.account]: (scoped, { input }) => run(scoped, (deps) => createAccount(deps, input)),
  [K.card]: (scoped, { input }) => run(scoped, (deps) => createCreditCard(deps, input)),
  [K.tag]: (scoped, { name }) => run(scoped, (deps) => createTag(deps, name)),
  [K.rate]: (scoped, { input }) => run(scoped, (deps) => setExchangeRate(deps, input)),
  [K.recurring]: (scoped, { input }) => run(scoped, (deps) => createRecurring(deps, input)),
  [K.budget]: (scoped, { input }) => run(scoped, (deps) => createBudget(deps, input)),
  [K.expense]: (scoped, { input }) => run(scoped, (deps) => addAccountExpense(deps, input, SOURCE)),
  [K.income]: (scoped, { input }) => run(scoped, (deps) => addAccountIncome(deps, input, SOURCE)),
  [K.purchase]: (scoped, { input }) => run(scoped, (deps) => addCardPurchase(deps, input, SOURCE)),
  [K.transfer]: (scoped, { input }) => run(scoped, (deps) => createTransfer(deps, input, SOURCE)),
  [K.applyDue]: (scoped, { through }) => run(scoped, (deps) => applyDueRecurring(deps, { through })),
  [K.payBill]: (scoped, { input }) => run(scoped, (deps) => payBill(deps, { ...input, source: SOURCE })),
  [K.revertBill]: (scoped, { input }) => revertConfirmed(scoped, input),
};

// The one cast: TypeScript cannot correlate `step.kind` with the handler picked by it; `Handlers` proves each has one.
const runStep = (scoped: Scoped, step: DemoStep): ResultAsync<unknown, AppError> =>
  (HANDLERS[step.kind] as (scoped: Scoped, step: DemoStep) => ResultAsync<unknown, AppError>)(scoped, step);

const failedStep = (step: DemoStep, error: AppError): AppError =>
  demoErrors.stepFailed(step.kind, step.date, formatAppError(error));

const noonOf = (isoDate: string): Date => {
  const [year = 0, month = 1, day = 1] = isoDate.split('-').map(Number);
  return new Date(year, month - 1, day, NOON);
};

const runAuthFlow = <T>(runtime: Runtime, flow: () => ResultAsync<FlowOutcome<T>, AppError>) =>
  bindAuthRunEffects(runtime.authRunEffects)(flow);

// A loop, not `runEffectsSequence`: the plan stops at the first failed step (every later step builds on the earlier
// ones), whereas `runEffectsSequence` carries on past a failed line.
const runPlan = async (
  scoped: Scoped,
  plan: readonly DemoStep[],
  clock: { now: Date },
  today: string,
): Promise<Result<void, AppError>> => {
  for (const step of plan) {
    clock.now = noonOf(clockDateOf(step, today));
    const result = await runStep(scoped, step);
    if (result.isErr()) return err(failedStep(step, result.error));
  }
  return ok(undefined);
};

export const seedDemo = async (db: Db, options: DemoSeedOptions): Promise<Result<DemoSeedReport, AppError>> => {
  const clock = { now: options.today };
  const runtime = createRuntime(db, { ...options.config, PATTY_LOCALE: undefined }, { clock: () => clock.now });
  try {
    return await seedOn(runtime, db, options, clock);
  } finally {
    // The seed's writes queued change announcements: drain them and release the log connection before the caller
    // closes or removes the database.
    await runtime.changeLog.close();
  }
};

const seedOn = async (
  runtime: Runtime,
  db: Db,
  options: DemoSeedOptions,
  clock: { now: Date },
): Promise<Result<DemoSeedReport, AppError>> => {
  const scoped = scopedFor(runtime, OWNER_PRINCIPAL);
  const instanceSettings = instanceSettingsRepo(db);

  const start = await demoSeedStatus({ instance: scoped.deps.instance, instanceSettings });
  if (start !== DEMO_SEED_FRESH) return ok({ status: start, steps: {} });

  const marked = await runAuthFlow(runtime, () => markDemoInstance({ instanceSettings }));
  if (marked.isErr()) return err(marked.error);

  const today = toIsoDate(options.today);
  const plan = planDemo(DEMO_PACKS[options.country], today, options.today.toISOString());
  const ran = await runPlan(scoped, plan, clock, today);
  if (ran.isErr()) return err(ran.error);

  const completed = await runAuthFlow(runtime, () =>
    completeDemoSeed({ instanceSettings }, options.today.toISOString(), options.country),
  );
  if (completed.isErr()) return err(completed.error);
  return ok({ status: DemoSeedStatus.enum.seeded, steps: R.countBy(plan, (step) => step.kind) });
};
