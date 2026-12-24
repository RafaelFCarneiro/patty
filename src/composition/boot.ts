import { err, ok, safeTry, type Result, type ResultAsync } from 'neverthrow';
import type { Config } from '../config.js';
import { bootstrap } from '../diplomat/db/bootstrap.js';
import { databaseExists } from '../diplomat/db/database-files.js';
import { closeDatabase, openDatabase, type Db } from '../diplomat/db/driver.js';
import { demoNotReady } from '../models/demo/core.js';
import { isDemoInstance } from '../models/instance.js';
import type { StartupRefusal } from '../models/startup.js';
import { httpSurfaceEnabled, prepareAuth } from './auth.js';
import { createRuntime, type Runtime } from './runtime.js';
import { serviceObserver } from './service.js';
import { holdWebPage, type WebPageHolder } from './web-page.js';
import { WebPageStanding } from '../models/web-page.js';

/**
 * What every server start shares, in order: open the database, bootstrap it (version guard, safety copy, migrations,
 * seed), assemble the runtime, and decide what demands a login (ADR-033, ADR-034). `stdio.ts` and `http.ts` then
 * differ only in what they serve.
 */
/** A background service that waits for a newer version holds no connection to the database it refused. */
const refuseAndClose = <E>(db: Db, refusal: E): Result<never, E> => {
  closeDatabase(db);
  return err(refusal);
};

export type Booted = {
  db: Db;
  runtime: Runtime;
  prepared: Awaited<ReturnType<typeof prepareAuth>>;
  webPage: WebPageHolder;
};

export const boot = (config: Config): ResultAsync<Booted, StartupRefusal> =>
  safeTry(async function* () {
    // Never create a file (least of all the real database's) just to look.
    if (config.PATTY_DEMO && !databaseExists(config.DB_PATH)) return err(demoNotReady(config.DB_PATH));
    const db = await openDatabase(config);
    yield* bootstrap(db).orElse((refusal) => refuseAndClose(db, refusal));
    const webPage = holdWebPage(
      httpSurfaceEnabled(config) ? WebPageStanding.enum.opening : WebPageStanding.enum.turned_off,
    );
    const runtime = createRuntime(db, config, { service: serviceObserver(config), webPage: webPage.read });
    if (config.PATTY_DEMO && !isDemoInstance(await runtime.instanceKind())) {
      closeDatabase(db);
      return err(demoNotReady(config.DB_PATH));
    }
    const prepared = await prepareAuth(config, db, runtime.authRunEffects);
    await runtime.changeLog.prune();
    return ok({ db, runtime, prepared, webPage });
  });
