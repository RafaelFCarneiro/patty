import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { HEALTH_PATH } from '../../../../src/diplomat/http/auth-paths.js';
import { reportedVersion } from '../../../../src/diplomat/service/health.js';

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

/** A loopback server that answers every request with this status and body, and records the paths it was asked. */
const answering = async (status: number, body: string) => {
  const paths: string[] = [];
  const server = createServer((req, res) => {
    paths.push(req.url ?? '');
    res.writeHead(status, { 'content-type': 'application/json' }).end(body);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: (server.address() as AddressInfo).port, paths };
};

describe('the version a running service reports', () => {
  it('is read from its health route', async () => {
    const { port, paths } = await answering(200, JSON.stringify({ status: 'ok', version: '2.1.0' }));
    expect(await reportedVersion(port)).toBe('2.1.0');
    expect(paths).toEqual([HEALTH_PATH]);
  });

  it.each([
    ['an error status', 503, JSON.stringify({ version: '2.1.0' })],
    ['no version', 200, JSON.stringify({ status: 'ok' })],
    ['a version that is not one', 200, JSON.stringify({ version: 'latest' })],
    ['a body that is not JSON', 200, 'up'],
  ])('is unknown on %s', async (_name, status, body) => {
    const { port } = await answering(status, body);
    expect(await reportedVersion(port)).toBeUndefined();
  });

  it('is unknown when nothing listens', async () => {
    const { port } = await answering(200, '{}');
    await new Promise((resolve) => servers.pop()!.close(resolve));
    expect(await reportedVersion(port)).toBeUndefined();
  });
});
