import { z } from 'zod';
import type { ServiceObservation } from './service.js';

export const HostingVia = z.enum(['stdio', 'main', 'proxy']);
export type HostingVia = z.infer<typeof HostingVia>;
/** The connections made on this computer, which can read the configuration but not prove the proxy route. */
export type LocalHostingVia = Exclude<HostingVia, typeof HostingVia.enum.proxy>;

export type HostingProxy = { port: number; publicUrl?: string; trustProxy: boolean | string };

/** What the configuration says about reaching this instance from elsewhere, independent of any request. */
export type HostingSetup = {
  authRequired: boolean;
  proxy?: HostingProxy;
  /** This process opens the proxy listener itself (http mode); a stdio session or its sidecar never does. */
  servesProxyListener?: boolean;
};

/** `requestHost`: the Host a proxied request names (`host[:port]`), as the proxy forwarded it. */
export type HostingConnection = { via: HostingVia; requestHost?: string };

export const HostingItem = z.enum([
  'auth',
  'public_url',
  'proxy_trust',
  'proxy_surface',
  'version',
  'service',
  'proxy_writes',
]);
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
  'install_service',
  'update_service',
  'reinstall_service',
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
  service: ServiceObservation;
};

/** Before any request names otherwise: a local instance that requires sign-in and has no proxy listener. */
export const LOCAL_HOSTING_SETUP: HostingSetup = { authRequired: true };
export const LOCAL_CONNECTION: HostingConnection = { via: HostingVia.enum.stdio };
export const MAIN_CONNECTION: HostingConnection = { via: HostingVia.enum.main };
