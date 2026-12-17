import { databaseAheadMessage, DatabaseAheadCode, type DatabaseAhead } from './database.js';
import { demoNotReadyMessage, DemoNotReadyCode, type DemoNotReady } from './demo/core.js';
import { proxyPortUnavailableMessage, ProxyPortUnavailableCode, type ProxyPortUnavailable } from './proxy-listener.js';

export type StartupRefusal = DatabaseAhead | DemoNotReady | ProxyPortUnavailable;

export const EXIT_OK = 0;
/** A start that could not go on exits with this, unless a more specific code applies. */
export const EXIT_FAILURE = 1;

/** How a refused start ends: the line it prints and the status it exits with. */
export type StartupExit = { code: number; message: string };

type Messages = { [C in StartupRefusal['code']]: (refusal: Extract<StartupRefusal, { code: C }>) => string };

const MESSAGES: Messages = {
  [DatabaseAheadCode.enum.database_ahead]: ({ version }) => databaseAheadMessage(version),
  [DemoNotReadyCode.enum.demo_not_ready]: demoNotReadyMessage,
  [ProxyPortUnavailableCode.enum.proxy_port_unavailable]: proxyPortUnavailableMessage,
};

export const startupRefusalMessage = (refusal: StartupRefusal): string =>
  (MESSAGES[refusal.code] as (refusal: StartupRefusal) => string)(refusal);
