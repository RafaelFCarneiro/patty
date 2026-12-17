import { z } from 'zod';
import { CreditCardDeletionPreviewSchema } from '../../models/credit-card.js';
import { deletePreviewOut } from './deletion.js';

export const CreditCardDeletedOut = z.object({ deleted: z.literal(true), card: z.string() });
export const CreditCardDeletionPreviewOut = deletePreviewOut(CreditCardDeletionPreviewSchema);
