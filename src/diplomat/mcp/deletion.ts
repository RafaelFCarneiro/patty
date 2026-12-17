import { ConfirmationValue } from '../../models/deletion.js';

const PREVIEW_STEPS =
  'Call it without confirmation to see what would be deleted (nothing is deleted then), show that to the person, ' +
  'then call again with the confirmation value it returned. The value expires after a few minutes and is refused ' +
  'if the record changed since; preview again then.';

/** A delete tool's description, ending with the two steps every delete takes. */
export const withPreviewSteps = (description: string): string => `${description} ${PREVIEW_STEPS}`;

export const confirmationArg = { confirmation: ConfirmationValue.optional() };
