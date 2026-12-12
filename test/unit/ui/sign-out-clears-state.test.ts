import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { bootShellHelpers, makeStubElement } from './fragment-sandbox.js';

// What a dashboard keeps in sessionStorage (cards.html's kept payment and purchase attempts) holds descriptions,
// amounts and notes, and survives /ui/logout: the shell's logout form drops every `patty.` key, so the next person
// on the tab inherits none of it.

const KEPT = ['patty.cards.purchaseAttempts', 'patty.cards.payAttempts'];
const OTHER = 'theme';

const storageWith = (keys: string[]) => {
  const storage = {} as Record<string, unknown>;
  Object.defineProperty(storage, 'removeItem', { value: (key: string) => delete storage[key] });
  keys.forEach((key) => (storage[key] = '{"token":"t"}'));
  return storage;
};

const pagePath = (name: string) => fileURLToPath(new URL(`../../../ui/${name}.html`, import.meta.url));

// The sign-in pages are served under a content security policy with no script-src, so a script in them never runs
// in a browser; a vm run would pass without proving anything. They must stay script-free.
describe.each(['login', 'invite'])('%s.html', (page) => {
  it('carries no script, which its content security policy would block', () => {
    expect(readFileSync(pagePath(page), 'utf-8')).not.toMatch(/<script/i);
  });
});

// The setup page's policy allows scripts of its own origin only (ADR-039): one file, never an inline script.
describe('setup.html', () => {
  it('carries exactly one script, loaded from its own origin, and no inline one', () => {
    const scripts = [...readFileSync(pagePath('setup'), 'utf-8').matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)];
    expect(scripts).toHaveLength(1);
    expect(scripts[0]?.[1]).toContain('src="{{script}}"');
    expect(scripts[0]?.[2]?.trim()).toBe('');
  });
});

describe('the shell sign-out', () => {
  const submitOf = async (form: { classList: { contains: (name: string) => boolean } }) => {
    const sessionStorage = storageWith([...KEPT, OTHER]);
    const documentListeners: Record<string, Array<(event: unknown) => void>> = {};
    await bootShellHelpers('en', { sessionStorage, documentListeners });
    (documentListeners.submit ?? []).forEach((handler) => handler({ target: form }));
    return Object.keys(sessionStorage);
  };

  it('drops every patty.* key when the logout form is submitted', async () => {
    const form = { classList: { contains: (name: string) => name === 'sidebar-logout' } };
    expect(await submitOf(form)).toEqual([OTHER]);
  });

  it('keeps them when another form is submitted', async () => {
    const form = { ...makeStubElement(), classList: { contains: () => false } };
    expect(await submitOf(form)).toEqual([...KEPT, OTHER]);
  });
});
