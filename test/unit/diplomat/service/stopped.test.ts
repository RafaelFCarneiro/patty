import { createServer, type Server } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { LOOPBACK_HOST } from '../../../../src/common/net.js';
import { waitForPortFree, waitUntilStopped } from '../../../../src/diplomat/service/stopped.js';
import { portStillHeldReason, stillRunningReason } from '../../../../src/models/service.js';

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

const holdPort = (): Promise<{ server: Server; port: number }> =>
  new Promise((resolve) => {
    const server = createServer();
    servers.push(server);
    server.listen(0, LOOPBACK_HOST, () => {
      const address = server.address();
      resolve({ server, port: typeof address === 'object' && address !== null ? address.port : 0 });
    });
  });

describe('waitUntilStopped', () => {
  it('waits while the platform says running, and fails once the wait is spent', async () => {
    const answers = [true, true, false];
    const settled = await waitUntilStopped(async () => ({ running: answers.shift() ?? false }), 1000, 1);
    expect(settled.isOk()).toBe(true);
    expect(answers).toEqual([]);
    const stuck = await waitUntilStopped(async () => ({ running: true }), 20, 5);
    expect(stuck._unsafeUnwrapErr()).toBe(stillRunningReason(20));
  });
});

describe('waitForPortFree', () => {
  it('fails when the stopped service still holds its port for the whole wait', async () => {
    const { port } = await holdPort();
    expect((await waitForPortFree(port, 30, 5))._unsafeUnwrapErr()).toBe(portStillHeldReason(port, 30));
  });

  it('returns once the port is let go within the wait', async () => {
    const { server, port } = await holdPort();
    setTimeout(() => server.close(), 30);
    expect((await waitForPortFree(port, 2000, 5)).isOk()).toBe(true);
  });

  it('returns at once for a port nothing holds', async () => {
    const { server, port } = await holdPort();
    await new Promise((resolve) => server.close(resolve));
    expect((await waitForPortFree(port, 0, 5)).isOk()).toBe(true);
  });
});
