import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { AppError } from '../../../src/common/errors.js';
import { DASHBOARDS, dashboardSource } from './dashboard-sources.js';
import { bootShellHelpers, makeStubElement, type StubElement } from './fragment-sandbox.js';

// The helpers ui/app.js hands every dashboard through window.PATTY: i18n(table), escapeHtml and toast, run from the
// real shell booted against stubbed endpoints.
const TABLE = {
  en: {
    greeting: 'Hello',
    cost: 'Paid {amount} for {item} ({item})',
    title_key: 'Title',
    hint: 'Hint',
    label: 'Label',
  },
  pt: { greeting: 'Olá', cost: 'Pagou {amount} por {item}', title_key: 'Título', hint: 'Dica', label: 'Rótulo' },
  es: { greeting: 'Hola', cost: 'Pagó {amount} por {item}', title_key: 'Título', hint: 'Pista', label: 'Etiqueta' },
};

type Node = {
  attributes: Record<string, string>;
  textContent: string;
  innerHTML: string;
  getAttribute: (name: string) => string | null;
  setAttribute: (name: string, value: string) => void;
  querySelector: () => unknown;
};

const nodeWith = (attributes: Record<string, string>, icon?: string): Node => ({
  attributes: { ...attributes },
  textContent: '',
  innerHTML: '',
  getAttribute(name) {
    return this.attributes[name] ?? null;
  },
  setAttribute(name, value) {
    this.attributes[name] = value;
  },
  querySelector: () => (icon ? { outerHTML: icon } : null),
});

const rootOf = (nodes: Node[]) => ({
  querySelectorAll: (selector: string) => nodes.filter((node) => selector.slice(1, -1) in node.attributes),
});

describe('PATTY.i18n', () => {
  it.each([
    ['en', 'Hello'],
    ['pt', 'Olá'],
    ['es', 'Hola'],
  ])('reads the table in the shell language %s', async (language, greeting) => {
    const shell = await bootShellHelpers(language);
    expect(shell.i18n(TABLE).t('greeting')).toBe(greeting);
  });

  it('falls back to English when the shell language has no table', async () => {
    const shell = await bootShellHelpers('fr');
    expect(shell.i18n(TABLE).t('greeting')).toBe('Hello');
  });

  it('falls back to English when the page has no table for the shell language', async () => {
    const shell = await bootShellHelpers('pt');
    expect(shell.i18n({ en: TABLE.en }).t('greeting')).toBe('Hello');
  });

  it('returns the key itself for a key the table lacks, including names of Object.prototype', async () => {
    const shell = await bootShellHelpers('en');
    const { t } = shell.i18n(TABLE);
    expect([t('missing'), t('toString'), t('constructor')]).toEqual(['missing', 'toString', 'constructor']);
  });

  it('is bound to the table and language it was created with, whatever is created after', async () => {
    const english = await bootShellHelpers('en');
    const portuguese = await bootShellHelpers('pt');
    const first = english.i18n(TABLE);
    const other = portuguese.i18n({ en: { greeting: 'Other' }, pt: { greeting: 'Outro' } });
    expect([first.t('greeting'), other.t('greeting')]).toEqual(['Hello', 'Outro']);
  });

  it('fills every placeholder of a name and keeps dollar-sign tokens of a value verbatim', async () => {
    const { i18n } = await bootShellHelpers('en');
    expect(i18n(TABLE).fill('cost', { amount: '$&', item: '$$ $1' })).toBe('Paid $& for $$ $1 ($$ $1)');
  });

  it('leaves a placeholder without a value as it is, and does not read inherited names', async () => {
    const { i18n } = await bootShellHelpers('pt');
    expect(i18n(TABLE).fill('cost', { amount: 5 })).toBe('Pagou 5 por {item}');
    expect(i18n({ en: { k: '{toString}' } }).fill('k', {})).toBe('{toString}');
  });

  describe('translate', () => {
    it('writes the text, placeholder, title and aria-label the markup asks for, in the shell language', async () => {
      const { i18n } = await bootShellHelpers('es');
      const text = nodeWith({ 'data-i18n': 'greeting' });
      const placeholder = nodeWith({ 'data-i18n-placeholder': 'hint' });
      const title = nodeWith({ 'data-i18n-title': 'title_key' });
      const label = nodeWith({ 'data-i18n-aria-label': 'label' });

      i18n(TABLE).translate(rootOf([text, placeholder, title, label]));

      expect(text.textContent).toBe('Hola');
      expect(placeholder.attributes.placeholder).toBe('Pista');
      expect(title.attributes.title).toBe('Título');
      expect(label.attributes['aria-label']).toBe('Etiqueta');
    });

    it('writes a translation containing markup as text, with and without an icon', async () => {
      const { i18n } = await bootShellHelpers('en');
      const table = { en: { risky: '<b>bold</b> & more' } };
      const plain = nodeWith({ 'data-i18n': 'risky' });
      const withIcon = nodeWith({ 'data-i18n': 'risky' }, '<i class="fa-solid fa-x"></i>');

      i18n(table).translate(rootOf([plain, withIcon]));

      expect(plain.textContent).toBe('<b>bold</b> & more');
      expect(withIcon.innerHTML).toBe('<i class="fa-solid fa-x"></i> &lt;b&gt;bold&lt;/b&gt; &amp; more');
    });

    it('keeps the icon of an element and leaves an unknown key alone', async () => {
      const { i18n } = await bootShellHelpers('pt');
      const withIcon = nodeWith({ 'data-i18n': 'greeting' }, '<i class="fa-solid fa-x"></i>');
      const unknown = nodeWith({ 'data-i18n': 'missing', 'data-i18n-title': 'missing' });
      unknown.textContent = 'kept';
      unknown.attributes.title = 'kept too';

      i18n(TABLE).translate(rootOf([withIcon, unknown]));

      expect(withIcon.innerHTML).toBe('<i class="fa-solid fa-x"></i> Olá');
      expect([unknown.textContent, unknown.attributes.title]).toEqual(['kept', 'kept too']);
    });
  });
});

