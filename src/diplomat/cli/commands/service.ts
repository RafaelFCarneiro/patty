import * as serviceControllers from '../../../controllers/service.js';
import type { ServiceDeps } from '../../../controllers/deps.js';
import { NPX_COMMAND, PRODUCT_NAME } from '../../../models/package.js';
import { PUBLIC_URL_FLAG, SERVICE_UPDATE_CHECK_ENV_VAR, type ServiceError } from '../../../models/service.js';
import {
  KEY_FILE_FLAG,
  LINGER_FLAG,
  NO_LINGER_FLAG,
  PROXY_PORT_FLAG,
  SERVICE_INSTALL_FLAGS,
  SERVICE_POSITIONALS,
  NoServiceOptionsSchema,
  ServiceInstallOptionsSchema,
  ServiceSubcommand,
} from '../../../wire/in/cli.js';
import { EXIT_OK, exitCodeOf, fail, failed, parseFlags, refuseUnknownSubcommand, type CliIo } from '../io.js';
import { serviceErrorMessage } from '../service-messages.js';
import { statusLines, SERVICE_OUTPUT } from '../service-output.js';

export const SERVICE_HELP = `
Usage: ${NPX_COMMAND} service <command>

Commands:
  install --${PUBLIC_URL_FLAG} <https://…> [--${PROXY_PORT_FLAG} <port>] [--${KEY_FILE_FLAG} <file>] [--${LINGER_FLAG} | --${NO_LINGER_FLAG}]
            Run ${PRODUCT_NAME} in the background on this computer, serving MCP to your proxy (such as Tailscale Serve)
  remove    Stop and remove the background service; the database and its key stay
  status    Say whether it is installed and running, the version it runs, and its ports

The service runs ${NPX_COMMAND} with this computer's Node, like your AI clients do, and updates itself: it restarts
on a newer version when npm publishes one (set ${SERVICE_UPDATE_CHECK_ENV_VAR}=off before install to only update on a
restart; on Windows it is off unless set to on) or when a newer ${PRODUCT_NAME} has migrated the database.
`.trimStart();

const withDeps = async (io: CliIo, work: (deps: ServiceDeps) => Promise<number>): Promise<number> => {
  const deps = io.service();
  return deps.isErr() ? failed(io, serviceErrorMessage(deps.error)) : work(deps.value);
};

const reportError = (io: CliIo, error: ServiceError): number => failed(io, serviceErrorMessage(error));

const install = (args: readonly string[], io: CliIo): Promise<number> => {
  const parsed = parseFlags(args, SERVICE_INSTALL_FLAGS, ServiceInstallOptionsSchema, SERVICE_POSITIONALS);
  if ('error' in parsed) return Promise.resolve(exitCodeOf(fail(io, parsed.error)));
  return withDeps(io, async (deps) =>
    (await serviceControllers.install(deps, parsed.options)).match(
      (installed) => (io.out(SERVICE_OUTPUT.installed(installed)), EXIT_OK),
      (error) => reportError(io, error),
    ),
  );
};

/** `remove` and `status` take nothing: anything given is refused before the service is touched. */
const withoutArguments = (args: readonly string[], io: CliIo, work: (deps: ServiceDeps) => Promise<number>) => {
  const parsed = parseFlags(args, {}, NoServiceOptionsSchema, SERVICE_POSITIONALS);
  return 'error' in parsed ? Promise.resolve(exitCodeOf(fail(io, parsed.error))) : withDeps(io, work);
};

const remove = (args: readonly string[], io: CliIo): Promise<number> =>
  withoutArguments(args, io, async (deps) =>
    (await serviceControllers.remove(deps)).match(
      () => (io.out(SERVICE_OUTPUT.removed), EXIT_OK),
      (error) => reportError(io, error),
    ),
  );

const status = (args: readonly string[], io: CliIo): Promise<number> =>
  withoutArguments(args, io, async (deps) => {
    statusLines(await serviceControllers.status(deps)).forEach((line) => io.out(line));
    return EXIT_OK;
  });

const SERVICE_RUNNERS = {
  install,
  remove,
  status,
} as const satisfies Record<ServiceSubcommand, (args: readonly string[], io: CliIo) => Promise<number>>;

export const runServiceCommand = async (args: readonly string[], io: CliIo): Promise<number> => {
  const [name, ...rest] = args;
  if (name === undefined) {
    io.out(SERVICE_HELP);
    return EXIT_OK;
  }
  const known = ServiceSubcommand.safeParse(name);
  if (!known.success) return refuseUnknownSubcommand(io, 'service', name, SERVICE_HELP);
  return SERVICE_RUNNERS[known.data](rest, io);
};
