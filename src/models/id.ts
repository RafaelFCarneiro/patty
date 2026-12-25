import { z } from 'zod';

export const Id = z.string().min(1);

/** The shape of an id PATTY generates: any UUID version, any letter case. */
export const UuidShape = z.guid();