describe('PATTY.escapeHtml', () => {
  it('escapes the five characters that break out of text and attributes, and reads nothing as empty text', async () => {
    const { escapeHtml } = await bootShellHelpers('en');
    expect(escapeHtml(`<a href="x" title='y'>&</a>`)).toBe(
      '&lt;a href=&quot;x&quot; title=&#039;y&#039;&gt;&amp;&lt;/a&gt;',
    );
    expect([escapeHtml(undefined), escapeHtml(null), escapeHtml(0)]).toEqual(['', '', '0']);
  });
});

describe('PATTY.toast', () => {
  const stubbed = async () => {
    const shown: StubElement[] = [];
    const container = { ...makeStubElement(), appendChild: (child: StubElement) => void shown.push(child) };
    const timers: (() => void)[] = [];
    const shell = await bootShellHelpers('en', { container, timer: (callback) => timers.push(callback) });
    return { shell, shown, timers };
  };

  it('renders an escaped message of the given kind into the shell container, success by default', async () => {
    const { shell, shown } = await stubbed();
    shell.toast('Saved <b>"x"</b>');
    shell.toast('Failed', 'error');
    expect(shown.map((toast) => toast.className)).toEqual(['toast success', 'toast error']);
    expect(shown[0]?.innerHTML).toContain('<span>Saved &lt;b&gt;&quot;x&quot;&lt;/b&gt;</span>');
    expect(shown[1]?.innerHTML).toContain('fa-circle-exclamation');
  });

  it('dismisses itself: fades out, then removes the toast, and tolerates the dismissal running twice', async () => {
    const { shell, shown, timers } = await stubbed();
    const removed: string[] = [];
    shell.toast('done');
    const toast = shown[0] as StubElement;
    toast.remove = () => void removed.push('removed');
    expect(timers).toHaveLength(1);

    timers.shift()?.();
    expect(String((toast.style as Record<string, unknown>).animation)).toContain('toast-out');
    expect(timers).toHaveLength(1);
    expect(() => {
      timers.shift()?.();
      timers.length = 0;
    }).not.toThrow();
    expect(removed).toEqual(['removed']);
  });
});

describe('the shell toast container', () => {
  const uiFile = (name: string) =>
    readFileSync(fileURLToPath(new URL(`../../../ui/${name}`, import.meta.url)), 'utf-8');

  it('is the element of shell.html that app.js looks up', () => {
    const id = /var TOAST_CONTAINER_ID = '([\w-]+)'/.exec(uiFile('app.js'))?.[1];
    expect(id).toBeDefined();
    expect(uiFile('shell.html')).toContain(`class="toast-container" id="${id}"`);
  });

  it('keeps its toasts in the container flow, whatever a dashboard declares for .toast', () => {
    const rule = /#shell-toast-container \.toast \{([^}]*)\}/.exec(uiFile('app.css'))?.[1] ?? '';
    expect(rule).toContain('position: static;');
    expect(rule).toContain('transition: none;');
    expect(rule).toContain('box-sizing: border-box;');
    expect(rule).toContain('max-width: min(340px, calc(100vw - 4rem));');
    expect(rule).toContain('min-width: min(280px, calc(100vw - 4rem));');
    expect(uiFile('app.css')).toContain('#shell-toast-container .toast.info {');
  });

  it('shows nothing and does not throw when the page has no container', async () => {
    const shell = await bootShellHelpers('en', { container: null });
    expect(() => shell.toast('x', 'warning')).not.toThrow();
  });

  it('falls back to the info icon for a kind it does not know', async () => {
    const shown: StubElement[] = [];
    const container = { ...makeStubElement(), appendChild: (child: StubElement) => void shown.push(child) };
    const shell = await bootShellHelpers('en', { container, timer: () => undefined });
    shell.toast('x', 'warning');
    expect(shown[0]?.innerHTML).toContain('fa-circle-info');
  });
});

