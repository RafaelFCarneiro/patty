import type { settings } from '../../diplomat/db/schema.js';

/** The settings row as flows see it: the delete-confirmation key stays with the shell that signs with it. */
export type InstanceSettingsRow = Omit<typeof settings.$inferSelect, 'confirmationKey'>;
