import { describe, expect, it } from 'vitest';
import { loadFragment } from './fragment-sandbox.js';

// Dashboards not yet moved onto the shell helpers still keep globals in the shared window; a late callback of one must
// not act on the dashboard that replaced it.
const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const LEGACY_WITH_LOCALE_CHECK = ['accounts', 'categories', 'comparative', 'overview', 'pending', 'projections'];

describe.each(LEGACY_WITH_LOCALE_CHECK)('%s.html locale check that answers after navigation', (legacy) => {
  it.each(['budget', 'cards', 'tags', 'dashboards'])('does not touch the %s page that replaced it', async (next) => {
    const fragment = loadFragment(legacy, { locale: 'en-US' });
    fragment.sandbox.fetch = (url: string) =>
      later(20).then(() => ({ ok: true, json: () => Promise.resolve(url === '/api/status' ? { locale: 'pt' } : []) }));
    expect(typeof fragment.sandbox.checkLocale).toBe('function');
    fragment.sandbox.checkLocale();
    fragment.replaceWith(next);
    const selectors: string[] = [];
    const queried = fragment.document.querySelectorAll;
    fragment.document.querySelectorAll = (selector: string) => (selectors.push(selector), queried(selector));

    await later(60);

    expect(
      selectors.filter((selector) => selector.includes('select-custom') || selector.includes('data-i18n')),
    ).toEqual([]);
  });
});

describe.each(LEGACY_WITH_LOCALE_CHECK)('%s.html locale check on the page still on screen', (legacy) => {
  it('does translate the page, so the spy of the handoff test can see it', async () => {
    const fragment = loadFragment(legacy, { locale: 'en-US' });
    fragment.sandbox.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({ locale: 'pt' }) });
    const selectors: string[] = [];
    const queried = fragment.document.querySelectorAll;
    fragment.document.querySelectorAll = (selector: string) => (selectors.push(selector), queried(selector));

    await fragment.sandbox.checkLocale();

    expect(selectors.some((selector) => selector.includes('data-i18n'))).toBe(true);
  });
});

describe.each(['categories', 'pending', 'accounts', 'overview'])(
  '%s.html toast that fires after navigation',
  (legacy) => {
    it('reports through the shell when the page that replaced it has no container of its own', () => {
      const fragment = loadFragment(legacy, { locale: 'en-US' });
      const getById = fragment.document.getElementById;
      fragment.document.getElementById = (id: string) =>
        ['toast-container', 'toast-box', 'toast'].includes(id) ? (null as never) : getById(id);
      fragment.replaceWith('tags');

      fragment.sandbox.showToast('Category created', 'success');

      expect(fragment.toasts).toEqual([{ message: 'Category created', kind: 'success' }]);
    });

    it('keeps its own toast, not the shell one, while its container is on screen', () => {
      const fragment = loadFragment(legacy, { locale: 'en-US' });

      fragment.sandbox.showToast('Category created', 'success');

      expect(fragment.toasts).toEqual([]);
    });
  },
);
