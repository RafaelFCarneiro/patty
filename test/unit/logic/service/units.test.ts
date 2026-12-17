import { describe, expect, it } from 'vitest';
import {
  environmentOf,
  fileFor,
  launchdPlist,
  scheduledTaskXml,
  specOf,
  systemdFile,
  taskCommandLine,
} from '../../../../src/logic/service/units.js';
import { McpTransport } from '../../../../src/models/transport.js';
import { DEFAULT_PROXY_TRUST, PROXY_PORT_ENV_VAR } from '../../../../src/models/proxy-listener.js';
import { LOOPBACK_HOST } from '../../../../src/common/net.js';
import { PACKAGE_SPEC } from '../../../../src/models/package.js';
import {
  SERVICE_ENV_VAR,
  SERVICE_UNIT_NAME,
  SERVICE_UPDATE_CHECK_ENV_VAR,
  ServicePlatform,
  ServiceUpdateCheck,
  type ServiceManifest,
  type ServiceRunner,
} from '../../../../src/models/service.js';
import { manifestWith, NODE_PATH, NPX_CLI } from '../../fixtures/service.js';

const LOG = '/data/service/service.log';
const PLACES = { home: '/home/me', serviceDirectory: '/data/service', user: 'me' };
const WINDOWS_PLACES = { home: 'C:\\Users\\me', serviceDirectory: 'C:\\Users\\me\\.patty\\service', user: 'me' };
const RUNNER: ServiceRunner = { nodePath: NODE_PATH, npxCli: NPX_CLI, updateCheck: ServiceUpdateCheck.enum.on };
const WINDOWS_RUNNER: ServiceRunner = {
  nodePath: 'C:\\Program Files\\nodejs\\node.exe',
  npxCli: 'C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npx-cli.js',
  updateCheck: ServiceUpdateCheck.enum.on,
};
const specFor = (manifest: ServiceManifest, runner: ServiceRunner = RUNNER) => specOf(manifest, runner, PLACES, LOG);
const manifestFor = (platform: ServicePlatform, overrides: Partial<ServiceManifest> = {}) =>
  manifestWith({ platform, unitName: SERVICE_UNIT_NAME[platform], ...overrides });

describe('environmentOf', () => {
  it('starts the service in http mode with the proxy listener, its database and its platform', () => {
    expect(environmentOf(manifestWith())).toEqual({
      MCP_TRANSPORT: McpTransport.enum.http,
      HOST: LOOPBACK_HOST,
      PORT: '3000',
      [PROXY_PORT_ENV_VAR]: '51738',
      PUBLIC_URL: 'https://patty.tailnet.ts.net',
      TRUST_PROXY: DEFAULT_PROXY_TRUST,
      DB_PATH: '/data/patty.db',
      [SERVICE_ENV_VAR]: ServicePlatform.enum.systemd,
    });
  });

  it('sets the proxy listener’s loopback trust, whatever TRUST_PROXY the service manager holds', () => {
    expect(environmentOf(manifestWith()).TRUST_PROXY).toBe(DEFAULT_PROXY_TRUST);
  });

  it('carries the key file only when the person agreed to one', () => {
    expect(environmentOf(manifestWith({ keyFile: '/home/me/.patty-key' }))).toMatchObject({
      PATTY_DB_KEY_FILE: '/home/me/.patty-key',
    });
  });
});

