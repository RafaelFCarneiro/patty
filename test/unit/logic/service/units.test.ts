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
import {
  SERVICE_ENV_VAR,
  SERVICE_OUTDATED_EXIT_CODE,
  SERVICE_UNIT_NAME,
  ServicePlatform,
  type ServiceManifest,
} from '../../../../src/models/service.js';
import { manifestAt } from '../../fixtures/service.js';

const LOG = '/data/service/service.log';
const PLACES = { home: '/home/me', serviceDirectory: 'C:\\Users\\me\\.patty\\service', user: 'me' };
const manifestFor = (platform: ServicePlatform, overrides: Partial<ServiceManifest> = {}) =>
  manifestAt('2.0.0', { platform, unitName: SERVICE_UNIT_NAME[platform], ...overrides });

describe('environmentOf', () => {
  it('starts the pinned copy in http mode with the proxy listener, its database and its platform', () => {
    expect(environmentOf(manifestAt('2.0.0'))).toEqual({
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
    expect(environmentOf(manifestAt('2.0.0')).TRUST_PROXY).toBe(DEFAULT_PROXY_TRUST);
  });

  it('carries the key file only when the person agreed to one', () => {
    expect(environmentOf(manifestAt('2.0.0', { keyFile: '/home/me/.patty-key' }))).toMatchObject({
      PATTY_DB_KEY_FILE: '/home/me/.patty-key',
    });
  });
});

describe('launchdPlist', () => {
  const plist = launchdPlist(specOf(manifestFor(ServicePlatform.enum.launchd), LOG));

  it('runs the absolute Node path on the pinned entry, never npx or the PATH', () => {
    expect(plist).toContain(
      '<string>/usr/local/bin/node</string>\n    <string>/data/service/versions/2.0.0/dist/main.js</string>',
    );
    expect(plist).not.toMatch(/npx|@latest/);
  });

  it('restarts only after a failed exit, so the outdated clean exit ends it', () => {
    expect(SERVICE_OUTDATED_EXIT_CODE[ServicePlatform.enum.launchd]).toBe(0);
    expect(plist).toContain('<key>KeepAlive</key>\n  <dict>\n    <key>SuccessfulExit</key>\n    <false/>');
  });

  it('escapes XML in every value', () => {
    const escaped = launchdPlist(specOf(manifestAt('2.0.0', { dbPath: '/data/a&b<c>.db' }), LOG));
    expect(escaped).toContain('<string>/data/a&amp;b&lt;c&gt;.db</string>');
  });
});

describe('systemdFile', () => {
  const unit = systemdFile(specOf(manifestFor(ServicePlatform.enum.systemd), LOG));

  it('runs the absolute Node path on the pinned entry with the environment quoted', () => {
    expect(unit).toContain('ExecStart="/usr/local/bin/node" "/data/service/versions/2.0.0/dist/main.js"');
    expect(unit).toContain(`Environment="${SERVICE_ENV_VAR}=${ServicePlatform.enum.systemd}"`);
  });

  it('names the working directory unquoted, since systemd takes the rest of the line as the path', () => {
    expect(unit).toContain('WorkingDirectory=/data/service/versions/2.0.0\n');
  });

  it('keeps a literal % and $ in every value, which systemd would otherwise expand', () => {
    const odd = systemdFile(
      specOf(
        manifestFor(ServicePlatform.enum.systemd, {
          nodePath: '/opt/n$ode%u/bin/node',
          packageDir: '/data/100%/versions/2.0.0',
          entry: '/data/100%/versions/2.0.0/dist/$main.js',
          dbPath: '/data/100%h/$HOME.db',
        }),
        LOG,
      ),
    );
    expect(odd).toContain('ExecStart="/opt/n$$ode%%u/bin/node" "/data/100%%/versions/2.0.0/dist/$$main.js"');
    expect(odd).toContain('WorkingDirectory=/data/100%%/versions/2.0.0\n');
    expect(odd).toContain('Environment="DB_PATH=/data/100%%h/$HOME.db"');
  });

  it('restarts on failure except on the outdated exit code', () => {
    expect(unit).toContain('Restart=on-failure');
    expect(unit).toContain(`RestartPreventExitStatus=${SERVICE_OUTDATED_EXIT_CODE[ServicePlatform.enum.systemd]}`);
    expect(SERVICE_OUTDATED_EXIT_CODE[ServicePlatform.enum.systemd]).not.toBe(0);
  });

  it('starts with the person’s session', () => {
    expect(unit).toContain('WantedBy=default.target');
  });
});

describe('the Scheduled Task', () => {
  const spec = specOf(manifestFor(ServicePlatform.enum.task), LOG);

  it('sets the environment in cmd, then starts the absolute Node path on the pinned entry', () => {
    const line = taskCommandLine(spec);
    expect(line).toMatch(/^\/d \/s \/c "set "MCP_TRANSPORT=http" && /);
    expect(line).toContain(
      '"/usr/local/bin/node" "/data/service/versions/2.0.0/dist/main.js" >> "/data/service/service.log" 2>&1"',
    );
  });

  it('runs at this user’s logon, with least privilege, without a time limit', () => {
    const xml = scheduledTaskXml(spec, 'me');
    expect(xml).toContain('<LogonTrigger><Enabled>true</Enabled><UserId>me</UserId></LogonTrigger>');
    expect(xml).toContain('<RunLevel>LeastPrivilege</RunLevel>');
    expect(xml).toContain('<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>');
  });

  it('restarts only after a failure, a bounded number of times, so the outdated clean exit ends it', () => {
    expect(SERVICE_OUTDATED_EXIT_CODE[ServicePlatform.enum.task]).toBe(0);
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
    const unit = fileFor(platform, specOf(manifestFor(platform), LOG), PLACES);
    expect(unit.path).toBe(path);
    expect(unit.contents).toContain(marker);
  });
});

describe('quoting', () => {
  const awkward = manifestAt('2.0.0', { dbPath: '/data/my dir/a"b\\c.db', keyFile: '/home/me/key file' });

  it('quotes systemd values with spaces, quotes and backslashes', () => {
    const unit = systemdFile(specOf(awkward, LOG));
    expect(unit).toContain('Environment="DB_PATH=/data/my dir/a\\"b\\\\c.db"');
    expect(unit).toContain('Environment="PATTY_DB_KEY_FILE=/home/me/key file"');
  });

  it('carries the key file and the service marker into the LaunchAgent', () => {
    const plist = launchdPlist(specOf({ ...awkward, platform: ServicePlatform.enum.launchd }, LOG));
    expect(plist).toContain('<key>PATTY_DB_KEY_FILE</key>\n      <string>/home/me/key file</string>');
    expect(plist).toContain(`<key>${SERVICE_ENV_VAR}</key>\n      <string>${ServicePlatform.enum.launchd}</string>`);
    expect(plist).toContain('<string>/data/my dir/a&quot;b\\c.db</string>');
  });

  it('escapes the user in the task XML', () => {
    expect(scheduledTaskXml(specOf(awkward, LOG), 'A&B')).toContain('<UserId>A&amp;B</UserId>');
  });
});
