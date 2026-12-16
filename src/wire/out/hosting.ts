import { z } from 'zod';
import { HostingItem, HostingRemedy, HostingStatus, HostingVia, WriteCondition } from '../../models/hosting.js';

export const HostingCheckOut = z.object({
  item: HostingItem,
  status: HostingStatus,
  message: z.string(),
  remedy: HostingRemedy.optional().describe('The fix for an item that is not ok'),
});

export const HostingOut = z.object({
  via: HostingVia.describe('Where this request arrived: stdio, the main port, or the proxy listener'),
  checks: z.array(HostingCheckOut),
  openWriteConditions: z
    .array(WriteCondition)
    .describe('What must hold before the proxy listener accepts writes; empty once it does'),
});
export type HostingOut = z.infer<typeof HostingOut>;
