import { err, ok } from 'neverthrow';
import { describe, expect, it } from 'vitest';
import { runCli } from '../../../../../src/diplomat/cli/commands.js';
import { SERVICE_HELP } from '../../../../../src/diplomat/cli/commands/service.js';
import { EXIT_FAILURE, EXIT_OK, type CliIo } from '../../../../../src/diplomat/cli/io.js';
import {
  DEFAULT_SERVICE_PROXY_PORT,
  serviceErrors,
  SERVICE_INSTALL_COMMAND,
  ServicePlatform,
  type ServiceManifest,
} from '../../../../../src/models/service.js';
import { serviceErrorMessage } from '../../../../../src/diplomat/cli/service-messages.js';
import { DATABASE_STANDING, WINDOWS_EXPERIMENTAL } from '../../../../../src/diplomat/cli/service-output.js';
import type { ServiceDeps } from '../../../../../src/controllers/deps.js';
import { unusedDemo } from '../../../fixtures/demo.js';
import { unusedExporter, unusedImporter } from '../../../fixtures/exporter.js';
import { fakeHost, fakeStore, manifestAt, serviceDepsWith } from '../../../fixtures/service.js';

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

  it('explains the key file and lingering instead of choosing', async () => {
    const linger = rig(withDeps(null, { host: { ...fakeHost().host, platform: 'systemd' } }).service);
    expect(await runCli(['service', 'install', '--public-url', PUBLIC_URL], linger.io)).toBe(EXIT_FAILURE);
    expect(linger.errors.join('\n')).toContain('--linger or --no-linger');
    const key = rig(withDeps(null, { keychainHoldsKey: async () => false }).service);
    expect(await runCli(['service', 'install', '--public-url', PUBLIC_URL, '--no-linger'], key.io)).toBe(EXIT_FAILURE);
    expect(key.errors.join('\n')).toContain('key export --to <file>');
  });
});

describe('service update, remove and status', () => {
  it('updates to the latest version', async () => {
    const { io, out } = rig(withDeps(manifestAt('1.0.0')).service);
    expect(await runCli(['service', 'update'], io)).toBe(EXIT_OK);
    expect(out).toEqual(['The background service moved from 1.0.0 to 9.9.9 and started again.']);
  });

  it('restarts a service already on the latest version and says so', async () => {
    const { io, out } = rig(withDeps(manifestAt('9.9.9')).service);
    expect(await runCli(['service', 'update'], io)).toBe(EXIT_OK);
    expect(out).toEqual(['The background service is already on the latest version (9.9.9); it was restarted.']);
  });

  it('refuses when the latest published version is older, naming both', async () => {
    const { io, errors } = rig(withDeps(manifestAt('3.0.0'), {}, { latest: '2.0.0' }).service);
    expect(await runCli(['service', 'update'], io)).toBe(EXIT_FAILURE);
    expect(errors.join('\n')).toContain('3.0.0');
    expect(errors.join('\n')).toContain('2.0.0');
  });

  it('removes it, naming the version, and says the database and key stay', async () => {
    const { io, out } = rig(withDeps(manifestAt('1.0.0')).service);
    expect(await runCli(['service', 'remove'], io)).toBe(EXIT_OK);
    expect(out).toEqual([
      'The background service (1.0.0) is stopped and removed. The database and its key are untouched.',
    ]);
  });

  it('removes a service whose manifest is unreadable', async () => {
    const { io, out } = rig(withDeps(null, {}, { unreadable: 'not JSON' }).service);
    expect(await runCli(['service', 'remove'], io)).toBe(EXIT_OK);
    expect(out).toEqual(['The background service is stopped and removed. The database and its key are untouched.']);
  });

  it('status says the database is unknown when it cannot be read from here, never in step', async () => {
    const { io, out } = rig(withDeps(manifestAt('1.0.0'), { databaseAppliedMigration: async () => undefined }).service);
    expect(await runCli(['service', 'status'], io)).toBe(EXIT_OK);
    expect(out.join('\n')).toContain(`database ${DATABASE_STANDING.unknown}`);
    expect(out.join('\n')).not.toContain(DATABASE_STANDING.inStep);
  });

  it('status reports an unreadable manifest with its reason and the fix', async () => {
    const { io, out } = rig(withDeps(null, {}, { unreadable: 'not JSON' }).service);
    expect(await runCli(['service', 'status'], io)).toBe(EXIT_OK);
    expect(out[0]).toBe('Installed: yes, manifest unreadable (not JSON)');
    expect(out.at(-1)).toContain('remove');
  });

  it.each(['update', 'remove'])('%s says nothing is installed, with the whole install command', async (subcommand) => {
    const { io, errors } = rig(withDeps().service);
    expect(await runCli(['service', subcommand], io)).toBe(EXIT_FAILURE);
    expect(errors.join('\n')).toContain('no background service is installed');
    expect(errors.join('\n')).toContain(SERVICE_INSTALL_COMMAND);
  });

  it.each(['update', 'remove', 'status'])('%s takes no arguments', async (subcommand) => {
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

  it('status says a running, current service needs nothing', async () => {
    const rigged = withDeps(manifestAt('2.0.0'));
    rigged.host.state.running = true;
    const { io, out } = rig(rigged.service);
    expect(await runCli(['service', 'status'], io)).toBe(EXIT_OK);
    expect(out).toContain('Running: yes');
    expect(out).toContain('Versions: service 2.0.0 · this 2.0.0 · database in step');
    expect(out.at(-1)).toBe('Nothing to fix.');
  });

  it('status says how to start a service that is not running', async () => {
    const { io, out } = rig(withDeps(manifestAt('2.0.0')).service);
    await runCli(['service', 'status'], io);
    expect(out.at(-1)).toContain('installed but not running');
  });

  it('reports a step the OS refused, with its reason', async () => {
    const running = fakeHost(['stop']);
    running.state.running = true;
    const { io, errors } = rig(withDeps(manifestAt('1.0.0'), { host: running.host }).service);
    expect(await runCli(['service', 'update'], io)).toBe(EXIT_FAILURE);
    expect(errors.join('\n')).toContain('stop failed');
  });

  it('install refuses the main port as the proxy port', async () => {
    const { io, errors } = rig(withDeps().service);
    expect(await runCli(['service', 'install', '--public-url', PUBLIC_URL, '--proxy-port', '3000'], io)).toBe(
      EXIT_FAILURE,
    );
    expect(errors.join('\n')).toContain('port 3000 is the main port');
  });

  it('status gives versions, ports, PUBLIC_URL and the fix for a service older than its database', async () => {
    const { io, out } = rig(withDeps(manifestAt('1.0.0'), { databaseAppliedMigration: async () => 200 }).service);
    expect(await runCli(['service', 'status'], io)).toBe(EXIT_OK);
    expect(out).toEqual([
      'Installed: yes (systemd, patty.service)',
      'Running: no',
      'Versions: service 1.0.0 · this 2.0.0 · database newer than the service',
      'Main port 3000 (this computer: http://127.0.0.1:3000/ui) · proxy listener 51738, published as https://patty.tailnet.ts.net/mcp',
      expect.stringContaining('service update'),
    ]);
  });
});
