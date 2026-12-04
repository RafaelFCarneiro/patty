import { describe, expect, it } from 'vitest';
import { ACCOUNT_ENTITY_TAG } from '../../../src/models/account.js';
import { CATEGORY_ENTITY_TAG } from '../../../src/models/category.js';
import { CURRENCY_RATE_ENTITY_TAG } from '../../../src/models/currency-rate.js';
import { ASSET_PRICE_ENTITY_TAG } from '../../../src/models/investment/asset.js';
import { INVESTMENT_EVENT_ENTITY_TAG } from '../../../src/models/investment/core.js';
import { USER_SETTINGS_ENTITY_TAG } from '../../../src/models/locale.js';
import { TAG_ENTITY_TAG } from '../../../src/models/tag.js';
import { TRANSACTION_ENTITY_TAG } from '../../../src/models/transaction.js';
import { loadFragment } from './fragment-sandbox.js';

// accounts.html reads /api/accounts/balances, where holdings are valued from prices and positions, and shows the
// converted net worth, which moves with the stored rates and the base currency.
const ACCOUNTS_PATH = '/api/accounts';
const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Listener = (event: unknown) => void;

// A page loaded against a fetch that records what it asks for and never answers, keeping its document listeners.
const loadRecording = () => {
  const fragment = loadFragment('accounts', { locale: 'en-US' });
  const requested: string[] = [];
  const listeners: { type: string; listener: Listener }[] = [];
  fragment.sandbox.fetch = (url: string) => (requested.push(url), new Promise(() => {}));
  fragment.document.addEventListener = (type: string, listener: Listener) => void listeners.push({ type, listener });
  fragment.document.removeEventListener = (type: string, listener: Listener) =>
    void listeners.splice(
      listeners.findIndex((entry) => entry.type === type && entry.listener === listener),
      1,
    );
  fragment.reload();
  return { fragment, requested, listeners };
};

const accountLoads = (requested: string[]) => requested.filter((url) => url === ACCOUNTS_PATH).length;

describe('accounts.html onAppDataChanged', () => {
  it.each([
    ACCOUNT_ENTITY_TAG,
    TRANSACTION_ENTITY_TAG,
    CATEGORY_ENTITY_TAG,
    TAG_ENTITY_TAG,
    CURRENCY_RATE_ENTITY_TAG,
    USER_SETTINGS_ENTITY_TAG,
    ASSET_PRICE_ENTITY_TAG,
    INVESTMENT_EVENT_ENTITY_TAG,
  ])('refetches on %s, even right after the page loaded and before its first answer', (tag) => {
    const { fragment, requested } = loadRecording();
    expect(accountLoads(requested)).toBe(1);

    fragment.sandbox.onAppDataChanged([tag]);

    expect(accountLoads(requested)).toBe(2);
  });

  it('ignores an entity it does not read', () => {
    const { fragment, requested } = loadRecording();
    fragment.sandbox.onAppDataChanged(['budget']);
    expect(accountLoads(requested)).toBe(1);
  });

  it('registers the hook as soon as the script runs, before any answer', () => {
    const { fragment } = loadRecording();
    expect(typeof fragment.sandbox.onAppDataChanged).toBe('function');
  });

  it('adds no document listener when it refetches: the page registers its two once per load', async () => {
    const { fragment, listeners } = loadRecording();
    const body = (url: string) =>
      url === ACCOUNTS_PATH
        ? [{ name: 'Main', type: 'checking', currency: 'USD', initialBalance: 1 }]
        : url === '/api/categories'
          ? [{ name: 'Food' }]
          : { balances: [], items: [] };
    fragment.sandbox.fetch = (url: string) => Promise.resolve({ ok: true, json: () => Promise.resolve(body(url)) });
    await fragment.scope.fetchInitialData();
    fragment.sandbox.onAppDataChanged([TRANSACTION_ENTITY_TAG]);
    await later(20);
    await fragment.scope.fetchInitialData();

    expect(listeners.map((entry) => entry.type).sort()).toEqual(['click', 'keydown']);
  });

  it('removes the listeners of a replaced page on their first event, so navigating back and forth stacks none', () => {
    const { fragment, listeners } = loadRecording();
    fragment.reload();
    fragment.reload();
    expect(listeners).toHaveLength(6);

    fragment.supersede();
    [...listeners].forEach((entry) => entry.listener({ key: 'a', target: {} }));

    expect(listeners).toHaveLength(0);
  });

  it('closes the open modal on Escape, and only on Escape', () => {
    const { fragment, listeners } = loadRecording();
    const keydown = listeners.find((entry) => entry.type === 'keydown')?.listener as Listener;
    fragment.sandbox.accountsPage.openAddTxModal();
    expect(fragment.scope.openModalId).toBe('modal-add-tx');

    keydown({ key: 'Enter' });
    expect(fragment.scope.openModalId).toBe('modal-add-tx');

    keydown({ key: 'Escape' });
    expect(fragment.scope.openModalId).toBeNull();
  });
});