describe('launchdPlist', () => {
  const plist = launchdPlist(specFor(manifestFor(ServicePlatform.enum.launchd)));

  it('runs this Node on the npx beside it, with npm’s latest, both paths absolute', () => {
    expect(plist).toContain(
      `<string>${NODE_PATH}</string>\n    <string>${NPX_CLI}</string>\n    <string>-y</string>\n` +
        `    <string>${PACKAGE_SPEC}</string>`,
    );
  });

  it('restarts after a failed exit, the restart code included, and runs in the service folder', () => {
    expect(plist).toContain('<key>KeepAlive</key>\n  <dict>\n    <key>SuccessfulExit</key>\n    <false/>');
    expect(plist).toContain('<key>WorkingDirectory</key>\n  <string>/data/service</string>');
  });

  it('carries the npm check switch and the PATH with this Node first', () => {
    expect(plist).toMatch(
      new RegExp(`<key>${SERVICE_UPDATE_CHECK_ENV_VAR}</key>\\s*<string>${ServiceUpdateCheck.enum.on}</string>`),
    );
    expect(plist).toMatch(/<key>PATH<\/key>\s*<string>\/usr\/local\/bin:\/usr\/bin:\/bin<\/string>/);
    const off = launchdPlist(
      specFor(manifestFor(ServicePlatform.enum.launchd), { ...RUNNER, updateCheck: ServiceUpdateCheck.enum.off }),
    );
    expect(off).toMatch(
      new RegExp(`<key>${SERVICE_UPDATE_CHECK_ENV_VAR}</key>\\s*<string>${ServiceUpdateCheck.enum.off}</string>`),
    );
  });

  it('escapes XML in every value', () => {
    const escaped = launchdPlist(specFor(manifestWith({ dbPath: '/data/a&b<c>.db' })));
    expect(escaped).toContain('<string>/data/a&amp;b&lt;c&gt;.db</string>');
  });
});

describe('systemdFile', () => {
  const unit = systemdFile(specFor(manifestFor(ServicePlatform.enum.systemd)));

  it('runs this Node on the npx beside it, with npm’s latest and the environment quoted', () => {
    expect(unit).toContain(`ExecStart="${NODE_PATH}" "${NPX_CLI}" "-y" "${PACKAGE_SPEC}"`);
    expect(unit).toContain(`Environment="${SERVICE_ENV_VAR}=${ServicePlatform.enum.systemd}"`);
  });

  it('finds only this Node and the system shell on PATH', () => {
    expect(unit).toContain('Environment="PATH=/usr/local/bin:/usr/bin:/bin"');
  });

  it('carries the npm check switch', () => {
    expect(unit).toContain(`Environment="${SERVICE_UPDATE_CHECK_ENV_VAR}=${ServiceUpdateCheck.enum.on}"`);
    const off = systemdFile(
      specFor(manifestFor(ServicePlatform.enum.systemd), { ...RUNNER, updateCheck: ServiceUpdateCheck.enum.off }),
    );
    expect(off).toContain(`Environment="${SERVICE_UPDATE_CHECK_ENV_VAR}=${ServiceUpdateCheck.enum.off}"`);
  });

  it('names the working directory unquoted, since systemd takes the rest of the line as the path', () => {
    expect(unit).toContain('WorkingDirectory=/data/service\n');
  });

  it('keeps a literal % and $ in every value, which systemd would otherwise expand', () => {
    const odd = systemdFile(
      specOf(
        manifestFor(ServicePlatform.enum.systemd, { dbPath: '/data/100%h/$HOME.db' }),
        { ...RUNNER, nodePath: '/opt/n$ode%u/bin/node', npxCli: '/opt/100%/npm/bin/$npx-cli.js' },
        { ...PLACES, serviceDirectory: '/data/100%/service' },
        LOG,
      ),
    );
    expect(odd).toContain('ExecStart="/opt/n$$ode%%u/bin/node" "/opt/100%%/npm/bin/$$npx-cli.js"');
    expect(odd).toContain('WorkingDirectory=/data/100%%/service\n');
    expect(odd).toContain('Environment="DB_PATH=/data/100%%h/$HOME.db"');
  });

  it('restarts on any failure, the restart code included, after a delay', () => {
    expect(unit).toContain('Restart=on-failure');
    expect(unit).toContain('RestartSec=5');
    expect(unit).not.toContain('RestartPreventExitStatus');
  });

  it('starts with the person’s session', () => {
    expect(unit).toContain('WantedBy=default.target');
  });
});

