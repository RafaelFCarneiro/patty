import { eq, getTableColumns } from 'drizzle-orm';
import * as instanceSettingsAdapters from '../../../adapters/instance-settings.js';
import { INSTANCE_SETTINGS_ID, type InstanceSettingsEntity } from '../../../models/auth/users.js';
import type { Db } from '../driver.js';
import { settings } from '../schema.js';
import { versionedTableApplier, type EntityApplier } from '../effects.js';

export type InstanceSettingsRepo = {
  /** The singleton row, which a migration guarantees exists. */
  get: () => Promise<InstanceSettingsEntity>;
};

const { confirmationKey: _confirmationKey, ...settingsColumns } = getTableColumns(settings);

export const instanceSettingsRepo = (db: Db): InstanceSettingsRepo => ({
  get: async () => {
    const [row] = await db.select(settingsColumns).from(settings).where(eq(settings.id, INSTANCE_SETTINGS_ID)).limit(1);
    if (!row) throw new Error('instance settings: the singleton row is missing');
    return instanceSettingsAdapters.dbToModel(row);
  },
});

const KEY_ENCODING = 'hex';
export const MISSING_KEY_MESSAGE = 'the instance has no delete-confirmation key: its migration did not run';

const readConfirmationKey = async (db: Db): Promise<Buffer> => {
  const [row] = await db
    .select({ key: settings.confirmationKey })
    .from(settings)
    .where(eq(settings.id, INSTANCE_SETTINGS_ID))
    .limit(1);
  if (row?.key === null || row?.key === undefined) throw new Error(MISSING_KEY_MESSAGE);
  return Buffer.from(row.key, KEY_ENCODING);
};

/** The delete-confirmation key, made once by its migration: read once per process, a failed read tried again. */
export const confirmationKeyOn = (db: Db): (() => Promise<Buffer>) => {
  let pending: Promise<Buffer> | undefined;
  return () =>
    (pending ??= readConfirmationKey(db).catch((cause: unknown) => {
      pending = undefined;
      throw cause;
    }));
};

export const instanceSettingsApplier: EntityApplier = versionedTableApplier(settings);
