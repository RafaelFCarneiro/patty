import { validation } from '../../../src/models/error.js';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { EMPTY_PAGE } from './transactions-fixtures.js';
import { describe, expect, it } from 'vitest';
import { parsedError, previewingFetch, STATUS } from './api-contract.js';
import {
  LANGUAGES,
  loadFragment,
  makeStubElement,
  type MarkupNode,
  submit,
  messagesOf,
  fill,
  later,
  type Fragment,
} from './fragment-sandbox.js';

const TABLE_LANGUAGES = LANGUAGES.map(([, key]) => key);
const distinctIn = async (read: (tag: string) => Promise<string> | string) =>
  new Set(await Promise.all(LANGUAGES.map(([tag]) => read(tag)))).size;

type Init = { method?: string; body?: string };
type Sent = { method: string; url: string; body?: unknown };
const accepted = () => Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
// Wraps a fetch so that what the page asks for is kept, in order.
const recording = (answer: (url: string, init?: Init) => Promise<unknown>) => {
  const requested: string[] = [];
  const writes: Sent[] = [];
  const fetch = (url: string, init?: Init) => {
    requested.push(url);
    if (init?.method) {
      writes.push({ method: init.method, url, body: init.body === undefined ? undefined : JSON.parse(init.body) });
    }
    return answer(url, init);
  };
  return { requested, writes, fetch };
};

const DASHBOARDS_DIR = fileURLToPath(new URL('../../../ui/dashboards/', import.meta.url));
const dashboardSource = (name: string) => readFileSync(`${DASHBOARDS_DIR}${name}.html`, 'utf-8');
const DASHBOARDS = readdirSync(DASHBOARDS_DIR)
  .filter((file) => file.endsWith('.html'))
  .map((file) => file.replace(/\.html$/, ''));

