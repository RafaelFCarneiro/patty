import { err, ok } from 'neverthrow';
import { describe, expect, it } from 'vitest';
import { runCli } from '../../../../../src/diplomat/cli/commands.js';
import { SERVICE_HELP } from '../../../../../src/diplomat/cli/commands/service.js';
import { EXIT_FAILURE, EXIT_OK, type CliIo } from '../../../../../src/diplomat/cli/io.js';
import {
  DEFAULT_SERVICE_PROXY_PORT,
  serviceErrors,
  SERVICE_INSTALL_COMMAND,
  SERVICE_REINSTALL_STEP,
  SERVICE_UPDATE_CHECK_ENV_VAR,
  SERVICE_WAITING_SENTENCE,
  ServiceUpdateCheck,
  ServicePlatform,
  type ServiceManifest,
} from '../../../../../src/models/service.js';
import { serviceErrorMessage } from '../../../../../src/diplomat/cli/service-messages.js';
import {
  SERVICE_OUTPUT,
  VERSION_UNKNOWN,
  WINDOWS_EXPERIMENTAL,
} from '../../../../../src/diplomat/cli/service-output.js';
import type { ServiceDeps } from '../../../../../src/controllers/deps.js';
import { unusedDemo } from '../../../fixtures/demo.js';
import { unusedExporter, unusedImporter } from '../../../fixtures/exporter.js';
import {
  fakeHost,
  fakeStore,
  manifestWith,
  NODE_PATH,
  RUNNING_VERSION,
  serviceDepsWith,
} from '../../../fixtures/service.js';

const rig = (service: CliIo['service']) => {
  const out: string[] = [];
  const errors: string[] = [];
  const io: CliIo = {
    openShell: () => {
      throw new Error('the service commands never open the shell');
    },
    openTerminal: () => null,
    readPasswordFromStdin: async () => '',
    out: (line: string) => out.push(line),
    err: (line: string) => errors.push(line),
    version: '2.0.0',
    wait: async () => undefined,
    interruptSignal: () => new AbortController().signal,
    clients: { find: () => undefined },
    exporter: unusedExporter,
    importer: unusedImporter,
    demo: unusedDemo,
    service,
  } as unknown as CliIo;
  return { io, out, errors };
};

const withDeps = (
  manifest: ServiceManifest | null = null,
  overrides: Partial<ServiceDeps> = {},
  storeOptions: Parameters<typeof fakeStore>[1] = {},
) => {
  const host = fakeHost();
  const store = fakeStore(manifest, storeOptions);
  const deps = serviceDepsWith({ host: host.host, store: store.store, ...overrides });
  return { host, store, service: () => ok(deps) };
};

const PUBLIC_URL = 'https://patty.tailnet.ts.net';

describe('service', () => {
  it('prints its help with no subcommand', async () => {
    const { io, out } = rig(withDeps().service);
    expect(await runCli(['service'], io)).toBe(EXIT_OK);
    expect(out).toEqual([SERVICE_HELP]);
  });

  it('refuses an unknown subcommand', async () => {
    const { io } = rig(withDeps().service);
    expect(await runCli(['service', 'restart'], io)).toBe(EXIT_FAILURE);
  });

  it('says there is no service on an unsupported system', async () => {
    const { io, errors } = rig(() => err(serviceErrors.platformUnsupported('aix')));
    expect(await runCli(['service', 'status'], io)).toBe(EXIT_FAILURE);
    expect(errors.join('\n')).toContain('macOS, Linux and Windows only');
  });
});

