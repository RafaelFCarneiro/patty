import { z } from 'zod';

/** Which surface a request reached: a stdio process, the main HTTP port, or the proxy listener. */
export const HostingVia = z.enum(['stdio', 'main', 'proxy']);
export type HostingVia = z.infer<typeof HostingVia>;

/** What the configuration says about reaching this instance from elsewhere, independent of any request. */
export type HostingSetup = {
  authRequired: boolean;
  proxy?: { port: number; publicUrl?: string; trustProxy?: boolean | string };
};

/** What the edge knows of the request asking: where it arrived and, through the proxy, the origin it named. */
export type HostingConnection = { via: HostingVia; requestOrigin?: string };

export const HostingItem = z.enum(['auth', 'public_url', 'proxy_trust', 'proxy_surface', 'version', 'proxy_writes']);
export type HostingItem = z.infer<typeof HostingItem>;

export const HostingStatus = z.enum(['ok', 'warn', 'fail']);
export type HostingStatus = z.infer<typeof HostingStatus>;

/** The fix for an item that is not `ok`, as data: each names a setting or a step, never an edge's word for it. */
export const HostingRemedy = z.enum([
  'require_auth',
  'claim_owner',
  'set_proxy_port',
  'set_public_url',
  'set_trust_proxy_loopback',
  'check_through_remote',
]);
export type HostingRemedy = z.infer<typeof HostingRemedy>;

/** The conditions under which the proxy listener accepts writes. */
export const WriteCondition = z.enum(['dashboards_sandboxed', 'deletes_bound_to_preview', 'records_marked_untrusted']);
export type WriteCondition = z.infer<typeof WriteCondition>;

/** Which conditions this build meets. The proxy listener refuses writes while any is open. */
export const WRITE_CONDITIONS_MET = {
  [WriteCondition.enum.dashboards_sandboxed]: false,
  [WriteCondition.enum.deletes_bound_to_preview]: false,
  [WriteCondition.enum.records_marked_untrusted]: true,
} as const satisfies Record<WriteCondition, boolean>;

export type HostingCheck = { item: HostingItem; status: HostingStatus; message: string; remedy?: HostingRemedy };

export type HostingReport = {
  via: HostingVia;
  checks: HostingCheck[];
  openWriteConditions: WriteCondition[];
};

/** Everything the decision reads: the setup, the request, and the instance's own facts. */
export type HostingFacts = {
  setup: HostingSetup;
  connection: HostingConnection;
  ownerClaimed: boolean;
  version: string;
};

/** Before any request names otherwise: a local instance that requires sign-in and has no proxy listener. */
export const LOCAL_HOSTING_SETUP: HostingSetup = { authRequired: true };
export const LOCAL_CONNECTION: HostingConnection = { via: HostingVia.enum.stdio };
export const MAIN_CONNECTION: HostingConnection = { via: HostingVia.enum.main };
