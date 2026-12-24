import { describe, expect, it } from 'vitest';
import { getHealth, getStatus } from '../../../src/controllers/status.js';
import type { Deps } from '../../../src/controllers/deps.js';
import { InstanceKind } from '../../../src/models/instance.js';
import { Locale } from '../../../src/models/locale.js';
import { WebPageStanding, WebPageState } from '../../../src/models/web-page.js';

const depsWith = (
  reachable: boolean,
  kind: () => Promise<InstanceKind> = async () => InstanceKind.enum.standard,
): Deps =>
  ({
    health: { reachable: async () => reachable },
    instance: { kind },
    locale: async () => Locale.enum.en,
  }) as unknown as Deps;

describe('getHealth — the one public probe', () => {
  it('reports db ok when the database answers', async () => {
    expect(await getHealth(depsWith(true), '2.0.0')).toEqual({ status: 'ok', db: 'ok', version: '2.0.0' });
  });

  it('stays alive but reports db error when the database is unreachable', async () => {
    expect(await getHealth(depsWith(false), '2.0.0')).toEqual({ status: 'ok', db: 'error', version: '2.0.0' });
  });

  it('exposes nothing but liveness, the database state and the version', async () => {
    expect(Object.keys(await getHealth(depsWith(true), '2.0.0')).sort()).toEqual(['db', 'status', 'version']);
  });
});

const pageAt = (standing: WebPageStanding) => ({ webPage: () => standing });
const OPEN = pageAt(WebPageStanding.enum.open);

describe('getStatus', () => {
  it("shares the health probe's database check", async () => {
    expect((await getStatus(depsWith(false), OPEN, '1.2.3')).db).toBe('error');
    expect((await getStatus(depsWith(true), OPEN, '1.2.3')).db).toBe('ok');
  });

  it('says an open web page is open, with no sentence', async () => {
    expect((await getStatus(depsWith(true), OPEN, '1.2.3')).webPage).toEqual({ state: 'open' });
  });

  it.each([
    [WebPageStanding.enum.opening, WebPageState.enum.waiting, /opening its web page/],
    [WebPageStanding.enum.port_in_use, WebPageState.enum.waiting, /Another program has the port.*another PATTY/],
    [WebPageStanding.enum.turned_off, WebPageState.enum.off, /turned off/],
    [WebPageStanding.enum.background_service, WebPageState.enum.off, /background service/],
    [WebPageStanding.enum.failed, WebPageState.enum.off, /reason is in PATTY's log/],
  ])('explains %s as %s, naming no address or port number', async (standing, state, sentence) => {
    const { webPage } = await getStatus(depsWith(true), pageAt(standing), '1.2.3');

    expect(webPage.state).toBe(state);
    expect(webPage.message).toMatch(sentence);
    expect(webPage.message).not.toMatch(/\d|http|localhost/);
  });

  it('reads the standing when asked, not once', async () => {
    let standing: WebPageStanding = WebPageStanding.enum.port_in_use;
    const tenancy = { webPage: () => standing };
    const waiting = await getStatus(depsWith(true), tenancy, '1.2.3');
    standing = WebPageStanding.enum.open;

    expect(waiting.webPage.state).toBe('waiting');
    expect((await getStatus(depsWith(true), tenancy, '1.2.3')).webPage.state).toBe('open');
  });

  it('reports demo: true when the database is marked a demo', async () => {
    expect(
      (
        await getStatus(
          depsWith(true, async () => InstanceKind.enum.demo),
          OPEN,
          '1.2.3',
        )
      ).demo,
    ).toBe(true);
  });

  it('reports demo: false for a standard database', async () => {
    expect((await getStatus(depsWith(true), OPEN, '1.2.3')).demo).toBe(false);
  });

  it('still answers, as not-demo, when the marker cannot be read', async () => {
    const unreadable = async (): Promise<InstanceKind> => {
      throw new Error('db down');
    };
    expect((await getStatus(depsWith(false, unreadable), OPEN, '1.2.3')).demo).toBe(false);
  });
});