// Every code the API sends in `error.code`: a code the shell names that is not one of these is a typo.
const APP_ERROR_CODES = {
  duplicate_name: true,
  in_use: true,
  validation: true,
  conflict: true,
  unknown_investment_event: true,
  unknown_category: true,
  ambiguous_category: true,
  unknown_sub_category: true,
  ambiguous_sub_category: true,
  unknown_transaction: true,
  category_kind_mismatch: true,
  unknown_account: true,
  ambiguous_account: true,
  unknown_card: true,
  ambiguous_card: true,
  unknown_bill: true,
  not_expense_category: true,
  duplicate_budget: true,
  unknown_budget: true,
  unknown_dashboard: true,
  unauthenticated: true,
  invalid_credentials: true,
  invalid_setup_code: true,
  setup_unavailable: true,
  unknown_user: true,
  password_not_set: true,
  owner_unclaimed: true,
  rate_limited: true,
  forbidden_origin: true,
  invalid_token: true,
  insufficient_scope: true,
  unknown_token: true,
  session_required: true,
  proxy_writes_closed: true,
  invalid_grant: true,
  admin_required: true,
  username_taken: true,
  cannot_change_self: true,
  last_admin: true,
  invalid_invite: true,
  user_disabled: true,
  resource_metadata_unavailable: true,
  unknown_asset: true,
  ambiguous_asset: true,
  confirmation_invalid: true,
  confirmation_expired: true,
  confirmation_other_record: true,
  record_changed: true,
} satisfies Record<AppError['code'], true>;

describe('PATTY.errorCode', () => {
  it('names only codes the API sends', async () => {
    const { errorCode } = await bootShellHelpers('en');
    expect(Object.values(errorCode).filter((code) => !Object.hasOwn(APP_ERROR_CODES, code))).toEqual([]);
  });

  it('is the only place a dashboard spells a code: no page writes one as a string', async () => {
    const quoted = new RegExp(`['"\`](${Object.keys(APP_ERROR_CODES).join('|')})['"\`]`);
    const spelled = DASHBOARDS.filter((name) => quoted.test(dashboardSource(name)));
    expect(spelled).toEqual([]);
  });
});

describe('PATTY.refusal', () => {
  const FALLBACK = 'Could not save';
  const reply = (body: unknown) => ({ json: () => Promise.resolve(body) });

  it('answers with the page words of the error code, filled from the error it was sent', async () => {
    const { refusal, errorCode } = await bootShellHelpers('en');
    const words = { [errorCode.duplicateName as string]: (error: { name: string }) => `${error.name} is taken` };
    const message = await refusal(reply({ error: { code: 'duplicate_name', entity: 'tag', name: 'work' } }), {
      words,
      fallback: FALLBACK,
    });
    expect(message).toBe('work is taken');
  });

  it('answers with the issues and then the hint of a code the page has no words for', async () => {
    const { refusal } = await bootShellHelpers('en');
    const body = { error: { code: 'validation', issues: ['too small: name', ' ', 'bad date'], hint: 'use PATCH' } };
    expect(await refusal(reply(body), { words: {}, fallback: FALLBACK })).toBe('too small: name bad date use PATCH');
  });

  it('answers with the fallback when the refusal says nothing: no reasons, no body, or not JSON', async () => {
    const { refusal } = await bootShellHelpers('en');
    const noReasons = reply({ error: { code: 'validation', issues: [] } });
    const notJson = { json: () => Promise.reject(new Error('not json')) };
    const answers = await Promise.all(
      [noReasons, reply({}), reply(null), notJson].map((res) => refusal(res, { fallback: FALLBACK })),
    );
    expect(answers).toEqual([FALLBACK, FALLBACK, FALLBACK, FALLBACK]);
  });

  it('goes on as if the page had no words for a code whose words answer undefined', async () => {
    const { refusal, errorCode } = await bootShellHelpers('en');
    const words = { [errorCode.validation as string]: () => undefined as unknown as string };
    const body = reply({ error: { code: 'validation', issues: ['bad date'] } });
    expect(await refusal(body, { words, fallback: FALLBACK })).toBe('bad date');
  });

  it('does not take an inherited name for a code the page has words for', async () => {
    const { refusal } = await bootShellHelpers('en');
    const body = reply({ error: { code: 'toString', issues: ['reason'] } });
    expect(await refusal(body, { words: {}, fallback: FALLBACK })).toBe('reason');
  });
});