describe('the Scheduled Task', () => {
  const spec = specOf(manifestFor(ServicePlatform.enum.task), WINDOWS_RUNNER, WINDOWS_PLACES, LOG);

  it('sets the environment in cmd, then starts this Node on the npx beside it with npm’s latest', () => {
    const line = taskCommandLine(spec);
    expect(line).toMatch(/^\/d \/s \/c "set "MCP_TRANSPORT=http" && /);
    expect(line).toContain(
      `"${WINDOWS_RUNNER.nodePath}" "${WINDOWS_RUNNER.npxCli}" "-y" "${PACKAGE_SPEC}" >> "${LOG}" 2>&1"`,
    );
  });

  it('carries the npm check switch', () => {
    expect(taskCommandLine(spec)).toContain(`set "${SERVICE_UPDATE_CHECK_ENV_VAR}=${ServiceUpdateCheck.enum.on}"`);
    const off = specOf(
      manifestFor(ServicePlatform.enum.task),
      { ...WINDOWS_RUNNER, updateCheck: ServiceUpdateCheck.enum.off },
      WINDOWS_PLACES,
      LOG,
    );
    expect(taskCommandLine(off)).toContain(`set "${SERVICE_UPDATE_CHECK_ENV_VAR}=${ServiceUpdateCheck.enum.off}"`);
  });

  it('puts this Node first on Windows’ own PATH', () => {
    expect(taskCommandLine(spec)).toContain('set "PATH=C:\\Program Files\\nodejs;%PATH%"');
  });

  it('runs at this user’s logon, with least privilege, without a time limit', () => {
    const xml = scheduledTaskXml(spec, 'me');
    expect(xml).toContain('<LogonTrigger><Enabled>true</Enabled><UserId>me</UserId></LogonTrigger>');
    expect(xml).toContain('<RunLevel>LeastPrivilege</RunLevel>');
    expect(xml).toContain('<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>');
  });

  it('restarts a task that failed to start, a bounded number of times', () => {
    expect(scheduledTaskXml(spec, 'me')).toContain(
      '<RestartOnFailure><Interval>PT1M</Interval><Count>3</Count></RestartOnFailure>',
    );
  });
});

describe('fileFor', () => {
  it.each([
    [ServicePlatform.enum.launchd, '/home/me/Library/LaunchAgents/dev.rfc0.patty.plist', '<plist'],
    [ServicePlatform.enum.systemd, '/home/me/.config/systemd/user/patty.service', '[Service]'],
    [ServicePlatform.enum.task, 'C:\\Users\\me\\.patty\\service\\PATTY.xml', '<Task'],
  ])('puts the %s unit where that platform reads it', (platform, path, marker) => {
    const places = platform === ServicePlatform.enum.task ? WINDOWS_PLACES : PLACES;
    const unit = fileFor(platform, specOf(manifestFor(platform), RUNNER, places, LOG), places);
    expect(unit.path).toBe(path);
    expect(unit.contents).toContain(marker);
  });
});

describe('quoting', () => {
  const awkward = manifestWith({ dbPath: '/data/my dir/a"b\\c.db', keyFile: '/home/me/key file' });

  it('quotes systemd values with spaces, quotes and backslashes', () => {
    const unit = systemdFile(specFor(awkward));
    expect(unit).toContain('Environment="DB_PATH=/data/my dir/a\\"b\\\\c.db"');
    expect(unit).toContain('Environment="PATTY_DB_KEY_FILE=/home/me/key file"');
  });

  it('carries the key file and the service marker into the LaunchAgent', () => {
    const plist = launchdPlist(specFor({ ...awkward, platform: ServicePlatform.enum.launchd }));
    expect(plist).toContain('<key>PATTY_DB_KEY_FILE</key>\n      <string>/home/me/key file</string>');
    expect(plist).toContain(`<key>${SERVICE_ENV_VAR}</key>\n      <string>${ServicePlatform.enum.launchd}</string>`);
    expect(plist).toContain('<string>/data/my dir/a&quot;b\\c.db</string>');
  });

  it('escapes the user in the task XML', () => {
    expect(scheduledTaskXml(specFor(awkward), 'A&B')).toContain('<UserId>A&amp;B</UserId>');
  });
});
