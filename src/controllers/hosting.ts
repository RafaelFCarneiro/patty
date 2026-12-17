import { assess } from '../logic/hosting.js';
import type { HostingConnection, HostingReport, HostingSetup } from '../models/hosting.js';
import type { Tenancy } from './deps.js';

export const check = async (
  tenancy: Pick<Tenancy, 'ownerClaimed' | 'service'>,
  setup: HostingSetup,
  connection: HostingConnection,
  version: string,
): Promise<HostingReport> =>
  assess({ setup, connection, ownerClaimed: await tenancy.ownerClaimed(), version, service: await tenancy.service() });