// What a page's tables hold against what its markup and script ask of them.
const tableCompleteness = (name: string, extraKeys: string[] = []) => {
  const tables = loadFragment(name).scope.TRANSLATIONS as Record<string, Record<string, string>>;
  const source = dashboardSource(name);
  const asked = [
    ...[...source.matchAll(/data-i18n(?:-placeholder|-title|-aria-label)?="(\w+)"/g)].map((match) => match[1]),
    ...[...source.matchAll(/\btext\.(?:t|fill)\('(\w+)'/g)].map((match) => match[1]),
    ...[...source.matchAll(/capture\(\[([^\]]*)\]/g)].flatMap((list) =>
      [...(list[1] ?? '').matchAll(/'(\w+)'/g)].map((match) => match[1]),
    ),
    ...extraKeys,
  ];
  const english = Object.keys(tables.en ?? {}).sort();
  return {
    english,
    keysByLanguage: TABLE_LANGUAGES.map((key) => Object.keys(tables[key] ?? {}).sort()),
    values: Object.values(tables).flatMap((table) => Object.values(table)),
    missing: TABLE_LANGUAGES.flatMap((locale) =>
      [...new Set(asked)]
        .filter((key): key is string => key !== undefined && !(key in (tables[locale] ?? {})))
        .map((key) => `${locale}.${key}`),
    ),
  };
};

// Category names the backend seeds; they are data keys of a lookup, not text the page shows.
const SEEDED_DATA_KEYS = ['Educação', 'Saúde', 'Empréstimos p/ Terc'];

const TABLE_START = 'const TRANSLATIONS = {';
const TABLE_END = '\n};\n';
const LETTER = /\p{L}/u;
const PORTUGUESE_ACCENT = /[áàâãéêíóôõúçÁÂÃÉÊÍÓÔÕÚÇ]/;
const PORTUGUESE_WORD =
  /\b(Janeiro|Fevereiro|Março|Abril|Maio|Junho|Julho|Agosto|Setembro|Outubro|Novembro|Dezembro|Jan|Fev|Abr|Ago|Dez|Selecionar|Cartão|Cartões|Fatura|Faturas|Lançamento|Lançamentos|Descrição|Categoria|Valor|Passada|Atual|Futura|Nenhum|Nenhuma|Erro|Salvar|Cancelar|Adicionar|Excluir|Confirmar|Limite|Pagar|Pago|Paga|Aberta|Fechada|Pagamento|Observação|Reverter|Restante)\b/;
const TRANSLATABLE_ATTRIBUTES = ['placeholder', 'title', 'aria-label', 'alt'];
const VOID_TAGS = new Set(['input', 'br', 'img', 'hr', 'meta', 'link', 'source']);
const CALL_SITES = /\b(showToast|toast|confirm|alert)\(/g;
const ASSIGNMENT_SITES = /\.(textContent|innerHTML|placeholder|title)\s*\+?=\s*(?=['"`])/g;
const OPEN_QUOTES = new Set(["'", '"', '`']);

const withoutComments = (text: string) =>
  text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|\s)\/\/.*$/gm, '$1');

const withoutTable = (source: string) => {
  const start = source.indexOf(TABLE_START);
  const end = source.indexOf(TABLE_END, start);
  return start === -1 ? source : source.slice(0, start) + source.slice(end + TABLE_END.length);
};

// Drops every ${…} expression of a template (nested braces and templates included), leaving the literal text.
const withoutInterpolations = (template: string) => {
  const kept: string[] = [];
  let depth = 0;
  for (let i = 0; i < template.length; i += 1) {
    if (depth === 0 && template[i] === '$' && template[i + 1] === '{') {
      depth = 1;
      i += 1;
    } else if (depth > 0) {
      depth += template[i] === '{' ? 1 : template[i] === '}' ? -1 : 0;
    } else {
      kept.push(template.charAt(i));
    }
  }
  return kept.join('');
};

// The literal starting at `from` (a quote or backtick), with its interpolations removed.
const literalAt = (text: string, from: number) => {
  const quote = text[from];
  let end = from + 1;
  let depth = 0;
  while (end < text.length && !(depth === 0 && text[end] === quote)) {
    if (quote === '`' && text[end] === '$' && text[end + 1] === '{') depth += 1;
    else if (depth > 0 && text[end] === '}') depth -= 1;
    else if (text[end] === '\\') end += 1;
    end += 1;
  }
  return withoutInterpolations(text.slice(from + 1, end));
};

const visibleText = (markup: string) =>
  markup
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[#\w]+;/g, ' ')
    .replace(/\{[\w-]+\}/g, ' ');

const hasLetters = (text: string) => LETTER.test(visibleText(text));

const attributeViolations = (tag: string, attributes: string) =>
  TRANSLATABLE_ATTRIBUTES.filter((name) => {
    const value = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attributes)?.[1];
    return value !== undefined && hasLetters(value) && !attributes.includes(`data-i18n-${name}`);
  }).map((name) => `<${tag}> ${name} outside the table`);

const markupViolations = (html: string) => {
  const markup = withoutComments(html).replace(/<(script|style)[\s\S]*?<\/\1>/g, '');
  const covered: boolean[] = [];
  const found: string[] = [];
  for (const [, closing, tag = '', attributes = '', text] of markup.matchAll(
    /<(\/?)([a-zA-Z][\w-]*)([^>]*)>|([^<]+)/g,
  )) {
    if (text !== undefined) {
      if (hasLetters(text) && !covered.at(-1)) found.push(`text "${text.trim().slice(0, 50)}" outside the table`);
    } else if (closing) {
      covered.pop();
    } else {
      found.push(...attributeViolations(tag, attributes));
      if (!VOID_TAGS.has(tag) && !attributes.endsWith('/'))
        covered.push(Boolean(covered.at(-1)) || attributes.includes('data-i18n='));
    }
  }
  return found;
};

const scriptViolations = (source: string) => {
  const script = withoutComments(withoutTable(source)).match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? '';
  const calls = [...script.matchAll(CALL_SITES)]
    .map((match) => match.index + match[0].length)
    .filter((at) => OPEN_QUOTES.has(script.charAt(at)))
    .map((at) => ({ site: 'call argument', text: literalAt(script, at) }));
  const assignments = [...script.matchAll(ASSIGNMENT_SITES)].map((match) => ({
    site: match[1],
    text: literalAt(script, match.index + match[0].length),
  }));
  return [...calls, ...assignments]
    .filter(({ text }) => hasLetters(text))
    .map(({ site, text }) => `${site} "${visibleText(text).trim().slice(0, 50)}" outside the table`);
};

const portugueseViolations = (source: string) => {
  const outside = SEEDED_DATA_KEYS.reduce(
    (text, key) => text.replaceAll(key, ''),
    withoutComments(withoutTable(source))
      .replace(/<[^>]*\sdata-i18n-(?:placeholder|title)="[^>]*>/g, ' ')
      .replace(/\sdata-i18n="[^"]*"[^>]*>[^<]*/g, ' '),
  );
  return outside
    .split('\n')
    .flatMap((line, index) =>
      PORTUGUESE_ACCENT.test(line) || PORTUGUESE_WORD.test(line)
        ? [`line ${index + 1} holds Portuguese: ${line.trim().slice(0, 60)}`]
        : [],
    );
};

const violationsOf = (name: string) => {
  const source = dashboardSource(name);
  return [...markupViolations(withoutTable(source)), ...scriptViolations(source), ...portugueseViolations(source)];
};

describe('bundled dashboards take their text from the i18n table', () => {
  it.each(DASHBOARDS)('%s has no hard-coded text', (name) => {
    expect(violationsOf(name)).toEqual([]);
  });
});

describe('the guard catches hard-coded text', () => {
  it('flags element text, attributes, option text and call-site literals, and accepts table-driven text', () => {
    expect(markupViolations('<div><span>Salvar</span><input placeholder="Ex: casa"></div>')).toHaveLength(2);
    expect(markupViolations('<select><option value="1">Janeiro</option></select>')).toHaveLength(1);
    expect(markupViolations('<label data-i18n="k"><i></i> Salvar</label><input placeholder="0,00">')).toEqual([]);
    expect(markupViolations('<input data-i18n-placeholder="k" placeholder="Ex: casa">')).toEqual([]);
    expect(scriptViolations('<script>window.PATTY.toast("Erro ao salvar", "error")</script>')).toHaveLength(1);
    expect(scriptViolations('<script>el.innerHTML = `<b>Total</b> ${x}`;</script>')).toHaveLength(1);
    expect(
      scriptViolations(
        "<script>window.PATTY.toast(text.t('k'), 'error'); el.textContent = `${text.fill('k', { n })}`;</script>",
      ),
    ).toEqual([]);
    expect(portugueseViolations('<script>const label = cond ? `${a}` : `${count} lançamentos`;</script>')).toHaveLength(
      1,
    );
  });
});

describe('cards.html follows the PATTY language', () => {
  const keyOf = (pattern: RegExp) => pattern.exec(dashboardSource('cards'))?.[1] as string;
  const HEADER_KEY = keyOf(/<h1>[\s\S]*?data-i18n="([\w]+)"/);
  const FORM_LABEL_KEY = keyOf(/<label for="add-desc" data-i18n="([\w]+)"/);

  const toastIn = async (tag: string) => {
    const { sandbox, scope, toasts } = loadFragment('cards', { locale: tag });
    sandbox.fetch = () => Promise.reject(new Error('offline'));
    await scope.fetchInitialData();
    return toasts.map((toast) => toast.message).join('\n');
  };

  const deleteConfirmationIn = async (tag: string) => {
    const { sandbox } = loadFragment('cards', { locale: tag });
    const asked: string[] = [];
    sandbox.confirm = (message: string) => (asked.push(message), false);
    sandbox.fetch = previewingFetch({ description: 'Coffee' });
    await sandbox.cardsPage.deleteTx('tx-1', 'Coffee');
    return asked[0] as string;
  };

  it('ships en, pt and es entries for every key the page asks for', () => {
    const { scope } = loadFragment('cards');
    const keys = new Set([
      ...[...dashboardSource('cards').matchAll(/data-i18n(?:-placeholder)?="(\w+)"/g)].map((match) => match[1]),
      ...[...dashboardSource('cards').matchAll(/\btext\.(?:t|fill)\('(\w+)'/g)].map((match) => match[1]),
    ]);
    const missing = ['en', 'pt', 'es'].flatMap((locale) =>
      [...keys]
        .filter((key): key is string => key !== undefined && !(key in scope.TRANSLATIONS[locale]))
        .map((key) => `${locale}.${key}`),
    );
    expect(missing).toEqual([]);
  });

  it('has no in-place refresh logic: the shell reloads the dashboard on a language change', () => {
    const source = withoutComments(dashboardSource('cards'));
    expect(source).not.toMatch(/checkLocale|refreshLocale|dataLocale|localeRequest|\/api\/status/);
  });

  it('falls back to English when the shell gives no language', () => {
    const { scope } = loadFragment('cards');
    expect(scope.text.t(HEADER_KEY)).toBe(scope.TRANSLATIONS.en[HEADER_KEY]);
  });

  it.each(LANGUAGES)('renders in the language of window.PATTY.locale %s', async (tag, key) => {
    const { scope } = loadFragment('cards', { locale: tag });
    const table = scope.TRANSLATIONS[key];
    expect(scope.text.t(HEADER_KEY)).toBe(table[HEADER_KEY]);
    expect(scope.text.t(FORM_LABEL_KEY)).toBe(table[FORM_LABEL_KEY]);
    expect(await toastIn(tag)).toContain(table.toast_load_error);
    expect(await deleteConfirmationIn(tag)).toBe(table.confirm_delete_charge.replace('{description}', 'Coffee'));
  });

  it('words the header, a form label, a toast and the delete confirmation differently in each language', async () => {
    const [en, pt, es] = LANGUAGES.map(([tag]) => tag);
    const distinct = async (read: (tag: string) => Promise<string> | string) =>
      new Set(await Promise.all([en, pt, es].map((tag) => read(tag as string)))).size;
    expect(await distinct((tag) => loadFragment('cards', { locale: tag }).scope.text.t(HEADER_KEY))).toBe(3);
    expect(await distinct((tag) => loadFragment('cards', { locale: tag }).scope.text.t(FORM_LABEL_KEY))).toBe(3);
    expect(await distinct(toastIn)).toBe(3);
    expect(await distinct(deleteConfirmationIn)).toBe(3);
  });

  describe('text built from data', () => {
    const populated = () => {
      const { scope, document } = loadFragment('cards', { locale: 'en-US' });
      scope.activeCard = { id: 'card-1', name: 'Nubank', currency: 'BRL' };
      scope.currentBill = {
        bill: { status: 'open', payments: [] },
        total: 30,
        transactions: [
          {
            id: 'tx-1',
            description: 'Coffee',
            amount: 10,
            currency: 'BRL',
            type: 'expense',
            date: '2026-06-01',
            status: 'effective',
          },
          {
            id: 'tx-2',
            description: 'Payment',
            amount: 20,
            currency: 'BRL',
            type: 'income',
            date: '2026-06-02',
            status: 'effective',
          },
        ],
      };
      return { scope, document };
    };

    it('renders a populated bill and finds a payment by its translated category name', () => {
      const { scope, document } = populated();
      scope.renderTransactionsTable();
      expect(document.getElementById('items-2026-06-01').innerHTML).toContain('Uncategorized');
      expect(document.getElementById('items-2026-06-02').innerHTML).toContain('Payment');
      expect(document.getElementById('bill-txs-list').innerHTML).toContain('Tuesday');

      scope.searchTerm = 'payment';
      scope.renderTransactionsTable();
      expect(document.getElementById('no-tx-msg').style.display).toBe('none');

      scope.searchTerm = 'zzz';
      scope.renderTransactionsTable();
      expect(document.getElementById('no-tx-msg').innerHTML).toContain('No results found for &quot;zzz&quot;.');
    });

    it('keeps dollar-sign tokens of a description verbatim in the confirmation', async () => {
      const { sandbox } = loadFragment('cards', { locale: 'en-US' });
      const asked: string[] = [];
      sandbox.confirm = (message: string) => (asked.push(message), false);
      sandbox.fetch = previewingFetch({ description: 'Coffee $& $$' });
      await sandbox.cardsPage.deleteTx('tx-1', 'Coffee $& $$');
      expect(asked[0]).toContain('"Coffee $& $$"');
    });

    it('drops a bill answer that arrives after another card was selected', async () => {
      const { sandbox, scope } = loadFragment('cards', { locale: 'en-US' });
      const first = { id: 'card-1', name: 'Nubank', currency: 'BRL' };
      const second = { id: 'card-2', name: 'Visa', currency: 'BRL' };
      const totals = [later(20).then(() => 1), Promise.resolve(2)];
      sandbox.fetch = () =>
        (totals.shift() as Promise<number>).then((total) => ({
          ok: true,
          json: () => Promise.resolve({ bill: { status: 'open', payments: [] }, transactions: [], total }),
        }));
      scope.activeCard = first;
      const stale = scope.loadBillDetails();
      scope.activeCard = second;
      await scope.loadBillDetails();
      await stale;
      expect(scope.currentBill.total).toBe(2);
    });

    it('leaves a replacement fragment alone when an old request answers after the dashboard was reloaded', async () => {
      const { sandbox, scope, supersede } = loadFragment('cards', { locale: 'pt-BR' });
      scope.categories = [];
      sandbox.fetch = (url: string) =>
        later(20).then(() => ({
          ok: true,
          json: () => Promise.resolve(url === '/api/categories' ? [{ id: 'cat-1', name: 'Comida' }] : []),
        }));
      const pending = scope.fetchInitialData();
      supersede();
      await pending;
      expect(scope.categories).toEqual([]);
    });

    it('shows no error and clears no loading indicator for a load that outlived its fragment', async () => {
      const { sandbox, scope, toasts, supersede } = loadFragment('cards', { locale: 'en-US' });
      const cleared: string[] = [];
      scope.billLoading.classList.remove = () => cleared.push('bill');
      scope.txLoading.classList.remove = () => cleared.push('tx');
      scope.activeCard = { id: 'card-1', name: 'Nubank', currency: 'BRL' };
      sandbox.fetch = () => later(20).then(() => Promise.reject(new Error('offline')));

      const initial = scope.fetchInitialData();
      const bill = scope.loadBillDetails();
      supersede();
      await Promise.all([initial, bill]);

      expect(toasts).toEqual([]);
      expect(cleared).toEqual([]);
    });

    it('keeps the replacement cards when a card reload answers after the dashboard was reloaded', async () => {
      const { sandbox, scope, supersede } = loadFragment('cards', { locale: 'en-US' });
      scope.creditCards = [];
      sandbox.fetch = () =>
        later(20).then(() => ({ ok: true, json: () => Promise.resolve([{ id: 'card-1', name: 'Nubank' }]) }));
      const pending = scope.loadCreditCards();
      supersede();
      await pending;
      expect(scope.creditCards).toEqual([]);
    });

    it('reports a write that completes after a reload without touching the replacement dashboard', async () => {
      const { sandbox, scope, toasts, supersede } = loadFragment('cards', { locale: 'en-US' });
      const requested: string[] = [];
      const cleared: string[] = [];
      scope.billLoading.classList.remove = () => cleared.push('bill');
      sandbox.confirm = () => true;
      scope.activeCard = { id: 'card-1', name: 'Nubank', currency: 'BRL' };
      sandbox.fetch = (url: string) => {
        requested.push(url);
        return later(20).then(() => ({ ok: true, json: () => Promise.resolve({}) }));
      };

      const pending = sandbox.cardsPage.deleteTx('tx-1', 'Coffee');
      supersede();
      await pending;

      expect(toasts.map((toast) => toast.message)).toEqual(['Transaction "Coffee" deleted successfully!']);
      expect(requested).toEqual(['/api/credit-cards/transactions/tx-1']);
      expect(cleared).toEqual([]);
    });

    it('records and reports a payment that completes after a reload, leaving the replacement alone', async () => {
      const { sandbox, scope, toasts, document, supersede } = loadFragment('cards', { locale: 'en-US' });
      const requested: string[] = [];
      const cleared: string[] = [];
      scope.billLoading.classList.remove = () => cleared.push('bill');
      scope.activeCard = { id: 'card-1', name: 'Nubank', currency: 'BRL' };
      scope.payTarget = { key: 'card-1:2026-6', token: 'token', card: 'Nubank', month: 6, year: 2026 };
      document.getElementById('pay-amount').value = '10';
      sandbox.fetch = (url: string) => {
        requested.push(url);
        return later(20).then(() => ({ ok: true, json: () => Promise.resolve({}) }));
      };

      const pending = sandbox.cardsPage.handlePaySubmit({ preventDefault() {} });
      supersede();
      await pending;

      expect(toasts.map((toast) => toast.message).join()).toContain('Nubank');
      expect(sandbox.pattyCardsPay.attempts['card-1:2026-6']).toBeUndefined();
      expect(requested).toEqual(['/api/bills/pay']);
      expect(cleared).toEqual([]);
    });

    it('drops a bill answer that arrives after the month changed', async () => {
      const { sandbox, scope, document } = loadFragment('cards', { locale: 'en-US' });
      scope.activeCard = { id: 'card-1', name: 'Nubank', currency: 'BRL' };
      const answers = [later(20).then(() => 1), Promise.resolve(2)];
      sandbox.fetch = () =>
        (answers.shift() as Promise<number>).then((total) => ({
          ok: true,
          json: () => Promise.resolve({ bill: { status: 'open', payments: [] }, transactions: [], total }),
        }));
      const stale = scope.loadBillDetails();
      document.getElementById('month-select').value = '8';
      await scope.loadBillDetails();
      await stale;
      expect(scope.currentBill.total).toBe(2);
    });

    it('reads anything but an integer month 1-12 as empty text', () => {
      const { scope } = loadFragment('cards', { locale: 'en-US' });
      expect([undefined, 0, 13, -1, 6.5, '6'].map((month) => scope.monthLabel(month))).toEqual([
        '',
        '',
        '',
        '',
        '',
        '',
      ]);
      expect(scope.monthLabel(6)).toBe('June');
      expect(loadFragment('cards', { locale: 'es' }).scope.monthLabel(6)).toBe('Junio');
    });
  });
});

describe('budget.html follows the PATTY language', () => {
  const errorStateIn = async (tag: string) => {
    const { sandbox, scope, document } = loadFragment('budget', { locale: tag });
    sandbox.fetch = () => Promise.resolve({ ok: false });
    scope.formatMultiCurrency = () => {
      throw new Error('boom');
    };
    await scope.loadDashboardData();
    return document.getElementById('income-categories-list').innerHTML as string;
  };

  it('ships en, pt and es entries for every key the page asks for', () => {
    const { scope } = loadFragment('budget');
    const source = dashboardSource('budget');
    const keys = new Set([
      ...[...source.matchAll(/data-i18n="(\w+)"/g)].map((match) => match[1]),
      ...[...source.matchAll(/\btext\.(?:t|fill)\('(\w+)'/g)].map((match) => match[1]),
    ]);
    const missing = ['en', 'pt', 'es'].flatMap((locale) =>
      [...keys]
        .filter((key): key is string => key !== undefined && !(key in scope.TRANSLATIONS[locale]))
        .map((key) => `${locale}.${key}`),
    );
    expect(missing).toEqual([]);
  });

  it('has no in-place refresh logic: the shell reloads the dashboard on a language change', () => {
    expect(withoutComments(dashboardSource('budget'))).not.toMatch(/checkLocale|\/api\/status/);
  });

  it('falls back to English when the shell gives no language', () => {
    const { scope } = loadFragment('budget');
    expect(scope.text.t('header_title')).toBe(scope.TRANSLATIONS.en.header_title);
  });

  it.each(LANGUAGES)('renders in the language of window.PATTY.locale %s', async (tag, key) => {
    const { scope } = loadFragment('budget', { locale: tag });
    const table = scope.TRANSLATIONS[key];
    expect(scope.text.t('header_title')).toBe(table.header_title);
    expect(scope.text.t('reference_label')).toBe(table.reference_label);
    expect(scope.text.fill('kpi_converted_excluded', { n: 2 })).toBe(table.kpi_converted_excluded.replace('{n}', '2'));
    expect(await errorStateIn(tag)).toContain(table.error_loading_income);
  });

  it('words the header, a label and the error state differently in each language', async () => {
    const tags = LANGUAGES.map(([tag]) => tag);
    const distinct = async (read: (tag: string) => Promise<string> | string) =>
      new Set(await Promise.all(tags.map((tag) => read(tag)))).size;
    expect(await distinct((tag) => loadFragment('budget', { locale: tag }).scope.text.t('header_title'))).toBe(3);
    expect(await distinct((tag) => loadFragment('budget', { locale: tag }).scope.text.t('reference_label'))).toBe(3);
    expect(await distinct(errorStateIn)).toBe(3);
  });

  it('leaves a replacement fragment alone when a load answers after the dashboard was reloaded', async () => {
    const { sandbox, scope, document, supersede } = loadFragment('budget', { locale: 'en-US' });
    sandbox.fetch = () => later(20).then(() => ({ ok: true, json: () => Promise.resolve([]) }));
    const list = document.getElementById('income-categories-list');
    const pending = scope.loadDashboardData();
    list.innerHTML = 'replacement';
    supersede();
    await pending;
    expect(list.innerHTML).toBe('replacement');
  });

  it('starts the currency selector on the base currency the shell gives', () => {
    const { sandbox, scope, document } = loadFragment('budget', { locale: 'en-US' });
    sandbox.BASE_CURRENCY = 'USD';
    scope.initCurrencySelector();
    expect(document.getElementById('currency-select').value).toBe('USD');
    expect(scope.currentDisplayCurrency).toBe('USD');
  });

  it('keeps uncategorized transactions apart from a real category named like their label', () => {
    const { sandbox, scope, document } = loadFragment('budget', { locale: 'pt-BR' });
    const label = scope.text.t('cat_uncategorized');
    const tx = (categoryName?: string) => ({
      type: 'income',
      amount: 10,
      currency: 'BRL',
      status: 'effective',
      categoryName,
    });
    sandbox.fetch = (url: string) =>
      Promise.resolve({
        ok: true,
        json: () => Promise.resolve(url.startsWith('/api/transactions') ? { items: [tx(label), tx(undefined)] } : {}),
      });
    return scope.loadDashboardData().then(() => {
      const html = document.getElementById('income-categories-list').innerHTML as string;
      expect(html.split(`</i> ${label}`).length - 1).toBe(2);
    });
  });

  describe('the trend chart of a superseded load', () => {
    const answerAfter = (requested: string[]) => (url: string) => {
      requested.push(url);
      return later(20).then(() => ({ ok: true, json: () => Promise.resolve({ items: [] }) }));
    };

    it('stops after the budget fetch: no transaction fetch starts', async () => {
      const { sandbox, scope, charts, supersede } = loadFragment('budget', { locale: 'en-US' });
      const requested: string[] = [];
      sandbox.fetch = answerAfter(requested);
      const pending = scope.renderTrendChart(2026, 6);
      supersede();
      await pending;
      expect(requested).toEqual([expect.stringContaining('/api/budgets/status')]);
      expect(charts).toEqual([]);
    });

    it('stops after the transaction fetch: no chart is created and the replacement chart stays', async () => {
      const { sandbox, scope, charts, supersede } = loadFragment('budget', { locale: 'en-US' });
      const requested: string[] = [];
      sandbox.fetch = answerAfter(requested);
      const replacement = { destroy() {} };
      const pending = scope.renderTrendChart(2026, 6);
      await later(30);
      supersede();
      scope.trendChart = replacement;
      await pending;
      expect(requested).toHaveLength(2);
      expect(charts).toEqual([]);
      expect(scope.trendChart).toBe(replacement);
    });
  });
});

describe.each(['tags', 'dashboards'])('%s.html follows the PATTY language', (name) => {
  const loadFailureIn = async (tag: string) => {
    const { sandbox, scope, toasts } = loadFragment(name, { locale: tag });
    sandbox.fetch = () => Promise.resolve({ ok: false });
    await (name === 'tags' ? scope.loadTagsData() : scope.loadDashboards());
    return toasts.map((toast) => toast.message).join('\n');
  };
  const deleteConfirmationIn = async (tag: string) => {
    const { sandbox } = loadFragment(name, { locale: tag });
    const asked: string[] = [];
    sandbox.confirm = (message: string) => (asked.push(message), false);
    sandbox.fetch = previewingFetch(name === 'tags' ? { tag: 'work', transactions: 0 } : { dashboard: 'overview' });
    await (name === 'tags'
      ? sandbox.tagsPage.handleDeleteTag('tag-1', 'work')
      : sandbox.dashboardsPage.deleteDashboard('overview'));
    return asked[0] as string;
  };
  const emptyStateIn = (tag: string) => {
    const { scope, document } = loadFragment(name, { locale: tag });
    if (name === 'tags') {
      scope.tagsList = [];
      scope.renderTagsList();
      return document.getElementById('tags-list').innerHTML as string;
    }
    scope.dashboards = [];
    scope.renderDashboardList();
    return document.getElementById('dashboard-list').innerHTML as string;
  };
  const emptyKey = name === 'tags' ? 'empty_tags_message' : 'empty_dashboards';
  const loadErrorKey = name === 'tags' ? 'toast_load_error' : 'toast_list_error';
  const confirmKey = name === 'tags' ? 'confirm_delete_tag' : 'confirm_delete_dashboard';
  const confirmName = name === 'tags' ? 'work' : 'overview';

  it('has the same keys in en, pt and es, so no text is missing a language', () => {
    const { english, keysByLanguage, values } = tableCompleteness(name);
    expect(keysByLanguage).toEqual([english, english, english]);
    expect(values).not.toContain('');
  });

  it('ships en, pt and es entries for every key the page asks for', () => {
    expect(tableCompleteness(name).missing).toEqual([]);
  });

  it('has no locale fetch of its own and no page-local globals for the language or currency', () => {
    expect(withoutComments(dashboardSource(name))).not.toMatch(
      /checkLocale|\/api\/status|\/api\/preferences|BASE_CURRENCY|toLocale\w*\('(?:pt|en|es)/,
    );
  });

  it('falls back to English when the shell gives no language', () => {
    const { scope } = loadFragment(name);
    expect(scope.text.t(emptyKey)).toBe(scope.TRANSLATIONS.en[emptyKey]);
  });

  it.each(LANGUAGES)('renders in the language of window.PATTY.locale %s', async (tag, key) => {
    const { scope } = loadFragment(name, { locale: tag });
    const table = scope.TRANSLATIONS[key];
    expect(await loadFailureIn(tag)).toContain(table[loadErrorKey]);
    expect(await deleteConfirmationIn(tag)).toBe(fill(table[confirmKey], { name: confirmName, transactions: '0' }));
    expect(emptyStateIn(tag)).toContain(table[emptyKey]);
  });

  it('words the empty state, an error toast and the delete confirmation differently in each language', async () => {
    expect(await distinctIn(emptyStateIn)).toBe(3);
    expect(await distinctIn(loadFailureIn)).toBe(3);
    expect(await distinctIn(deleteConfirmationIn)).toBe(3);
  });

  it('leaves a replacement fragment alone when a load answers after the dashboard was reloaded', async () => {
    const { sandbox, scope, document, supersede } = loadFragment(name, { locale: 'en-US' });
    const list = document.getElementById(name === 'tags' ? 'tags-list' : 'dashboard-list');
    sandbox.fetch = () =>
      later(20).then(() => ({ ok: true, json: () => Promise.resolve([{ id: 't', name: 'stale' }]) }));
    const pending = name === 'tags' ? scope.loadTagsData() : scope.loadDashboards();
    list.innerHTML = 'replacement';
    supersede();
    await pending;
    expect(list.innerHTML).toBe('replacement');
  });

  it('shows no error and clears no loading indicator for a load that outlived its fragment', async () => {
    const { sandbox, scope, toasts, supersede } = loadFragment(name, { locale: 'en-US' });
    const cleared: string[] = [];
    scope.listLoading.classList.remove = () => cleared.push('list');
    sandbox.fetch = () => later(20).then(() => Promise.reject(new Error('offline')));
    const pending = name === 'tags' ? scope.loadTagsData() : scope.loadDashboards();
    supersede();
    await pending;
    expect(toasts).toEqual([]);
    expect(cleared).toEqual([]);
  });
});

describe('tags.html and dashboards.html texts built from data', () => {
  it('fills the created-tag toast in the page language and keeps the name verbatim', async () => {
    const { sandbox, toasts, document } = loadFragment('tags', { locale: 'es' });
    document.getElementById('tag-name').value = 'viaje $&';
    sandbox.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
    await sandbox.tagsPage.handleCreateTag({ preventDefault() {} });
    expect(toasts.map((toast) => toast.message)).toEqual(['¡Etiqueta "viaje $&" creada con éxito!']);
  });

  it('words a duplicate tag in the page language', async () => {
    const { sandbox, toasts, document } = loadFragment('tags', { locale: 'pt-BR' });
    document.getElementById('tag-name').value = 'work';
    sandbox.fetch = () =>
      Promise.resolve({ ok: false, status: 409, json: () => Promise.resolve({ error: { code: 'duplicate_name' } }) });
    await sandbox.tagsPage.handleCreateTag({ preventDefault() {} });
    expect(toasts.map((toast) => toast.message)).toEqual(['Esta tag já existe.']);
  });

  it('words any other refusal, or a body that is not JSON, as a create error', async () => {
    const answers = [
      () => Promise.resolve({ ok: false, status: 409, json: () => Promise.resolve({ error: { code: 'other' } }) }),
      () => Promise.resolve({ ok: false, status: 500, json: () => Promise.reject(new Error('not json')) }),
    ];
    for (const answer of answers) {
      const { sandbox, toasts, document } = loadFragment('tags', { locale: 'en-US' });
      document.getElementById('tag-name').value = 'work';
      sandbox.fetch = answer;
      await sandbox.tagsPage.handleCreateTag({ preventDefault() {} });
      const shown = toasts.map((toast) => toast.message).join('\n');
      expect(shown).toContain('Error creating the tag.');
      expect(shown).not.toContain('already exists');
    }
  });

  it('dates a dashboard with the shell formatter and words an unknown date in the page language', () => {
    const { scope, document } = loadFragment('dashboards', { locale: 'es' });
    scope.dashboards = [
      { name: 'a', updatedAt: '2026-06-01T12:00:00Z' },
      { name: 'b', updatedAt: null },
    ];
    scope.renderDashboardList();
    const html = document.getElementById('dashboard-list').innerHTML as string;
    expect(html).toContain('[es] 2026-06-01T12:00:00Z');
    expect(html).not.toContain(new Date('2026-06-01T12:00:00Z').toLocaleString('es'));
    expect(html).toContain('Desconocida');
  });

  it('names the dashboard in the source modal title in the page language', async () => {
    const { sandbox, document } = loadFragment('dashboards', { locale: 'pt-BR' });
    sandbox.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({ html: '<p>x</p>' }) });
    await sandbox.dashboardsPage.viewDashboardHtml('overview');
    expect(document.getElementById('modal-code-title').innerHTML).toContain('Código Fonte: overview.html');
  });
});

describe('tags.html and dashboards.html answer every action in the page language', () => {
  const refused = { ok: false, status: 500, json: () => Promise.resolve({ error: { code: 'internal' } }) };
  const accepted = { ok: true, json: () => Promise.resolve({ html: '<p>x</p>' }) };
  const offline = () => Promise.reject(new Error('offline'));

  type Action = {
    page: string;
    name: string;
    answer: unknown;
    run: (fragment: ReturnType<typeof loadFragment>, document: any) => Promise<unknown>;
    toast: string;
    fetches?: false;
    loading?: 'formLoading';
  };
  const withName = (document: any, value: string) => (document.getElementById('tag-name').value = value);
  const upload = ({ sandbox, scope }: ReturnType<typeof loadFragment>, document: any) => {
    document.getElementById('dash-name').value = 'overview';
    scope.uploadedHtmlContent = '<p>x</p>';
    return sandbox.dashboardsPage.handleUploadDashboard(submit);
  };
  const ACTIONS: Action[] = [
    {
      page: 'tags',
      name: 'load fails',
      answer: refused,
      run: ({ scope }) => scope.loadTagsData(),
      toast: 'toast_load_error',
    },
    {
      page: 'tags',
      name: 'load offline',
      answer: offline,
      run: ({ scope }) => scope.loadTagsData(),
      toast: 'toast_load_network_error',
    },
    {
      page: 'tags',
      name: 'empty name',
      fetches: false,
      answer: refused,
      run: ({ sandbox: s }, d) => (withName(d, '  '), s.tagsPage.handleCreateTag(submit)),
      toast: 'toast_name_required',
    },
    {
      page: 'tags',
      name: 'create succeeds',
      answer: { ok: true, json: () => Promise.resolve([]) },
      run: ({ sandbox: s }, d) => (withName(d, 'work'), s.tagsPage.handleCreateTag(submit)),
      toast: 'toast_success_tag_created',
    },
    {
      page: 'tags',
      name: 'create fails',
      answer: refused,
      run: ({ sandbox: s }, d) => (withName(d, 'a'), s.tagsPage.handleCreateTag(submit)),
      toast: 'toast_create_error',
    },
    {
      page: 'tags',
      name: 'create offline',
      answer: offline,
      run: ({ sandbox: s }, d) => (withName(d, 'a'), s.tagsPage.handleCreateTag(submit)),
      toast: 'toast_create_network_error',
    },
    {
      page: 'tags',
      name: 'delete succeeds',
      answer: { ok: true, json: () => Promise.resolve([]) },
      run: ({ sandbox: s }) => ((s.confirm = () => true), s.tagsPage.handleDeleteTag('t1', 'work')),
      toast: 'toast_success_tag_deleted',
    },
    {
      page: 'tags',
      name: 'delete fails',
      answer: refused,
      run: ({ sandbox: s }) => ((s.confirm = () => true), s.tagsPage.handleDeleteTag('t1', 'work')),
      toast: 'toast_delete_error',
    },
    {
      page: 'tags',
      name: 'delete offline',
      answer: offline,
      run: ({ sandbox: s }) => ((s.confirm = () => true), s.tagsPage.handleDeleteTag('t1', 'work')),
      toast: 'toast_delete_network_error',
    },
    {
      page: 'dashboards',
      name: 'list offline',
      answer: offline,
      run: ({ scope }) => scope.loadDashboards(),
      toast: 'toast_list_network_error',
    },
    {
      page: 'dashboards',
      name: 'no file',
      fetches: false,
      answer: refused,
      run: ({ sandbox: s }, d) => (
        (d.getElementById('dash-name').value = 'a'),
        s.dashboardsPage.handleUploadDashboard(submit)
      ),
      toast: 'toast_file_required',
    },
    {
      page: 'dashboards',
      name: 'upload succeeds',
      loading: 'formLoading',
      answer: { ok: true, json: () => Promise.resolve([]) },
      run: upload,
      toast: 'toast_upload_success',
    },
    {
      page: 'dashboards',
      name: 'upload fails',
      loading: 'formLoading',
      answer: refused,
      run: upload,
      toast: 'toast_upload_error',
    },
    {
      page: 'dashboards',
      name: 'upload offline',
      loading: 'formLoading',
      answer: offline,
      run: upload,
      toast: 'toast_upload_network_error',
    },
    {
      page: 'dashboards',
      name: 'source fails',
      answer: refused,
      run: ({ sandbox: s }) => s.dashboardsPage.viewDashboardHtml('overview'),
      toast: 'toast_code_error',
    },
    {
      page: 'dashboards',
      name: 'source offline',
      answer: offline,
      run: ({ sandbox: s }) => s.dashboardsPage.viewDashboardHtml('overview'),
      toast: 'toast_code_network_error',
    },
    {
      page: 'dashboards',
      name: 'delete succeeds',
      answer: { ok: true, json: () => Promise.resolve([]) },
      run: ({ sandbox: s }) => ((s.confirm = () => true), s.dashboardsPage.deleteDashboard('overview')),
      toast: 'toast_delete_success',
    },
    {
      page: 'dashboards',
      name: 'delete fails with an error object',
      answer: refused,
      run: ({ sandbox: s }) => ((s.confirm = () => true), s.dashboardsPage.deleteDashboard('overview')),
      toast: 'toast_delete_error',
    },
    {
      page: 'dashboards',
      name: 'delete offline',
      answer: offline,
      run: ({ sandbox: s }) => ((s.confirm = () => true), s.dashboardsPage.deleteDashboard('overview')),
      toast: 'toast_delete_network_error',
    },
    {
      page: 'dashboards',
      name: 'download succeeds',
      answer: accepted,
      run: ({ sandbox: s }) => (
        (s.Blob = class {}),
        (s.URL = { createObjectURL: () => 'blob:x', revokeObjectURL() {} }),
        s.dashboardsPage.downloadDashboard('overview')
      ),
      toast: 'toast_download_started',
    },
    {
      page: 'dashboards',
      name: 'download fails',
      answer: refused,
      run: ({ sandbox: s }) => s.dashboardsPage.downloadDashboard('overview'),
      toast: 'toast_download_error',
    },
    {
      page: 'dashboards',
      name: 'download offline',
      answer: offline,
      run: ({ sandbox: s }) => s.dashboardsPage.downloadDashboard('overview'),
      toast: 'toast_download_network_error',
    },
  ];
  const toastFor = (action: Action, tag: string) => {
    const fragment = loadFragment(action.page, { locale: tag });
    fragment.document.createElement = () => ({ ...makeStubElement(), click() {} });
    fragment.sandbox.fetch = typeof action.answer === 'function' ? action.answer : () => Promise.resolve(action.answer);
    return fragment;
  };
  const subjectOf = (action: Action) => (action.page === 'tags' ? 'work' : 'overview');

  describe.each(LANGUAGES)('in %s', (tag, key) => {
    it.each(ACTIONS)('$page: $name shows its toast in the page language', async (action) => {
      const fragment = toastFor(action, tag);
      await action.run(fragment, fragment.document);
      const expected = fragment.scope.TRANSLATIONS[key][action.toast].replace('{name}', subjectOf(action));
      expect(messagesOf(fragment).join('\n')).toContain(expected);
    });
  });

  it.each(ACTIONS.filter((action) => action.fetches !== false))(
    "$page: $name leaves the replacement dashboard's loading indicator alone when it answers late",
    async (action) => {
      const fragment = loadFragment(action.page, { locale: 'en-US' });
      const cleared: string[] = [];
      fragment.scope[action.loading ?? 'listLoading'].classList.remove = () => cleared.push('loading');
      const answer = action.answer;
      fragment.sandbox.fetch = () => later(20).then(() => (typeof answer === 'function' ? answer() : answer));
      const pending = action.run(fragment, fragment.document);
      fragment.supersede();
      await pending;
      expect(cleared).toEqual([]);
    },
  );

  describe.each(LANGUAGES)('a successful write in %s', (tag, key) => {
    it.each(ACTIONS.filter((action) => action.name.includes('succeeds')))(
      '$page: $name reports once, raises no error and goes on to its follow-up',
      async (action) => {
        const fragment = loadFragment(action.page, { locale: tag });
        fragment.document.createElement = () => ({ ...makeStubElement(), click() {} });
        const errors: unknown[][] = [];
        fragment.sandbox.console.error = (...args: unknown[]) => errors.push(args);
        const requested: string[] = [];
        fragment.sandbox.fetch = (url: string, init?: { method?: string }) => (
          requested.push(`${init?.method ?? 'GET'} ${url}`),
          Promise.resolve(action.answer)
        );
        await action.run(fragment, fragment.document);
        const success = fragment.scope.TRANSLATIONS[key][action.toast].replace('{name}', subjectOf(action));
        expect(messagesOf(fragment)).toEqual([success]);
        expect(errors).toEqual([]);
        const list = action.page === 'tags' ? '/api/tags' : '/api/dashboards';
        expect(requested.filter((request) => request === `GET ${list}`)).toHaveLength(
          action.name.startsWith('download') ? 0 : 1,
        );
      },
    );
  });

  it.each(ACTIONS.filter((action) => action.fetches !== false && !/^(load|list|source)/.test(action.name)))(
    "$page: $name still reports in its own words when the next dashboard's script replaced the page",
    async (action) => {
      const fragment = loadFragment(action.page, { locale: 'en-US' });
      fragment.document.createElement = () => ({ ...makeStubElement(), click() {} });
      const own = fragment.scope.TRANSLATIONS.en[action.toast] as string;
      const answer = action.answer;
      fragment.sandbox.fetch = () => later(20).then(() => (typeof answer === 'function' ? answer() : answer));
      const pending = action.run(fragment, fragment.document);
      fragment.replaceWith(action.page === 'tags' ? 'dashboards' : 'tags');
      await pending;
      const expected = own.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace('{name}', '.+?');
      const shown = messagesOf(fragment).join('\n');
      expect(shown).toMatch(new RegExp(expected));
      expect(shown).not.toMatch(/toast_/);
    },
  );

  it.each([
    ['the answer', 0],
    ['its body', 5],
  ])('does not open the source modal when %s arrives after the dashboard was reloaded', async (_late, reloadAfter) => {
    const { sandbox, scope, document, supersede } = loadFragment('dashboards', { locale: 'en-US' });
    const opened: string[] = [];
    scope.openModal = (id: string) => opened.push(id);
    const body = () => later(20).then(() => ({ html: '<p>x</p>' }));
    sandbox.fetch = () =>
      reloadAfter === 0 ? later(20).then(() => accepted) : Promise.resolve({ ok: true, json: body });
    const pending = sandbox.dashboardsPage.viewDashboardHtml('overview');
    await later(reloadAfter);
    supersede();
    await pending;
    expect(document.getElementById('modal-code-title').innerHTML).toBe('');
    expect(opened).toEqual([]);
  });

  it('keeps dollar-sign tokens and the markup of a dashboard name verbatim in the toast', async () => {
    const { sandbox, toasts } = loadFragment('dashboards', { locale: 'en-US' });
    sandbox.confirm = () => true;
    sandbox.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
    await sandbox.dashboardsPage.deleteDashboard('a $& <b>');
    expect(toasts.map((toast) => toast.message)).toEqual(['Dashboard "a $& <b>" deleted successfully!']);
  });

  describe.each([
    ['tags', ['data-i18n', 'data-i18n-placeholder']],
    ['dashboards', ['data-i18n', 'data-i18n-placeholder', 'data-i18n-title', 'data-i18n-aria-label']],
  ])('the static text of %s.html', (page, kinds) => {
    const WRITTEN_TO = {
      'data-i18n': (node: MarkupNode) => node.textContent,
      'data-i18n-placeholder': (node: MarkupNode) => node.placeholder,
      'data-i18n-title': (node: MarkupNode) => node.attributes.title,
      'data-i18n-aria-label': (node: MarkupNode) => node.attributes['aria-label'],
    } as Record<string, (node: MarkupNode) => string | undefined>;

    it.each(LANGUAGES)('is written in the language of %s when the page loads', (tag, key) => {
      const { scope, markupNodes } = loadFragment(page as string, { locale: tag, markup: true });
      const table = scope.TRANSLATIONS[key];
      const checked = (kinds as string[]).flatMap((kind) =>
        markupNodes
          .filter((node) => kind in node.attributes)
          .map((node) => ({ shown: WRITTEN_TO[kind]?.(node), expected: table[node.attributes[kind] as string] })),
      );
      expect(checked.length).toBeGreaterThan(5);
      expect(checked.filter(({ shown, expected }) => shown !== expected)).toEqual([]);
    });

    it('differs between the three languages for the heading, a label and the placeholder', () => {
      const heading = (tag: string) => {
        const { markupNodes } = loadFragment(page as string, { locale: tag, markup: true });
        return markupNodes
          .filter((node) => 'data-i18n' in node.attributes || 'data-i18n-placeholder' in node.attributes)
          .map((node) => node.textContent || node.placeholder)
          .join('|');
      };
      expect(new Set(LANGUAGES.map(([tag]) => heading(tag))).size).toBe(3);
    });
  });

  it('dates a dashboard with the shell formatter in every language', () => {
    const dateIn = (tag: string) => {
      const { scope, document } = loadFragment('dashboards', { locale: tag });
      scope.dashboards = [{ name: 'a', updatedAt: '2026-06-01T12:00:00Z' }];
      scope.renderDashboardList();
      return document.getElementById('dashboard-list').innerHTML as string;
    };
    expect(dateIn('pt-BR')).toContain('[pt-BR] 2026-06-01T12:00:00Z');
    expect(dateIn('pt-BR')).not.toContain(new Date('2026-06-01T12:00:00Z').toLocaleString('pt-BR'));
    expect(dateIn('en-US')).toContain('[en-US] 2026-06-01T12:00:00Z');
  });
});

describe('a request that outlives its page keeps that page’s own words', () => {
  const answerLate = () => later(20).then(() => ({ ok: true, json: () => Promise.resolve([]) }));
  const messagesOfToasts = (toasts: { message: string }[]) => toasts.map((toast) => toast.message);

  it.each([
    ['tags', 'en-US', 'en'],
    ['dashboards', 'en-US', 'en'],
    ['tags', 'pt-BR', 'pt'],
    ['dashboards', 'es', 'es'],
  ])(
    'cards: a deleted charge, with %s replacing the page (%s), is reported in Cards own words',
    async (next, locale, language) => {
      const { sandbox, scope, toasts, replaceWith } = loadFragment('cards', { locale });
      sandbox.confirm = () => true;
      scope.activeCard = { id: 'card-1', name: 'Nubank', currency: 'BRL' };
      sandbox.fetch = answerLate;

      const pending = sandbox.cardsPage.deleteTx('tx-1', 'Coffee');
      replaceWith(next);
      await pending;

      expect(messagesOfToasts(toasts)).toEqual([
        scope.TRANSLATIONS[language].toast_charge_deleted.replace('{description}', 'Coffee'),
      ]);
      expect(messagesOfToasts(toasts)[0]).not.toMatch(/^toast_/);
    },
  );

  it('cards: a payment that completes after both other dashboards ran still names the card', async () => {
    const { sandbox, scope, toasts, document, replaceWith } = loadFragment('cards', { locale: 'pt-BR' });
    scope.activeCard = { id: 'card-1', name: 'Nubank', currency: 'BRL' };
    scope.payTarget = { key: 'card-1:2026-6', token: 'token', card: 'Nubank', month: 6, year: 2026 };
    document.getElementById('pay-amount').value = '10';
    sandbox.fetch = answerLate;

    const pending = sandbox.cardsPage.handlePaySubmit({ preventDefault() {} });
    replaceWith('tags');
    replaceWith('dashboards');
    await pending;

    expect(messagesOfToasts(toasts)).toEqual([
      scope.TRANSLATIONS.pt.toast_payment_recorded.replace('{card}', 'Nubank'),
    ]);
    expect(messagesOfToasts(toasts)[0]).not.toMatch(/^toast_/);
  });

  it('budget: a load failing after both other dashboards ran leaves the page untouched, in its own words', async () => {
    const { sandbox, scope, document, replaceWith } = loadFragment('budget', { locale: 'pt-BR' });
    const list = document.getElementById('income-categories-list');
    sandbox.fetch = () => later(20).then(() => Promise.reject(new Error('offline')));

    const pending = scope.loadDashboardData();
    replaceWith('tags');
    replaceWith('dashboards');
    await pending;

    expect(list.innerHTML).toContain(scope.TRANSLATIONS.pt.loading_incomes);
    expect(list.innerHTML).not.toContain(scope.TRANSLATIONS.pt.error_loading_income);
    expect(list.innerHTML).not.toContain('error_loading_income');
    expect(scope.text.t('error_loading_income')).toBe(scope.TRANSLATIONS.pt.error_loading_income);
    expect(scope.categoryLabel(scope.UNCATEGORIZED_KEY)).toBe(scope.TRANSLATIONS.pt.cat_uncategorized);
  });
});

// What differs between the two pages in the checks they share.
const MIGRATED_PAGES = [
  {
    name: 'overview',
    headingKey: 'overview_title',
    load: (fragment: Fragment) => fragment.scope.loadDashboardData(),
    listId: 'kpi-income-val',
    loadingOverlay: (fragment: Fragment) => fragment.document.getElementById('dashboard-loading'),
    // Keys the page reaches through a table of its own (account types).
    tableKeys: ['account_type_checking', 'account_type_savings', 'account_type_wallet', 'account_type_investment'],
    // Keys a translation may leave identical to English: a symbol or a cognate, nothing else.
    sameAsEnglish: {
      pt: ['net_worth_unavailable'],
      es: ['category_general', 'net_worth_unavailable', 'toast_confirm_error'],
    },
  },
  {
    name: 'pending',
    headingKey: 'pending_title',
    load: (fragment: Fragment) => fragment.scope.fetchDashboardData(false),
    listId: 'table-body',
    loadingOverlay: (fragment: Fragment) => fragment.scope.tableLoading,
    // The filters' labels.
    tableKeys: [
      'filter_categories',
      'filter_no_categories',
      'filter_categories_count_one',
      'filter_categories_count_other',
      'filter_accounts',
      'filter_no_accounts',
      'filter_accounts_count_one',
      'filter_accounts_count_other',
    ],
    sameAsEnglish: { pt: [], es: [] },
  },
  {
    name: 'accounts',
    headingKey: 'page_title',
    load: (fragment: Fragment) => fragment.scope.fetchInitialData(),
    listId: 'accounts-container',
    loadingOverlay: (fragment: Fragment) => fragment.document.getElementById('accounts-loading'),
    // Keys the page reaches through a variable: the net-worth count, type and action titles, each write's wording.
    tableKeys: [
      'nw_excluded_one',
      'nw_excluded_other',
      'type_transfer',
      'action_edit',
      'action_delete',
      'bill_payment_not_editable',
      'bill_payment_not_deletable',
      'toast_add_error',
      'toast_transfer_error',
      'toast_edit_error',
      'toast_delete_error',
      'error_add_fallback',
      'error_transfer_fallback',
      'error_edit_fallback',
      'error_delete_fallback',
    ],
    sameAsEnglish: { pt: ['type_investment'], es: [] },
  },
  {
    name: 'categories',
    headingKey: 'page_title',
    load: (fragment: Fragment) => fragment.scope.loadData(),
    listId: 'income-tree-list',
    loadingOverlay: (fragment: Fragment) => fragment.document.getElementById('list-loading'),
    tableKeys: [
      'toast_category_created',
      'toast_subcategory_created',
      'toast_category_deleted',
      'toast_subcategory_deleted',
      'error_create_category_fallback',
      'error_create_subcategory_fallback',
      'error_delete_category_fallback',
      'error_delete_subcategory_fallback',
      'error_duplicate_category',
      'error_duplicate_subcategory',
      'error_category_in_use',
      'error_subcategory_in_use',
      'error_default_read_only',
      'error_ambiguous_subcategory',
      'error_unknown_category',
      'error_unknown_subcategory',
    ],
    sameAsEnglish: { pt: [], es: [] },
  },
  {
    name: 'comparative',
    headingKey: 'page_title',
    load: (fragment: Fragment) => fragment.scope.loadDashboardData(),
    listId: 'income-categories-list',
    loadingOverlay: (fragment: Fragment) => fragment.document.getElementById('panels-loading'),
    // The page's empty answer is an empty page of transactions.
    emptyReply: EMPTY_PAGE,
    // Keys the page reaches through a table of its own (the status of an entry, the empty list of a kind).
    tableKeys: ['status_effective', 'status_pending', 'empty_income', 'empty_expense'],
    sameAsEnglish: { pt: [], es: [] },
  },
  {
    name: 'projections',
    headingKey: 'page_title',
    load: (fragment: Fragment) => fragment.scope.loadDashboardData(),
    listId: 'heatmap-income-body',
    loadingOverlay: (fragment: Fragment) => fragment.document.getElementById('heatmap-loading'),
    emptyReply: EMPTY_PAGE,
    tableKeys: ['empty_income', 'empty_expense'],
    sameAsEnglish: { pt: ['total'], es: ['total'] },
  },
];
const LOAD_ERROR_KEY = 'toast_load_error';

describe.each(MIGRATED_PAGES)('$name.html follows the PATTY language', (page) => {
  const { name, headingKey, load, listId, loadingOverlay } = page;
  const emptyReply = 'emptyReply' in page ? page.emptyReply : [];
  const loadFailureIn = async (tag: string) => {
    const fragment = loadFragment(name, { locale: tag });
    fragment.sandbox.fetch = () => Promise.resolve({ ok: false, json: () => Promise.resolve({}) });
    await load(fragment);
    return fragment.toasts.map((toast) => toast.message).join('\n');
  };

  it('has the same keys in en, pt and es, so no text is missing a language', () => {
    const { english, keysByLanguage, values } = tableCompleteness(name);
    expect(keysByLanguage).toEqual([english, english, english]);
    expect(values).not.toContain('');
  });

  it('ships en, pt and es entries for every key the page asks for', () => {
    expect(tableCompleteness(name, page.tableKeys).missing).toEqual([]);
  });

  it('has no locale fetch of its own, no copied tables and no page-local globals for language or currency', () => {
    const source = withoutComments(dashboardSource(name));
    expect(source).not.toMatch(
      /checkLocale|translatePage|currentLocale|\/api\/status|\/api\/preferences|BASE_CURRENCY|DEFAULT_CURRENCY|toLocale\w*\(|new Intl\.|LOCALE_BY_TAG/,
    );
    expect(source).not.toMatch(/tooltip_|menu_dashboards|heatmap_|modal_new_tx_title/);
    expect(source).not.toMatch(/id="toast|class="toast|toast-container|toast-box|showToast|\.toast \{/);
  });

  it('falls back to English when the shell gives no language', () => {
    const { scope } = loadFragment(name);
    expect(scope.text.t(headingKey)).toBe(scope.TRANSLATIONS.en[headingKey]);
  });

  it.each(LANGUAGES)('renders in the language of window.PATTY.locale %s', async (tag, key) => {
    const { scope } = loadFragment(name, { locale: tag });
    expect(scope.text.t(headingKey)).toBe(scope.TRANSLATIONS[key][headingKey]);
    expect(await loadFailureIn(tag)).toContain(scope.TRANSLATIONS[key][LOAD_ERROR_KEY]);
  });

  it('words the heading and the load error differently in each language', async () => {
    expect(await distinctIn((tag) => loadFragment(name, { locale: tag }).scope.text.t(headingKey))).toBe(3);
    expect(await distinctIn(loadFailureIn)).toBe(3);
  });

  it('words every key differently from English in pt and es, except the named cognates', () => {
    const { scope } = loadFragment(name);
    const english: Record<string, string> = scope.TRANSLATIONS.en;
    const identicalIn = (key: 'pt' | 'es') =>
      Object.keys(english).filter((word) => scope.TRANSLATIONS[key][word] === english[word]);
    expect({ pt: identicalIn('pt'), es: identicalIn('es') }).toEqual(page.sameAsEnglish);
  });

  it('leaves a replacement fragment alone when a load answers after the dashboard was reloaded', async () => {
    const fragment = loadFragment(name, { locale: 'en-US' });
    const list = fragment.document.getElementById(listId);
    list.innerHTML = 'replacement';
    list.textContent = 'replacement';
    fragment.sandbox.fetch = () => later(20).then(() => ({ ok: true, json: () => Promise.resolve(emptyReply) }));
    const pending = load(fragment);
    fragment.supersede();
    await pending;
    expect(list.innerHTML).toBe('replacement');
    expect(list.textContent).toBe('replacement');
  });

  it('shows no error and clears no loading indicator for a load that outlived its fragment', async () => {
    const fragment = loadFragment(name, { locale: 'en-US' });
    const cleared: string[] = [];
    loadingOverlay(fragment).classList.remove = () => cleared.push('loading');
    fragment.sandbox.fetch = () => later(20).then(() => Promise.reject(new Error('offline')));
    const pending = load(fragment);
    fragment.supersede();
    await pending;
    expect(fragment.toasts).toEqual([]);
    expect(cleared).toEqual([]);
  });

  it('shows no load error for an older load that fails after a newer one succeeded', async () => {
    const fragment = loadFragment(name, { locale: 'en-US' });
    fragment.document.getElementById('expensePieChart').getContext = () => ({ clearRect() {}, fillText() {} });
    fragment.sandbox.fetch = () => later(40).then(() => Promise.reject(new Error('offline')));
    const older = load(fragment);
    fragment.sandbox.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve(emptyReply) });
    const newer = load(fragment);
    await Promise.all([older, newer]);
    expect(fragment.toasts).toEqual([]);
  });

  describe('the static text', () => {
    const WRITTEN_TO = {
      'data-i18n': (node: MarkupNode) => node.textContent,
      'data-i18n-placeholder': (node: MarkupNode) => node.placeholder,
      'data-i18n-title': (node: MarkupNode) => node.attributes.title,
      'data-i18n-aria-label': (node: MarkupNode) => node.attributes['aria-label'],
    } as Record<string, (node: MarkupNode) => string | undefined>;

    it.each(LANGUAGES)('is written in the language of %s when the page loads', (tag, key) => {
      const { scope, markupNodes } = loadFragment(name, { locale: tag, markup: true });
      const table = scope.TRANSLATIONS[key];
      const checked = Object.keys(WRITTEN_TO).flatMap((kind) =>
        markupNodes
          .filter((node) => kind in node.attributes)
          .map((node) => ({ shown: WRITTEN_TO[kind]?.(node), expected: table[node.attributes[kind] as string] })),
      );
      const declared = dashboardSource(name).match(/\bdata-i18n(?:-placeholder|-title|-aria-label)?="/g) ?? [];
      expect(checked).toHaveLength(declared.length);
      expect(checked.filter(({ shown, expected }) => shown !== expected)).toEqual([]);
    });
  });
});

// The fixtures of the overview and pending sections.
const RENT = 'Rent';
const TX_ID = 'tx-1';
const ACCOUNT = 'Main';
const CARD = 'Visa';
const REFUSAL = 'Refused by the server';
const PENDING_DAY = '2026-09-05';
// A bill of the September cycle that falls due in October: a due date re-derived from the cycle would be wrong.
const CYCLE_BILL = { month: 9, year: 2026, dueDate: '2026-10-08' };
const tx = (overrides: Record<string, unknown> = {}) => ({
  id: TX_ID,
  description: RENT,
  accountName: ACCOUNT,
  date: PENDING_DAY,
  status: 'pending',
  type: 'expense',
  amount: 10,
  currency: 'USD',
  ...overrides,
});
// A day, month only, the way each language writes it.
const shortDateByTag = (day: string): Record<string, string> =>
  Object.fromEntries(
    LANGUAGES.map(([tag]) => [
      tag,
      new Intl.DateTimeFormat(tag, { day: '2-digit', month: '2-digit', timeZone: 'UTC' }).format(new Date(day)),
    ]),
  );
const SHORT_DATE_BY_TAG = shortDateByTag(PENDING_DAY);
const DUE_DATE_BY_TAG = shortDateByTag(CYCLE_BILL.dueDate);

describe('pending.html reload', () => {
  it('loads no list when the filters answer after the dashboard was replaced', async () => {
    const fragment = loadFragment('pending', { locale: 'en-US' });
    const { requested, fetch } = recording((_url, _init) => later(20).then(accepted));
    fragment.sandbox.fetch = fetch;
    const pending = fragment.scope.reload();
    fragment.supersede();
    await pending;
    expect(requested.filter((url) => url.startsWith('/api/transactions'))).toEqual([]);
    expect(fragment.toasts).toEqual([]);
  });
});

describe('overview.html and pending.html answer every action in the page language', () => {
  const refusedWith = (message?: string) => () =>
    Promise.resolve({
      ok: false,
      status: 409,
      json: () => (message ? Promise.resolve({ error: { message } }) : Promise.reject(new Error('not json'))),
    });
  // A validation refusal as the API sends it: the reasons travel as `issues`, never as a `message`.
  const refusedWithIssue = (issue: string) => () =>
    Promise.resolve({
      ok: false,
      status: STATUS.unprocessable,
      json: () => Promise.resolve(parsedError(STATUS.unprocessable, validation([issue]))),
    });
  const offline = () => Promise.reject(new Error('offline'));

  type Action = {
    page: 'overview' | 'pending';
    name: string;
    answer: (url: string, init?: { method?: string }) => Promise<unknown>;
    run: (fragment: Fragment) => Promise<unknown>;
    // The one write the action sends.
    request: Sent;
    // The page's wording of the outcome, with its placeholders filled.
    expected: (table: Record<string, string>) => string;
    loading: (fragment: Fragment) => { classList: { remove: (name: string) => void } };
  };

  // The write itself answers `answer`; everything the page asks for afterwards answers an empty list.
  const answering = (write: Action['answer']) => (url: string, init?: { method?: string }) =>
    init?.method ? write(url, init) : accepted();

  const CONFIRM_URL = `/api/transactions/${TX_ID}/confirm`;
  const MODAL_INPUTS = { id: TX_ID, date: PENDING_DAY, amount: '12.5' };
  const confirmOverview = (fragment: Fragment) => fragment.sandbox.overviewPage.confirmPendingTransaction(TX_ID, RENT);
  const confirmPending = (fragment: Fragment) => {
    fragment.document.getElementById('confirm-tx-id').value = MODAL_INPUTS.id;
    fragment.document.getElementById('confirm-tx-desc').textContent = RENT;
    fragment.document.getElementById('confirm-tx-date').value = MODAL_INPUTS.date;
    fragment.document.getElementById('confirm-tx-amount').value = MODAL_INPUTS.amount;
    return fragment.sandbox.pendingPage.handleConfirmSubmit(submit);
  };
  const deletePending = (fragment: Fragment) => {
    fragment.sandbox.confirm = () => true;
    return fragment.sandbox.pendingPage.deleteTx(TX_ID, RENT);
  };
  const deleteCardPending = (fragment: Fragment) => {
    fragment.scope.allTransactions = [{ id: TX_ID, cardName: CARD, description: RENT }];
    return deletePending(fragment);
  };
  const overviewConfirmRequest: Sent = { method: 'POST', url: CONFIRM_URL };
  const pendingConfirmRequest: Sent = {
    method: 'POST',
    url: CONFIRM_URL,
    body: { date: MODAL_INPUTS.date, amount: Number(MODAL_INPUTS.amount) },
  };
  const deleteRequest: Sent = { method: 'DELETE', url: `/api/accounts/transactions/${TX_ID}`, body: {} };
  const deleteCardRequest: Sent = { method: 'DELETE', url: `/api/credit-cards/transactions/${TX_ID}`, body: {} };
  const overviewLoading = (fragment: Fragment) => fragment.document.getElementById('pending-widget-loading');
  const pendingLoading = (fragment: Fragment) => fragment.scope.tableLoading;
  const rent = { description: RENT };

  const ACTIONS: Action[] = [
    {
      page: 'overview',
      name: 'confirm succeeds',
      answer: accepted,
      run: confirmOverview,
      request: overviewConfirmRequest,
      expected: (t) => fill(t.toast_confirm_success as string, rent),
      loading: overviewLoading,
    },
    {
      page: 'overview',
      name: 'confirm refused with a server message',
      answer: refusedWithIssue(REFUSAL),
      run: confirmOverview,
      request: overviewConfirmRequest,
      expected: (t) => fill(t.toast_confirm_error as string, { message: REFUSAL }),
      loading: overviewLoading,
    },
    {
      page: 'overview',
      name: 'confirm refused without a message',
      answer: refusedWith(),
      run: confirmOverview,
      request: overviewConfirmRequest,
      expected: (t) => fill(t.toast_confirm_error as string, { message: t.error_confirm_fallback as string }),
      loading: overviewLoading,
    },
    {
      page: 'overview',
      name: 'confirm offline',
      answer: offline,
      run: confirmOverview,
      request: overviewConfirmRequest,
      expected: (t) => t.toast_confirm_network_error as string,
      loading: overviewLoading,
    },
    {
      page: 'pending',
      name: 'confirm succeeds',
      answer: accepted,
      run: confirmPending,
      request: pendingConfirmRequest,
      expected: (t) => fill(t.toast_confirm_success as string, rent),
      loading: pendingLoading,
    },
    {
      page: 'pending',
      name: 'confirm refused with a server message',
      answer: refusedWithIssue(REFUSAL),
      run: confirmPending,
      request: pendingConfirmRequest,
      expected: (t) => fill(t.toast_confirm_error as string, { message: REFUSAL }),
      loading: pendingLoading,
    },
    {
      page: 'pending',
      name: 'confirm refused without a message',
      answer: refusedWith(),
      run: confirmPending,
      request: pendingConfirmRequest,
      expected: (t) => fill(t.toast_confirm_error as string, { message: t.error_confirm_fallback as string }),
      loading: pendingLoading,
    },
    {
      page: 'pending',
      name: 'confirm offline',
      answer: offline,
      run: confirmPending,
      request: pendingConfirmRequest,
      expected: (t) => t.toast_network_error as string,
      loading: pendingLoading,
    },
    {
      page: 'pending',
      name: 'delete succeeds',
      answer: accepted,
      run: deletePending,
      request: deleteRequest,
      expected: (t) => fill(t.toast_delete_success as string, rent),
      loading: pendingLoading,
    },
    {
      page: 'pending',
      name: 'delete of a card transaction succeeds',
      answer: accepted,
      run: deleteCardPending,
      request: deleteCardRequest,
      expected: (t) => fill(t.toast_delete_success as string, rent),
      loading: pendingLoading,
    },
    {
      page: 'pending',
      name: 'delete refused with a server message',
      answer: refusedWithIssue(REFUSAL),
      run: deletePending,
      request: deleteRequest,
      expected: (t) => fill(t.toast_delete_error as string, { message: REFUSAL }),
      loading: pendingLoading,
    },
    {
      page: 'pending',
      name: 'delete refused without a message',
      answer: refusedWith(),
      run: deletePending,
      request: deleteRequest,
      expected: (t) => fill(t.toast_delete_error as string, { message: t.error_delete_fallback as string }),
      loading: pendingLoading,
    },
    {
      page: 'pending',
      name: 'delete offline',
      answer: offline,
      run: deletePending,
      request: deleteRequest,
      expected: (t) => t.toast_network_error as string,
      loading: pendingLoading,
    },
  ];

  const fragmentFor = (action: Action, tag: string) => {
    const fragment = loadFragment(action.page, { locale: tag });
    fragment.document.getElementById('expensePieChart').getContext = () => ({ clearRect() {}, fillText() {} });
    const { requested, writes, fetch } = recording(answering(action.answer));
    fragment.sandbox.fetch = fetch;
    return { ...fragment, requested, writes };
  };

  describe.each(LANGUAGES)('in %s', (tag, key) => {
    it.each(ACTIONS)('$page: $name sends its request and shows its toast in the page language', async (action) => {
      const fragment = fragmentFor(action, tag);
      await action.run(fragment);
      expect(fragment.writes).toEqual([action.request]);
      expect(messagesOf(fragment)).toEqual([action.expected(fragment.scope.TRANSLATIONS[key])]);
      expect(messagesOf(fragment)[0]).not.toMatch(/^(toast|error)_/);
    });
  });

  it.each(ACTIONS)(
    '$page: $name leaves the replacement dashboard alone: no reload, no loading indicator',
    async (action) => {
      const fragment = fragmentFor(action, 'en-US');
      const cleared: string[] = [];
      action.loading(fragment).classList.remove = () => cleared.push('loading');
      const answer = fragment.sandbox.fetch;
      fragment.sandbox.fetch = (url: string, init?: Init) => later(20).then(() => answer(url, init));
      const pending = action.run(fragment);
      fragment.supersede();
      await pending;
      expect(cleared).toEqual([]);
      expect(fragment.requested).toEqual([action.request.url]);
    },
  );

  it.each(ACTIONS)(
    "$page: $name still reports in its own words when the next dashboard's script replaced the page",
    async (action) => {
      const fragment = fragmentFor(action, 'pt-BR');
      const answer = fragment.sandbox.fetch;
      fragment.sandbox.fetch = (url: string, init?: { method?: string }) => later(20).then(() => answer(url, init));
      const pending = action.run(fragment);
      fragment.replaceWith('tags');
      fragment.replaceWith('dashboards');
      await pending;
      expect(messagesOf(fragment)).toEqual([action.expected(fragment.scope.TRANSLATIONS.pt)]);
    },
  );

  it.each(LANGUAGES)('pending: asks for the delete confirmation in the language of %s', async (tag, key) => {
    const fragment = loadFragment('pending', { locale: tag });
    const asked: string[] = [];
    fragment.sandbox.confirm = (message: string) => (asked.push(message), false);
    fragment.sandbox.fetch = previewingFetch({ description: `${RENT} $& <b>` });
    await fragment.sandbox.pendingPage.deleteTx(TX_ID, RENT);
    expect(asked).toEqual([
      fill(fragment.scope.TRANSLATIONS[key].confirm_delete_transaction, { description: `${RENT} $& <b>` }),
    ]);
  });

  it('pending: words the delete confirmation differently in each language', async () => {
    const asked = await Promise.all(
      LANGUAGES.map(async ([tag]) => {
        const fragment = loadFragment('pending', { locale: tag });
        let message = '';
        fragment.sandbox.confirm = (text: string) => ((message = text), false);
        fragment.sandbox.fetch = previewingFetch({ description: RENT });
        await fragment.sandbox.pendingPage.deleteTx(TX_ID, RENT);
        return message;
      }),
    );
    expect(new Set(asked).size).toBe(3);
  });

  it('pending: sends only the preview when the confirmation is declined', async () => {
    const fragment = loadFragment('pending', { locale: 'en-US' });
    const requested: string[] = [];
    const preview = previewingFetch({ description: RENT });
    fragment.sandbox.confirm = () => false;
    fragment.sandbox.fetch = (url: string) => (requested.push(url), preview());
    await fragment.sandbox.pendingPage.deleteTx(TX_ID, RENT);
    expect(requested).toEqual([`/api/accounts/transactions/${TX_ID}`]);
    expect(fragment.toasts).toEqual([]);
  });
});

describe('overview.html texts built from data', () => {
  const dayDetailsIn = (tag: string, transactions: unknown[]) => {
    const { scope, document } = loadFragment('overview', { locale: tag });
    scope.selectedMonth = 9;
    scope.allTransactions = transactions;
    scope.updateDayDetails(5, PENDING_DAY);
    return {
      title: document.getElementById('calendar-details-title').innerHTML as string,
      body: document.getElementById('calendar-details-content').innerHTML as string,
      table: scope.TRANSLATIONS,
    };
  };

  it.each(LANGUAGES)('words the day heading, its empty state and the status badge in %s', (tag, key) => {
    const empty = dayDetailsIn(tag, []);
    expect(empty.body).toContain(empty.table[key].day_entries_empty);
    const full = dayDetailsIn(tag, [tx({ status: 'effective', categoryName: undefined })]);
    expect(full.body).toContain(full.table[key].status_effective);
    expect(full.body).toContain(full.table[key].category_general);
    expect(dayDetailsIn(tag, [tx({ status: 'pending' })]).body).toContain(full.table[key].status_pending);
  });

  it('dates the day heading with the shell formatter, so the order of day and month follows the language', () => {
    expect(dayDetailsIn('en-US', []).title).toContain('Entries (09/05)');
    expect(dayDetailsIn('pt-BR', []).title).toContain('Lançamentos (05/09)');
    expect(dayDetailsIn('es', []).title).toContain('Movimientos (5/9)');
  });

  it.each(LANGUAGES)('words the account types in %s', (tag, key) => {
    const { scope, document } = loadFragment('overview', { locale: tag });
    const table = scope.TRANSLATIONS[key];
    scope.accounts = [
      { name: ACCOUNT, type: 'checking', balance: 5, currency: 'USD' },
      { name: 'Reserve', type: 'savings', balance: 3, currency: 'USD' },
    ];
    scope.renderAccountsWidget();
    const accountsHtml = document.getElementById('widget-accounts-body').innerHTML as string;
    expect(accountsHtml).toContain(table.account_type_checking);
    expect(accountsHtml).toContain(table.account_type_savings);
  });

  describe('the credit card bills', () => {
    const billsIn = (tag: string, status: string) => {
      const { scope, document } = loadFragment('overview', { locale: tag });
      scope.creditCards = [{ name: CARD, currency: 'USD' }];
      scope.renderCardsWidget([{ cardName: CARD, data: { bill: { ...CYCLE_BILL, status }, total: 4 } }]);
      return { html: document.getElementById('widget-cards-body').innerHTML as string, table: scope.TRANSLATIONS };
    };

    it.each(LANGUAGES)('dates the due line with the shell formatter and words a paid bill in %s', (tag, key) => {
      const { html, table } = billsIn(tag, 'paid');
      expect(html).toContain(table[key].bill_due.replace('{date}', DUE_DATE_BY_TAG[tag]));
      expect(html).toContain(table[key].bill_paid);
      expect(html).not.toContain(table[key].bill_open);
    });

    it.each(LANGUAGES)('words an open bill in %s', (tag, key) => {
      const { html, table } = billsIn(tag, 'open');
      expect(html).toContain(table[key].bill_open);
      expect(html).not.toContain(table[key].bill_paid);
    });

    it.each(LANGUAGES)('leaves the due line out of a card with no bill for the cycle, in %s', (tag, key) => {
      const { scope, document } = loadFragment('overview', { locale: tag });
      scope.creditCards = [{ name: CARD, currency: 'USD' }];
      scope.renderCardsWidget([{ cardName: CARD, data: { bill: { month: 9, year: 2026, status: 'open' }, total: 0 } }]);
      const html = document.getElementById('widget-cards-body').innerHTML as string;
      expect(html).toContain(CARD);
      expect(html).toContain(scope.TRANSLATIONS[key].bill_open);
      expect(html).not.toContain(scope.TRANSLATIONS[key].bill_due.replace('{date}', ''));
    });
  });

  it.each(LANGUAGES)('words the net-worth badge when no total came back, in %s', (tag, key) => {
    const { scope, document } = loadFragment('overview', { locale: tag });
    const table = scope.TRANSLATIONS[key];
    scope.consolidatedNetWorth = null;
    scope.renderNetWorth();
    const html = document.getElementById('net-worth-summary').innerHTML as string;
    expect(html).toContain(table.net_worth_label);
    expect(html).toContain(table.net_worth_unavailable);
  });

  it.each(LANGUAGES)('words the empty widgets in %s', (tag, key) => {
    const { scope, document } = loadFragment('overview', { locale: tag });
    const table = scope.TRANSLATIONS[key];
    scope.accounts = [];
    scope.allTransactions = [];
    scope.renderAccountsWidget();
    scope.renderCardsWidget([]);
    scope.renderPendingWidget();
    expect(document.getElementById('widget-accounts-body').innerHTML).toContain(table.accounts_empty);
    expect(document.getElementById('widget-cards-body').innerHTML).toContain(table.cards_empty);
    expect(document.getElementById('pending-items-container').innerHTML).toContain(table.pending_empty);
  });

  it.each(LANGUAGES)('shows a pending entry with its date and action in %s', (tag, key) => {
    const { scope, document } = loadFragment('overview', { locale: tag });
    scope.allTransactions = [tx({ categoryName: 'Food' })];
    scope.renderPendingWidget();
    const html = document.getElementById('pending-items-container').innerHTML as string;
    expect(html).toContain(scope.TRANSLATIONS[key].btn_confirm);
    expect(html).toContain(SHORT_DATE_BY_TAG[tag]);
    expect(html).toContain(`overviewPage.confirmPendingTransaction('${TX_ID}', '${RENT}')`);
  });

  it.each(LANGUAGES)('draws the empty chart state in %s', (tag, key) => {
    const { scope, document } = loadFragment('overview', { locale: tag });
    const drawn: string[] = [];
    document.getElementById('expensePieChart').getContext = () => ({
      clearRect() {},
      fillText: (message: string) => drawn.push(message),
    });
    scope.allTransactions = [];
    scope.renderCategoryChart();
    expect(drawn).toEqual([scope.TRANSLATIONS[key].no_expenses_month]);
  });

  it('keeps uncategorized expenses apart from a real category named like their label', () => {
    const { scope, charts } = loadFragment('overview', { locale: 'en-US' });
    scope.allTransactions = [
      tx({ categoryName: 'Uncategorized', amount: 5 }),
      tx({ categoryName: undefined, amount: 7 }),
    ];
    scope.renderCategoryChart();
    expect(charts[0]?.data.labels).toEqual(['Uncategorized', 'Uncategorized']);
    expect(charts[0]?.data.datasets[0]?.data).toEqual([7, 5]);
  });

  it('writes numbers of the card and net-worth lines with the shell formatter in every language', () => {
    const excluded = (tag: string) => {
      const { scope, document } = loadFragment('overview', { locale: tag });
      scope.consolidatedNetWorth = { baseCurrency: 'BRL', total: 1, excluded: Array.from({ length: 1234 }, String) };
      scope.renderNetWorth();
      return document.getElementById('net-worth-summary').innerHTML as string;
    };
    expect(excluded('en-US')).toContain('1,234 account(s)');
    expect(excluded('pt-BR')).toContain('1.234 conta(s)');
  });
});

describe('pending.html texts built from data', () => {
  const item = (id: number, overrides: Record<string, unknown> = {}) =>
    tx({ id: `tx-${id}`, description: `Item ${id}`, ...overrides });

  it.each(LANGUAGES)('words the pagination, the empty state and the row actions in %s', (tag, key) => {
    const { scope, document, sandbox } = loadFragment('pending', { locale: tag });
    const table = scope.TRANSLATIONS[key];
    scope.filteredTransactions = Array.from({ length: 1234 }, (_, i) => item(i));
    scope.currentPage = 1;
    scope.renderTable();
    const range = table.pagination_range
      .replace('{from}', sandbox.PATTY.formatNumber(1))
      .replace('{to}', sandbox.PATTY.formatNumber(12))
      .replace('{total}', sandbox.PATTY.formatNumber(1234));
    expect(document.getElementById('pagination-text').textContent).toBe(range);
    const row = scope.renderTableRow(item(1, { categoryName: undefined }), PENDING_DAY).innerHTML as string;
    expect(row).toContain(`title="${table.action_confirm}"`);
    expect(row).toContain(`title="${table.action_delete}"`);
    expect(row).toContain(`title="${table.type_expense}"`);
    expect(row).toContain(table.category_none);
    expect(row).toContain(SHORT_DATE_BY_TAG[tag]);
    expect(row).toContain(`pendingPage.confirmTx('tx-1', 'Item 1', '${PENDING_DAY}', 10)`);

    scope.filteredTransactions = [];
    scope.renderTable();
    expect(document.getElementById('pagination-text').textContent).toBe(table.pagination_empty);
  });

  it('separates thousands the way the language does', () => {
    const range = (tag: string) => {
      const { scope, document } = loadFragment('pending', { locale: tag });
      scope.filteredTransactions = Array.from({ length: 12345 }, (_, i) => item(i));
      scope.renderTable();
      return document.getElementById('pagination-text').textContent as string;
    };
    expect(range('en-US')).toContain('12,345');
    expect(range('pt-BR')).toContain('12.345');
  });

  it.each(LANGUAGES)('words the filters in %s', (tag, key) => {
    const { scope, document } = loadFragment('pending', { locale: tag });
    const table = scope.TRANSLATIONS[key];
    const label = { ...makeStubElement(), textContent: '' };
    const dropdown = document.getElementById('category-multiselect');
    dropdown.querySelector = () => label;
    const labelFor = (count: number, total: number) => (
      scope.updateMultiselectButton('category-multiselect', count, total),
      label.textContent
    );
    expect(labelFor(3, 3)).toBe(table.filter_categories);
    expect(labelFor(0, 3)).toBe(table.filter_no_categories);
    expect(labelFor(1, 3)).toBe(table.filter_categories_count_one.replace('{count}', '1'));
    expect(labelFor(2, 3)).toBe(table.filter_categories_count_other.replace('{count}', '2'));

    const accounts = document.getElementById('account-multiselect');
    accounts.querySelector = () => label;
    scope.updateMultiselectButton('account-multiselect', 2, 3);
    expect(label.textContent).toBe(table.filter_accounts_count_other.replace('{count}', '2'));
  });

  it('keeps uncategorized transactions apart from a real category named like their label', () => {
    const { scope } = loadFragment('pending', { locale: 'en-US' });
    scope.fillCategoryOptions([{ name: 'Uncategorized' }, { name: 'Food' }]);
    expect(scope.selectedCategories.size).toBe(3);
    scope.allTransactions = [item(1, { categoryName: undefined }), item(2, { categoryName: 'Uncategorized' })];
    scope.selectedAccounts = new Set([ACCOUNT]);
    scope.selectedCategories.delete('Uncategorized');
    scope.applyFiltersAndRender(false);
    expect(scope.filteredTransactions.map((item: { id: string }) => item.id)).toEqual(['tx-1']);
  });

  it('groups accounts and credit cards under headings in the page language', () => {
    const { scope, document } = loadFragment('pending', { locale: 'pt-BR' });
    const headings: string[] = [];
    const options = document.getElementById('account-multiselect-options');
    options.appendChild = (child: { textContent: string }) => void headings.push(child.textContent);
    scope.fillAccountOptions([
      { name: ACCOUNT, type: 'checking' },
      { name: CARD, type: 'credit' },
    ]);
    expect(headings).toContain(scope.TRANSLATIONS.pt.group_accounts);
    expect(headings).toContain(scope.TRANSLATIONS.pt.group_credit_cards);
    expect([...scope.selectedAccounts]).toEqual([ACCOUNT]);
    expect([...scope.creditAccountNames]).toEqual([CARD]);
  });

  it.each(LANGUAGES)('formats the chart tooltips with the shell formatter in %s', (tag) => {
    const { scope, sandbox, charts } = loadFragment('pending', { locale: tag });
    sandbox.formatMoney = (value: number, currency: string, opts: { locale: string }) =>
      `${opts.locale} ${currency} ${value}`;
    scope.allTransactions = [item(1, { categoryName: 'Food', amount: 7 })];
    scope.updateKPIs();
    scope.renderCharts();
    type Tooltip = { options: { plugins: { tooltip: { callbacks: { label: (context: unknown) => string } } } } };
    const [byCategory, topExpenses] = charts as unknown as Tooltip[];
    const money = `${sandbox.PATTY.locale} USD 7`;
    expect(byCategory?.options.plugins.tooltip.callbacks.label({ label: 'Food', raw: 7 })).toBe(` Food: ${money}`);
    expect(topExpenses?.options.plugins.tooltip.callbacks.label({ raw: 7 })).toBe(` ${money}`);
  });

  it.each(LANGUAGES)('names the months and the display format of the date picker in %s', (tag, key) => {
    const { scope } = loadFragment('pending', { locale: tag });
    const options = scope.datePickerOptions();
    expect(options.altFormat).toBe(scope.TRANSLATIONS[key].date_picker_format);
    expect(options.locale.months.longhand).toHaveLength(12);
    expect(options.locale.weekdays.longhand).toHaveLength(7);
    const january = options.locale.months.longhand[0] as string;
    expect(january.toLowerCase()).toBe(scope.TRANSLATIONS[key].january.toLowerCase());
  });

  it.each(LANGUAGES)('hands flatpickr the titles, labels and separator of %s', (tag, key) => {
    const { scope, flatpickrCalls } = loadFragment('pending', { locale: tag });
    const table = scope.TRANSLATIONS[key];
    const [, options] = flatpickrCalls[0] as [string, { locale: Record<string, string> }];
    expect(options.locale).toMatchObject({
      scrollTitle: table.picker_scroll_title,
      toggleTitle: table.picker_toggle_title,
      monthAriaLabel: table.picker_month_label,
      yearAriaLabel: table.picker_year_label,
      hourAriaLabel: table.picker_hour_label,
      minuteAriaLabel: table.picker_minute_label,
      rangeSeparator: table.picker_range_separator,
      weekAbbreviation: table.picker_week_abbreviation,
    });
  });

  it('orders by description', () => {
    const { scope } = loadFragment('pending', { locale: 'en-US' });
    scope.allTransactions = [item(1, { description: 'b' }), item(2, { description: 'a' })];
    scope.selectedAccounts = new Set([ACCOUNT]);
    scope.selectedCategories = new Set([scope.UNCATEGORIZED_KEY]);
    scope.sortColumn = 'description';
    scope.applyFiltersAndRender(false);
    expect(scope.filteredTransactions.map((item: { description: string }) => item.description)).toEqual(['a', 'b']);
  });

  describe('the live-update listener', () => {
    const requestedAfter = async (tags: string[]) => {
      const fragment = loadFragment('pending', { locale: 'en-US' });
      const { requested, fetch } = recording(accepted);
      fragment.sandbox.fetch = fetch;
      fragment.sandbox.onAppDataChanged(tags);
      await later(20);
      return requested.map((url) => url.split('?')[0]);
    };

    it.each(loadFragment('pending').scope.ENTITY_TAGS as string[])(
      'reloads the filters and the list once on a %s change',
      async (tag) => {
        expect((await requestedAfter([tag])).sort()).toEqual(['/api/accounts', '/api/categories', '/api/transactions']);
      },
    );

    it('asks for nothing on a change of something the page does not show', async () => {
      expect(await requestedAfter(['budget'])).toEqual([]);
    });
  });
});

const FORMER_PAGE_GLOBALS = [
  'TRANSLATIONS',
  'text',
  't',
  'tFill',
  'capture',
  'translatePage',
  'currentLocale',
  'LOCALE_BY_TAG',
  'showToast',
  'escapeHtml',
  'escapeJsAttr',
  'formatCurrency',
  'formatCurrencyNoSymbol',
  'formatMultiCurrency',
  'initCustomSelects',
  'loadDashboardData',
  'fetchDashboardData',
  'handleAppDataChanged',
  'confirmPendingTransaction',
  'confirmTx',
  'deleteTx',
  'toggleSort',
  'closeModal',
  'allTransactions',
  'selectedMonth',
  'selectedYear',
  'checkLocale',
  'getLastDay',
  'accounts',
  'activeAccount',
  'accountBalances',
  'fetchInitialData',
  'loadBalances',
  'loadTransactions',
  'selectAccount',
  'renderAccountsGrid',
  'renderTransactionsTable',
  'initSearchableSelect',
  'subcategories',
  'collapsedCategories',
  'loadData',
  'renderTreeView',
  'handleCreateCategory',
  'saveSubcategory',
  'handleDeleteCategory',
  'handleDeleteSubcategory',
  'toggleCategoryNode',
  'toggleCategoryAccordion',
  'loadTransactionsData',
  'calculateAndRenderAll',
  'renderCategoryColumns',
  'renderComparativeCharts',
  'renderHeatMap',
  'renderProjectionLineChart',
  'showHeatmapCellDetails',
  'openModal',
  'closeModal',
  'initDashboard',
  'runInit',
  'refreshComparative',
  'refreshProjections',
  'projectionMonths',
  'barChartInstance',
  'projectionChartInstance',
];

describe.each([
  'cards',
  'budget',
  'tags',
  'dashboards',
  'overview',
  'pending',
  'accounts',
  'categories',
  'comparative',
  'projections',
])('%s.html keeps its script private', (name) => {
  it('leaves none of its tables, helpers or state on the window, only its page object', () => {
    const { sandbox, scope } = loadFragment(name);
    expect(FORMER_PAGE_GLOBALS.filter((key) => key in sandbox)).toEqual([]);
    expect(Object.keys(sandbox[`${name}Page`]).length).toBeGreaterThan(0);
    expect(typeof scope.TRANSLATIONS).toBe('object');
  });
});
