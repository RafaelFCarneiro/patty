import { describe, expect, it } from 'vitest';
import { startupExitOf } from '../../../src/composition/startup-exit.js';
import { serviceRestartMessage } from '../../../src/diplomat/cli/service-messages.js';
import { databaseErrors } from '../../../src/models/database.js';
import { demoNotReady } from '../../../src/models/demo/core.js';
import { SERVICE_RESTART_EXIT_CODE, ServicePlatform, ServiceRestartReason } from '../../../src/models/service.js';
import { EXIT_FAILURE, startupRefusalMessage } from '../../../src/models/startup.js';

const AHEAD = databaseErrors.ahead('3.0.0');

describe('startupExitOf', () => {
  it.each(ServicePlatform.options)(
    'ends a %s service older than its database with the restart code, so npx brings a newer one',
    (platform) => {
      expect(startupExitOf(AHEAD, platform, '2.0.0')).toEqual({
        code: SERVICE_RESTART_EXIT_CODE,
        message: serviceRestartMessage(ServiceRestartReason.enum.database_ahead, '2.0.0'),
      });
    },
  );

  it('restarts with a code of its own, a failure every unit restarts on', () => {
    expect(SERVICE_RESTART_EXIT_CODE).not.toBe(EXIT_FAILURE);
    expect(SERVICE_RESTART_EXIT_CODE).not.toBe(0);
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