describe('service install', () => {
  it('installs with the default proxy port and says where to point the proxy', async () => {
    const rigged = withDeps();
    const { io, out } = rig(rigged.service);
    expect(await runCli(['service', 'install', '--public-url', PUBLIC_URL, '--no-linger'], io)).toBe(EXIT_OK);
    expect(rigged.store.files.manifest).toMatchObject({ publicUrl: PUBLIC_URL, proxyPort: DEFAULT_SERVICE_PROXY_PORT });
    expect(out.join('\n')).toContain(`Point your proxy at port ${DEFAULT_SERVICE_PROXY_PORT}`);
  });

  it.each([
    ['no PUBLIC_URL', ['--no-linger']],
    ['a PUBLIC_URL that is not https', ['--public-url', 'http://patty.local']],
    ['a PUBLIC_URL with a path', ['--public-url', `${PUBLIC_URL}/mcp`]],
    ['a PUBLIC_URL naming its default port', ['--public-url', `${PUBLIC_URL}:443`]],
    ['a PUBLIC_URL in capitals, which is not its own origin', ['--public-url', 'https://Patty.Tailnet.ts.net']],
    ['a PUBLIC_URL with credentials', ['--public-url', 'https://me@patty.tailnet.ts.net']],
    ['a port out of range', ['--public-url', PUBLIC_URL, '--proxy-port', '70000']],
    ['a relative key file', ['--public-url', PUBLIC_URL, '--key-file', 'key']],
    ['both linger choices', ['--public-url', PUBLIC_URL, '--linger', '--no-linger']],
    ['a positional', ['--public-url', PUBLIC_URL, 'extra']],
  ])('refuses %s, touching nothing', async (_name, flags) => {
    const rigged = withDeps();
    const { io } = rig(rigged.service);
    expect(await runCli(['service', 'install', ...flags], io)).toBe(EXIT_FAILURE);
    expect(rigged.host.calls).toEqual([]);
  });

  it('says the Windows task does not check npm unless asked, and the others update themselves', async () => {
    const task = rig(
      withDeps(null, { host: { ...fakeHost().host, platform: ServicePlatform.enum.task }, updateCheck: undefined })
        .service,
    );
    expect(await runCli(['service', 'install', '--public-url', PUBLIC_URL], task.io)).toBe(EXIT_OK);
    expect(task.out.join('\n')).toContain(`${SERVICE_UPDATE_CHECK_ENV_VAR}=${ServiceUpdateCheck.enum.off}`);
    const systemd = rig(withDeps(null, { updateCheck: undefined }).service);
    expect(await runCli(['service', 'install', '--public-url', PUBLIC_URL, '--no-linger'], systemd.io)).toBe(EXIT_OK);
    expect(systemd.out.join('\n')).toContain('It updates itself.');
  });

  it('says the Windows service is experimental, and only on Windows', async () => {
    const task = rig(withDeps(null, { host: { ...fakeHost().host, platform: ServicePlatform.enum.task } }).service);
    expect(await runCli(['service', 'install', '--public-url', PUBLIC_URL], task.io)).toBe(EXIT_OK);
    expect(task.out.join('\n')).toContain(WINDOWS_EXPERIMENTAL);
    const systemd = rig(withDeps().service);
    expect(await runCli(['service', 'install', '--public-url', PUBLIC_URL, '--no-linger'], systemd.io)).toBe(EXIT_OK);
    expect(systemd.out.join('\n')).not.toContain(WINDOWS_EXPERIMENTAL);
  });

  it('says which main port the service cannot own and how to fix it', async () => {
    const { io, errors } = rig(withDeps(null, { port: 0 }).service);
    expect(await runCli(['service', 'install', '--public-url', PUBLIC_URL, '--no-linger'], io)).toBe(EXIT_FAILURE);
    expect(errors.join('\n')).toContain(serviceErrorMessage(serviceErrors.mainPortInvalid(0)));
  });

  it('stops with the owner step when no owner login exists', async () => {
    const { io, errors } = rig(withDeps(null, { ownerClaimed: async () => false }).service);
    expect(await runCli(['service', 'install', '--public-url', PUBLIC_URL, '--no-linger'], io)).toBe(EXIT_FAILURE);
    expect(errors.join('\n')).toContain('no owner login exists yet');
  });

  it('says npx was not found beside this Node, touching nothing', async () => {
    const rigged = withDeps(null, { npxCli: null });
    const { io, errors } = rig(rigged.service);
    expect(await runCli(['service', 'install', '--public-url', PUBLIC_URL, '--no-linger'], io)).toBe(EXIT_FAILURE);
    expect(errors.join('\n')).toContain(serviceErrorMessage(serviceErrors.npxNotFound(NODE_PATH)));
    expect(rigged.host.calls).toEqual([]);
  });

  it('refuses a second install, naming remove and promising no update the install may have turned off', async () => {
    const { io, errors } = rig(withDeps(manifestWith()).service);
    expect(await runCli(['service', 'install', '--public-url', PUBLIC_URL, '--no-linger'], io)).toBe(EXIT_FAILURE);
    expect(errors.join('\n')).toContain('service remove');
    expect(errors.join('\n')).not.toContain('updates itself');
  });

  it('explains the key file and lingering instead of choosing', async () => {
    const linger = rig(withDeps(null, { host: { ...fakeHost().host, platform: 'systemd' } }).service);
    expect(await runCli(['service', 'install', '--public-url', PUBLIC_URL], linger.io)).toBe(EXIT_FAILURE);
    expect(linger.errors.join('\n')).toContain('--linger or --no-linger');
    const key = rig(withDeps(null, { keychainHoldsKey: async () => false }).service);
    expect(await runCli(['service', 'install', '--public-url', PUBLIC_URL, '--no-linger'], key.io)).toBe(EXIT_FAILURE);
    expect(key.errors.join('\n')).toContain('key export --to <file>');
  });
});

