import { z } from 'zod';
import { Locale } from '../../models/locale.js';
import { WebPageSchema } from '../../models/web-page.js';

export const StatusOut = z.object({
  name: z.literal('patty'),
  version: z.string(),
  db: z.enum(['ok', 'error']),
  locale: Locale,
  demo: z.boolean().describe("True when this database is a demo: sample data, not the person's finances"),
  webPage: WebPageSchema.describe("Whether this PATTY's web page (the dashboards) is open"),
});
export type StatusOut = z.infer<typeof StatusOut>;

export const HealthOut = z.object({ status: z.literal('ok'), db: z.enum(['ok', 'error']), version: z.string() });
export type HealthOut = z.infer<typeof HealthOut>;
