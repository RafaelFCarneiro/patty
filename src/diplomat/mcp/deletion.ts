import { DELETE_STEPS } from '../../models/deletion.js';

export const withPreviewSteps = (description: string): string =>
  `${description} Call it without confirmation to see what would be deleted (nothing is deleted then). ${DELETE_STEPS}`;
