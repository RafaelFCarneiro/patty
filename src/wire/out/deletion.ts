import { z } from 'zod';
import { DeletePreviewStatus } from '../../models/deletion.js';

/** A delete's preview, around what that delete would remove. */
export const deletePreviewOut = <W extends z.ZodType>(wouldDelete: W) =>
  z.object({
    status: z.literal(DeletePreviewStatus.enum.needs_confirmation),
    deleted: z.literal(false),
    dryRun: z.literal(true),
    wouldDelete,
    confirmation: z.string().describe('Send this back to delete exactly what the preview shows'),
    expiresAt: z.iso.datetime().describe('When the confirmation stops being accepted'),
    hint: z.string(),
  });
