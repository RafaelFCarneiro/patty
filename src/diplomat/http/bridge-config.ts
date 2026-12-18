import { DashboardSource } from '../../models/dashboard.js';
import {
  BRIDGE_PROTOCOL_VERSION,
  FRAME_API_RULES,
  FRAME_SANDBOX_TOKENS,
  FRAME_STORAGE_CAP_BYTES,
  READ_ALLOWLIST,
} from '../../models/dashboard-bridge.js';

/**
 * What the shell reads at `GET /ui/assets/bridge-allowlist.json`: the read allowlist and the names a frame cannot
 * use, rendered from `models/dashboard-bridge.ts` so the shell holds no copy of either.
 */
export const bridgeConfig = () => ({
  version: BRIDGE_PROTOCOL_VERSION,
  sandbox: FRAME_SANDBOX_TOKENS,
  framedSource: DashboardSource.enum.inline,
  storageCapBytes: FRAME_STORAGE_CAP_BYTES,
  reads: READ_ALLOWLIST,
  unsupportedApis: FRAME_API_RULES.map(({ api, pattern, replacement }) => ({
    api,
    pattern: pattern.source,
    replacement,
  })),
});
