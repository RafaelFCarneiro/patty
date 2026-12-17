import { describe, expect, it } from 'vitest';
import { startupExitOf } from '../../../src/composition/startup-exit.js';
import { serviceOutdatedMessage } from '../../../src/diplomat/cli/service-messages.js';
import { databaseErrors } from '../../../src/models/database.js';
import { demoNotReady } from '../../../src/models/demo/core.js';
import { SERVICE_OUTDATED_EXIT_CODE, ServicePlatform } from '../../../src/models/service.js';
import { EXIT_FAILURE, startupRefusalMessage } from '../../../src/models/startup.js';

const AHEAD = databaseErrors.ahead('3.0.0');

describe('startupExitOf', () => {
  it.each(ServicePlatform.options)(
    'ends a %s service older than its database with the code its unit does not restart on',
    (platform) => {
      expect(startupExitOf(AHEAD, platform, '2.0.0')).toEqual({
        code: SERVICE_OUTDATED_EXIT_CODE[platform],
        message: serviceOutdatedMessage('2.0.0'),
      });
    },
  );

  it('never ends an outdated service with the failure code its unit restarts on', () => {
    expect(SERVICE_OUTDATED_EXIT_CODE[ServicePlatform.enum.systemd]).not.toBe(EXIT_FAILURE);
  });

  it('tells the service to update, never to retry', () => {
    expect(serviceOutdatedMessage('2.0.0')).toContain('service update');
  });

  it('keeps any other start older than its database a plain failure', () => {
    expect(startupExitOf(AHEAD, undefined, '2.0.0')).toEqual({
      code: EXIT_FAILURE,
      message: startupRefusalMessage(AHEAD),
    });
  });

  it('keeps a service’s other refusals plain failures', () => {
    const refusal = demoNotReady('/tmp/demo.db');
    expect(startupExitOf(refusal, ServicePlatform.enum.launchd, '2.0.0').code).toBe(EXIT_FAILURE);
  });
});
