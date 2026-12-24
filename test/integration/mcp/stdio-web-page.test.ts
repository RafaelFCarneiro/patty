import { mkdtempSync, rmSync } from 'node:fs';
import { connect, createServer, type AddressInfo, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { LOOPBACK_HOST } from '../../../src/common/net.js';
import { TAG_ENTITY_TAG } from '../../../src/models/tag.js';
import { WEB_PAGES } from '../../../src/models/web-page.js';
import { callTool, waitForStderr } from './helpers.js';

/** The real binary, with a port another program holds: what it says, and what happens when the port is freed. */
const KEY = 'b7'.repeat(32);
const ENTRY = 'src/main.ts';
const PRELOADS = ['--import', 'tsx', '--import', './test/integration/fixtures/short-port-retry.ts'];
const WAITING_LINE = /HTTP sidecar waiting/g;
const UP_LINE = /HTTP sidecar up/g;

type Running = { client: Client; stderr: () => string; protocolErrors: Error[] };
type Status = { locale: string; webPage: { state: string; message?: string } };

let dir = '';
let clients: Client[] = [];
let holders: Server[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'patty-web-page-'));
});

afterEach(async () => {
  await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
  await Promise.all(holders.map(release));
  clients = [];
  holders = [];
  rmSync(dir, { recursive: true, force: true });
});

const holdPort = async (): Promise<{ port: number; holder: Server }> => {
  const holder = createServer();
  await new Promise<void>((resolve) => holder.listen(0, LOOPBACK_HOST, resolve));
  holders.push(holder);
  return { port: (holder.address() as AddressInfo).port, holder };
};

const release = (holder: Server): Promise<void> => new Promise((resolve) => holder.close(() => resolve()));

const isListeningOn = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const probe = connect(port, LOOPBACK_HOST);
    probe.once('connect', () => (probe.destroy(), resolve(true)));
    probe.once('error', () => resolve(false));
  });

const start = async (port: number, env: Record<string, string> = {}): Promise<Running> => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [...PRELOADS, ENTRY],
    stderr: 'pipe',
    env: {
      ...process.env,
      MCP_TRANSPORT: 'stdio',
      PATTY_HTTP: 'true',
      PATTY_AUTH: 'disabled',
      PORT: String(port),
      DB_PATH: join(dir, 'patty.db'),
      PATTY_DB_KEY: KEY,
      ...env,
    },
  });
  let captured = '';
  transport.stderr?.on('data', (chunk: Buffer) => void (captured += chunk.toString()));
  const client = new Client({ name: 'patty-web-page-vitest', version: '1.0.0' });
  const protocolErrors: Error[] = [];
  client.onerror = (error) => void protocolErrors.push(error);
  clients.push(client);
  await client.connect(transport);
  return { client, stderr: () => captured, protocolErrors };
};

const statusOf = async ({ client }: Running): Promise<Status> =>
  (await callTool(client, { name: 'get_status' })) as Status;

const linesOf = (running: Running, line: RegExp): number => running.stderr().match(line)?.length ?? 0;

/** Reads the live-update stream until `text` shows up. */
const readUntil = async (reader: ReadableStreamDefaultReader<Uint8Array>, text: string): Promise<string> => {
  const decoder = new TextDecoder();
  let buffer = '';
  while (!buffer.includes(text)) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
  }
  return buffer;
};

describe('a stdio PATTY whose port is held at startup', () => {
  it('says it is waiting, opens the page when the port is free, and updates it live', async () => {
    const { port, holder } = await holdPort();
    const running = await start(port);

    await vi.waitFor(async () => expect((await statusOf(running)).webPage).toEqual(WEB_PAGES.port_in_use), 10_000);
    await release(holder);
    await waitForStderr(() => running.stderr(), /HTTP sidecar up/);
    expect((await statusOf(running)).webPage).toEqual({ state: 'open' });

    const stream = new AbortController();
    const events = await fetch(`http://${LOOPBACK_HOST}:${port}/ui/events`, { signal: stream.signal });
    await callTool(running.client, { name: 'create_tag', args: { name: 'late' } });
    expect(await readUntil(events.body!.getReader(), TAG_ENTITY_TAG)).toContain(TAG_ENTITY_TAG);
    stream.abort();

    expect(linesOf(running, WAITING_LINE)).toBe(1);
    expect(linesOf(running, UP_LINE)).toBe(1);
    expect(running.protocolErrors).toEqual([]);
  });

  it('takes over from another PATTY on the same database, with the language it changed meanwhile', async () => {
    const free = await holdPort();
    await release(free.holder);
    const first = await start(free.port);
    await waitForStderr(() => first.stderr(), /HTTP sidecar up/);
    const second = await start(free.port);
    await waitForStderr(() => second.stderr(), /HTTP sidecar waiting/);
    expect((await statusOf(second)).locale).toBe('en');

    await callTool(first.client, { name: 'set_locale', args: { locale: 'pt', source: 'explicit' } });
    await first.client.close();
    await waitForStderr(() => second.stderr(), /HTTP sidecar up/);

    await vi.waitFor(async () => expect(await statusOf(second)).toMatchObject({ locale: 'pt' }), 10_000);
    expect((await statusOf(second)).webPage.state).toBe('open');
  });

  it('exits when the client leaves, without ever taking the port', async () => {
    const { port, holder } = await holdPort();
    const running = await start(port);
    await waitForStderr(() => running.stderr(), /HTTP sidecar waiting/);

    const leftAt = Date.now();
    // The SDK ends stdin and only kills the process after two seconds without an exit.
    await running.client.close();
    expect(Date.now() - leftAt).toBeLessThan(1900);
    await release(holder);

    expect(await isListeningOn(port)).toBe(false);
  });
});

describe('a stdio PATTY with the web page turned off', () => {
  it('reports it off', async () => {
    const running = await start(0, { PATTY_HTTP: 'false' });

    expect((await statusOf(running)).webPage).toEqual(WEB_PAGES.turned_off);
  });
});
