import { z } from 'zod';
import { ConfirmationValue } from '../../models/deletion.js';

export const DeleteConfirmationBodySchema = z.object({ confirmation: ConfirmationValue.optional() });
