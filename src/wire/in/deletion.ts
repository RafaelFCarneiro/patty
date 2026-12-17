import { z } from 'zod';
import { ConfirmationValue } from '../../models/deletion.js';

/** A REST delete's optional body: the confirmation its preview returned. */
export const DeleteConfirmationBodySchema = z.object({ confirmation: ConfirmationValue.optional() });
export type DeleteConfirmationBody = z.infer<typeof DeleteConfirmationBodySchema>;
