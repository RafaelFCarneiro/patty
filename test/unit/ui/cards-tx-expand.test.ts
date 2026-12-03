import { describe, expect, it } from 'vitest';
import { loadFragment, makeStubElement, type StubElement } from './fragment-sandbox.js';

// A charge with a note opens its drawer on click; the click handler is the page's own, never a global name.
const charge = (note?: string) => ({
  id: 'tx-1',
  description: 'Coffee',
  amount: 10,
  currency: 'BRL',
  type: 'expense',
  date: '2026-06-01',
  status: 'effective',
  ...(note ? { note } : {}),
});

const renderCharge = (tx: ReturnType<typeof charge>) => {
  const { scope, document } = loadFragment('cards', { locale: 'en-US' });
  const items: { element: StubElement; expanded: boolean; click: ((event: unknown) => void)[] }[] = [];
  document.createElement = () => {
    const element = makeStubElement();
    const item = { element, expanded: false, click: [] as ((event: unknown) => void)[] };
    element.classList = {
      add() {},
      remove() {},
      contains: () => false,
      toggle: () => void (item.expanded = !item.expanded),
    };
    element.addEventListener = (type, handler) => void (type === 'click' && item.click.push(handler as never));
    items.push(item);
    return element;
  };
  scope.activeCard = { id: 'card-1', name: 'Nubank', currency: 'BRL' };
  scope.currentBill = { bill: { status: 'open', payments: [] }, total: 10, transactions: [] };
  scope.renderTxItem(tx, makeStubElement(), false);
  return items.find((item) => item.click.length > 0);
};

describe('cards.html transaction drawer', () => {
  it('opens the drawer of a transaction with a note when it is clicked, but not from its buttons', () => {
    const item = renderCharge(charge('paid in cash'));
    expect(item).toBeDefined();

    ['button', '.action-btn', 'a'].forEach((selector) => {
      item?.click[0]?.({ target: { closest: (asked: string) => (asked === selector ? {} : null) } });
      expect(item?.expanded).toBe(false);
    });

    item?.click[0]?.({ target: { closest: () => null } });
    expect(item?.expanded).toBe(true);
  });

  it('has no click handler on a transaction without a note', () => {
    expect(renderCharge(charge())).toBeUndefined();
  });
});
