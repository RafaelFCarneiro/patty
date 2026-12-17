import type { Config } from '../config.js';
import { AuthMode } from '../models/auth/mode.js';
import type { HostingSetup } from '../models/hosting.js';

export const hostingSetupOf = (
  config: Pick<Config, 'PATTY_AUTH' | 'PROXY_LISTENER'>,
  { servesProxyListener }: { servesProxyListener: boolean },
): HostingSetup => ({
  authRequired: config.PATTY_AUTH === AuthMode.enum.required,
  ...(config.PROXY_LISTENER === undefined ? {} : { proxy: config.PROXY_LISTENER, servesProxyListener }),
});