describe('service remove and status', () => {
  it('removes it and says the database and key stay', async () => {
    const { io, out } = rig(withDeps(manifestWith()).service);
    expect(await runCli(['service', 'remove'], io)).toBe(EXIT_OK);
    expect(out).toEqual([SERVICE_OUTPUT.removed]);
  });

  it('removes a service whose manifest is unreadable', async () => {
    const { io, out } = rig(withDeps(null, {}, { unreadable: 'not JSON' }).service);
    expect(await runCli(['service', 'remove'], io)).toBe(EXIT_OK);
    expect(out).toEqual([SERVICE_OUTPUT.removed]);
  });

  it.each([true, false])('status ends an unreadable manifest with the repair, running: %s', async (running) => {
    const rigged = withDeps(null, {}, { unreadable: 'not JSON' });
    rigged.host.state.running = running;
    const { io, out } = rig(rigged.service);
    expect(await runCli(['service', 'status'], io)).toBe(EXIT_OK);
    expect(out[0]).toBe(`Installed: yes, manifest unreadable (${SERVICE_REINSTALL_STEP})`);
    expect(out.at(-1)).toContain(SERVICE_REINSTALL_STEP);
    expect(out.at(-1)).not.toContain('Nothing to fix');
  });

  it('remove says nothing is installed, with the whole install command', async () => {
    const { io, errors } = rig(withDeps().service);
    expect(await runCli(['service', 'remove'], io)).toBe(EXIT_FAILURE);
    expect(errors.join('\n')).toContain('no background service is installed');
    expect(errors.join('\n')).toContain(SERVICE_INSTALL_COMMAND);
  });

  it('refuses update: the service updates itself', async () => {
    const { io } = rig(withDeps(manifestWith()).service);
    expect(await runCli(['service', 'update'], io)).toBe(EXIT_FAILURE);
  });

  it.each(['remove', 'status'])('%s takes no arguments', async (subcommand) => {
    const { io } = rig(withDeps().service);
    expect(await runCli(['service', subcommand, 'now'], io)).toBe(EXIT_FAILURE);
  });

  it('status says not installed and how to install', async () => {
    const { io, out } = rig(withDeps().service);
    expect(await runCli(['service', 'status'], io)).toBe(EXIT_OK);
    expect(out).toEqual([
      'Installed: no (this version: 2.0.0)',
      expect.stringContaining('service install --public-url'),
    ]);
  });

  it('status gives the version the running service reports, its ports and PUBLIC_URL', async () => {
    const rigged = withDeps(manifestWith());
    rigged.host.state.running = true;
    const { io, out } = rig(rigged.service);
    expect(await runCli(['service', 'status'], io)).toBe(EXIT_OK);
    expect(out).toEqual([
      'Installed: yes (systemd, patty.service)',
      'Running: yes',
      `Versions: service ${RUNNING_VERSION} · this 2.0.0`,
      'Main port 3000 (this computer: http://127.0.0.1:3000/ui) · proxy listener 51738, published as https://patty.tailnet.ts.net/mcp',
      'Nothing to fix.',
    ]);
  });

  it('status asks the running service on its proxy port', async () => {
    const asked: number[] = [];
    const rigged = withDeps(manifestWith(), {
      runningVersion: async (manifest) => (asked.push(manifest.proxyPort), RUNNING_VERSION),
    });
    rigged.host.state.running = true;
    await runCli(['service', 'status'], rig(rigged.service).io);
    expect(asked).toEqual([51738]);
  });

  it('status says the version is unknown when the running service does not answer', async () => {
    const rigged = withDeps(manifestWith(), { runningVersion: async () => undefined });
    rigged.host.state.running = true;
    const { io, out } = rig(rigged.service);
    await runCli(['service', 'status'], io);
    expect(out).toContain(`Versions: service ${VERSION_UNKNOWN} · this 2.0.0`);
  });

  it('status says a waiting service needs nothing, naming the version it left', async () => {
    const rigged = withDeps(manifestWith(), { runningVersion: async () => undefined }, { waiting: '1.9.0' });
    rigged.host.state.running = true;
    const { io, out } = rig(rigged.service);
    expect(await runCli(['service', 'status'], io)).toBe(EXIT_OK);
    expect(out).toContain('Versions: service 1.9.0 · this 2.0.0');
    expect(out.at(-1)).toContain(SERVICE_WAITING_SENTENCE);
  });

  it('status says how to fix a service that is not running', async () => {
    const { io, out } = rig(withDeps(manifestWith()).service);
    await runCli(['service', 'status'], io);
    expect(out).toContain('Running: no');
    expect(out).toContain(`Versions: service ${VERSION_UNKNOWN} · this 2.0.0`);
    expect(out.at(-1)).toContain('installed but not running');
    expect(out.at(-1)).toContain(SERVICE_REINSTALL_STEP);
  });

  it('reports a step the OS refused, with its reason', async () => {
    const running = fakeHost(['stop']);
    running.state.running = true;
    const { io, errors } = rig(withDeps(manifestWith(), { host: running.host }).service);
    expect(await runCli(['service', 'remove'], io)).toBe(EXIT_FAILURE);
    expect(errors.join('\n')).toContain('stop failed');
  });

  it('install refuses the main port as the proxy port', async () => {
    const { io, errors } = rig(withDeps().service);
    expect(await runCli(['service', 'install', '--public-url', PUBLIC_URL, '--proxy-port', '3000'], io)).toBe(
      EXIT_FAILURE,
    );
    expect(errors.join('\n')).toContain('port 3000 is the main port');
  });
});
