import { z } from 'zod';

export const Id = z.string().min(1);

export const UuidShape = z.guid();
