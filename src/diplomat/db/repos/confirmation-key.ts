import { eq } from 'drizzle-orm';
import { INSTANCE_SETTINGS_ID } from '../../../models/auth/users.js';
import type { Db } from '../driver.js';
import { settings } from '../schema.js';

const KEY_ENCODING = 'hex';
export const MISSING_CONFIRMATION_KEY_MESSAGE =
  'the instance has no delete-confirmation key: its migration did not run';

/** The instance's delete-confirmation key, made once by its migration and shared by every process on the database. */
export const readConfirmationKey = async (db: Db): Promise<Buffer> => {
  const [row] = await db
    .select({ key: settings.confirmationKey })
    .from(settings)
    .where(eq(settings.id, INSTANCE_SETTINGS_ID))
    .limit(1);
  if (row?.key === null || row?.key === undefined) throw new Error(MISSING_CONFIRMATION_KEY_MESSAGE);
  return Buffer.from(row.key, KEY_ENCODING);
};
