import { issueSetupCode } from '../../controllers/auth/owner.js';
import type { AuthDeps, BrowserLauncher, RunEffects, SetupPage } from '../../controllers/deps.js';
import { createSetupLauncher } from '../../diplomat/auth/setup-launcher.js';
import { canOpenBrowser, isOpenFor, isReopenDue, pageUrl } from '../../logic/auth/setup-launch.js';
import type { AuthMode } from '../../models/auth/mode.js';
import { SetupOpenOutcome, type BrowserFacts, type OpenedPage } from '../../models/auth/setup-launch.js';
import type { AuthConfig } from '../auth.js';

const OUTCOME = SetupOpenOutcome.enum;

/** What this run can tell about the person's machine: is there an HTTP page, is it local, is there a display. */
export const browserFactsOf = (
  config: Pick<AuthConfig, 'PATTY_HTTP' | 'PUBLIC_URL'>,
  env: NodeJS.ProcessEnv = process.env,
  platform: string = process.platform,
): BrowserFacts => ({
  httpEnabled: config.PATTY_HTTP,
  publicUrl: config.PUBLIC_URL,
  platform,
  display: env['DISPLAY'],
  waylandDisplay: env['WAYLAND_DISPLAY'],
});

/**
 * The owner-setup page a stdio process opens while the owner is unclaimed: a fresh setup code each time it
 * opens, at most once a minute per process (calls in between for the same request say it is open), through the
 * launcher. Anything that keeps it from opening, a new request within that minute included, is `cannot_open`, and
 * the person reads the terminal instructions instead.
 */
export const createSetupPage = (world: {
  deps: AuthDeps;
  run: RunEffects;
  mode: AuthMode;
  launcher: BrowserLauncher;
}): SetupPage => {
  const { deps, run, mode, launcher } = world;
  const opened = { last: null as OpenedPage | null };

  const freshCode = async (): Promise<string | null> =>
    (await run(() => issueSetupCode(deps, mode))).match(
      (issued) => issued?.code ?? null,
      () => null,
    );

  const openAt = async (origin: string, userCode: string, now: Date): Promise<SetupOpenOutcome> => {
    const code = await freshCode();
    if (code === null || !(await launcher.open(pageUrl(origin, code, userCode)))) return OUTCOME.cannot_open;
    opened.last = { at: now, origin, userCode };
    return OUTCOME.opened;
  };

  return {
    open: async (origin, userCode) => {
      if (!launcher.canOpen) return OUTCOME.cannot_open;
      const now = deps.clock();
      const { last } = opened;
      if (last === null || isReopenDue(last.at, now)) return openAt(origin, userCode, now);
      return isOpenFor(last, origin, userCode) ? OUTCOME.already_open : OUTCOME.cannot_open;
    },
    discard: launcher.discard,
  };
};

/** The setup page of this stdio process, on the real OS: launcher files a crashed run left behind are removed first. */
export const startSetupPage = async (
  config: Pick<AuthConfig, 'PATTY_HTTP' | 'PUBLIC_URL' | 'PATTY_AUTH'>,
  world: { deps: AuthDeps; run: RunEffects },
): Promise<SetupPage> => {
  const launcher = createSetupLauncher({ canOpen: canOpenBrowser(browserFactsOf(config)) });
  await launcher.removeStale(world.deps.clock()).catch(() => undefined);
  return createSetupPage({ ...world, mode: config.PATTY_AUTH, launcher });
};
