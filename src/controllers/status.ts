import * as R from 'remeda';
import { Locale } from '../models/locale.js';
import { DEFAULT_INSTANCE_KIND, isDemoInstance } from '../models/instance.js';
import type { StatusOut } from '../wire/out/status.js';
import { WEB_PAGE_BY_CAUSE } from '../models/web-page.js';
import type { Deps, Tenancy } from './deps.js';
import type { DatabaseState, Health } from '../models/database.js';

const databaseState = async (deps: Pick<Deps, 'health'>): Promise<DatabaseState> =>
  (await deps.health.reachable()) ? 'ok' : 'error';

export const getHealth = async (deps: Pick<Deps, 'health'>, version: string): Promise<Health> => ({
  status: 'ok',
  db: await databaseState(deps),
  version,
});

export const getStatus = async (deps: Deps, tenancy: Pick<Tenancy, 'webPage'>, version: string): Promise<StatusOut> =>
  R.pipe(
    await Promise.all([
      databaseState(deps),
      deps.locale().catch(R.constant(Locale.enum.en)),
      deps.instance.kind().catch(R.constant(DEFAULT_INSTANCE_KIND)),
    ]),
    ([db, locale, kind]) => ({
      name: 'patty',
      version,
      db,
      locale,
      demo: isDemoInstance(kind),
      webPage: WEB_PAGE_BY_CAUSE[tenancy.webPage()],
    }),
  );
