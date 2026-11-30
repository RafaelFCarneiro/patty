import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadFragment, makeStubElement, type MarkupNode } from './fragment-sandbox.js';

const DASHBOARDS_DIR = fileURLToPath(new URL('../../../ui/dashboards/', import.meta.url));
const dashboardSource = (name: string) => readFileSync(`${DASHBOARDS_DIR}${name}.html`, 'utf-8');
const DASHBOARDS = readdirSync(DASHBOARDS_DIR)
  .filter((file) => file.endsWith('.html'))
  .map((file) => file.replace(/\.html$/, ''));

// Dashboards that still carry hard-coded text. The list only shrinks: a dashboard that passes the guard must be
// removed from it (the test below fails until it is), and a new dashboard never joins it.
const NOT_YET_TRANSLATED = ['accounts', 'categories', 'comparative', 'overview', 'pending', 'projections'];

// Category names the backend seeds; they are data keys of a lookup, not text the page shows.
const SEEDED_DATA_KEYS = ['Educação', 'Saúde', 'Empréstimos p/ Terc'];

const TABLE_START = 'var TRANSLATIONS = {';
const TABLE_END = '\n};\n';
const LETTER = /\p{L}/u;
const PORTUGUESE_ACCENT = /[áàâãéêíóôõúçÁÂÃÉÊÍÓÔÕÚÇ]/;
const PORTUGUESE_WORD =
  /\b(Janeiro|Fevereiro|Março|Abril|Maio|Junho|Julho|Agosto|Setembro|Outubro|Novembro|Dezembro|Jan|Fev|Abr|Ago|Dez|Selecionar|Cartão|Cartões|Fatura|Faturas|Lançamento|Lançamentos|Descrição|Categoria|Valor|Passada|Atual|Futura|Nenhum|Nenhuma|Erro|Salvar|Cancelar|Adicionar|Excluir|Confirmar|Limite|Pagar|Pago|Paga|Aberta|Fechada|Pagamento|Observação|Reverter|Restante)\b/;
const TRANSLATABLE_ATTRIBUTES = ['placeholder', 'title', 'aria-label', 'alt'];
const VOID_TAGS = new Set(['input', 'br', 'img', 'hr', 'meta', 'link', 'source']);
const CALL_SITES = /\b(showToast|confirm|alert)\(/g;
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
  it('lists only dashboards that exist', () => {
    expect(NOT_YET_TRANSLATED.filter((name) => !DASHBOARDS.includes(name))).toEqual([]);
  });

  it.each(DASHBOARDS.filter((name) => !NOT_YET_TRANSLATED.includes(name)))('%s has no hard-coded text', (name) => {
    expect(violationsOf(name)).toEqual([]);
  });

  it.each(NOT_YET_TRANSLATED)(
    '%s still has hard-coded text, so it stays on the list (remove it once it passes)',
    (name) => {
      expect(violationsOf(name).length).toBeGreaterThan(0);
    },
  );
});

describe('the guard catches hard-coded text', () => {
  it('flags element text, attributes, option text and call-site literals, and accepts table-driven text', () => {
    expect(markupViolations('<div><span>Salvar</span><input placeholder="Ex: casa"></div>')).toHaveLength(2);
    expect(markupViolations('<select><option value="1">Janeiro</option></select>')).toHaveLength(1);
    expect(markupViolations('<label data-i18n="k"><i></i> Salvar</label><input placeholder="0,00">')).toEqual([]);
    expect(markupViolations('<input data-i18n-placeholder="k" placeholder="Ex: casa">')).toEqual([]);
    expect(scriptViolations('<script>showToast("Erro ao salvar", "error")</script>')).toHaveLength(1);
    expect(scriptViolations('<script>el.innerHTML = `<b>Total</b> ${x}`;</script>')).toHaveLength(1);
    expect(
      scriptViolations("<script>showToast(t('k'), 'error'); el.textContent = `${t('k')} (${n})`;</script>"),
    ).toEqual([]);
    expect(portugueseViolations('<script>const label = cond ? `${a}` : `${count} lançamentos`;</script>')).toHaveLength(
      1,
    );
  });
});

describe('cards.html follows the PATTY language', () => {
  // The shell's window.PATTY.locale tag and the table key the fragment maps it to.
  const LANGUAGES = [
    ['en-US', 'en'],
    ['pt-BR', 'pt'],
    ['es', 'es'],
  ] as const;
  const keyOf = (pattern: RegExp) => pattern.exec(dashboardSource('cards'))?.[1] as string;
  const HEADER_KEY = keyOf(/<h1>[\s\S]*?data-i18n="([\w]+)"/);
  const FORM_LABEL_KEY = keyOf(/<label for="add-desc" data-i18n="([\w]+)"/);
  const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  const toastIn = async (tag: string) => {
    const { sandbox, document } = loadFragment('cards', { locale: tag });
    sandbox.fetch = () => Promise.reject(new Error('offline'));
    await sandbox.fetchInitialData();
    return document.getElementById('toast-box').innerHTML as string;
  };

  const deleteConfirmationIn = async (tag: string) => {
    const { sandbox } = loadFragment('cards', { locale: tag });
    const asked: string[] = [];
    sandbox.confirm = (message: string) => (asked.push(message), false);
    await sandbox.deleteTx('tx-1', 'Coffee');
    return asked[0] as string;
  };

  it('ships en, pt and es entries for every key the page asks for', () => {
    const { sandbox } = loadFragment('cards');
    const keys = new Set([
      ...[...dashboardSource('cards').matchAll(/data-i18n(?:-placeholder)?="(\w+)"/g)].map((match) => match[1]),
      ...[...dashboardSource('cards').matchAll(/\bt(?:Fill)?\('(\w+)'/g)].map((match) => match[1]),
    ]);
    const missing = ['en', 'pt', 'es'].flatMap((locale) =>
      [...keys]
        .filter((key): key is string => key !== undefined && !(key in sandbox.TRANSLATIONS[locale]))
        .map((key) => `${locale}.${key}`),
    );
    expect(missing).toEqual([]);
  });

  it('has no in-place refresh logic: the shell reloads the dashboard on a language change', () => {
    const source = withoutComments(dashboardSource('cards'));
    expect(source).not.toMatch(/checkLocale|refreshLocale|dataLocale|localeRequest|\/api\/status/);
  });

  it('falls back to English when the shell gives no language', () => {
    expect(loadFragment('cards').sandbox.currentLocale).toBe('en');
  });

  it.each(LANGUAGES)('renders in the language of window.PATTY.locale %s', async (tag, key) => {
    const { sandbox } = loadFragment('cards', { locale: tag });
    const table = sandbox.TRANSLATIONS[key];
    expect(sandbox.currentLocale).toBe(key);
    expect(sandbox.t(HEADER_KEY)).toBe(table[HEADER_KEY]);
    expect(sandbox.t(FORM_LABEL_KEY)).toBe(table[FORM_LABEL_KEY]);
    expect(await toastIn(tag)).toContain(table.toast_load_error);
    expect(await deleteConfirmationIn(tag)).toBe(table.confirm_delete_charge.replace('{description}', 'Coffee'));
  });

  it('words the header, a form label, a toast and the delete confirmation differently in each language', async () => {
    const [en, pt, es] = LANGUAGES.map(([tag]) => tag);
    const distinct = async (read: (tag: string) => Promise<string> | string) =>
      new Set(await Promise.all([en, pt, es].map((tag) => read(tag as string)))).size;
    expect(await distinct((tag) => loadFragment('cards', { locale: tag }).sandbox.t(HEADER_KEY))).toBe(3);
    expect(await distinct((tag) => loadFragment('cards', { locale: tag }).sandbox.t(FORM_LABEL_KEY))).toBe(3);
    expect(await distinct(toastIn)).toBe(3);
    expect(await distinct(deleteConfirmationIn)).toBe(3);
  });

  describe('text built from data', () => {
    const populated = () => {
      const { sandbox, document } = loadFragment('cards', { locale: 'en-US' });
      sandbox.activeCard = { id: 'card-1', name: 'Nubank', currency: 'BRL' };
      sandbox.currentBill = {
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
      return { sandbox, document };
    };

    it('renders a populated bill and finds a payment by its translated category name', () => {
      const { sandbox, document } = populated();
      sandbox.renderTransactionsTable();
      expect(document.getElementById('items-2026-06-01').innerHTML).toContain('Uncategorized');
      expect(document.getElementById('items-2026-06-02').innerHTML).toContain('Payment');
      expect(document.getElementById('bill-txs-list').innerHTML).toContain('Tuesday');

      sandbox.searchTerm = 'payment';
      sandbox.renderTransactionsTable();
      expect(document.getElementById('no-tx-msg').style.display).toBe('none');

      sandbox.searchTerm = 'zzz';
      sandbox.renderTransactionsTable();
      expect(document.getElementById('no-tx-msg').innerHTML).toContain('No results found for &quot;zzz&quot;.');
    });

    it('keeps dollar-sign tokens of a description verbatim in the confirmation', async () => {
      const { sandbox } = loadFragment('cards', { locale: 'en-US' });
      const asked: string[] = [];
      sandbox.confirm = (message: string) => (asked.push(message), false);
      await sandbox.deleteTx('tx-1', 'Coffee $& $$');
      expect(asked[0]).toContain('"Coffee $& $$"');
    });

    it('drops a bill answer that arrives after another card was selected', async () => {
      const { sandbox } = loadFragment('cards', { locale: 'en-US' });
      const first = { id: 'card-1', name: 'Nubank', currency: 'BRL' };
      const second = { id: 'card-2', name: 'Visa', currency: 'BRL' };
      const totals = [later(20).then(() => 1), Promise.resolve(2)];
      sandbox.fetch = () =>
        (totals.shift() as Promise<number>).then((total) => ({
          ok: true,
          json: () => Promise.resolve({ bill: { status: 'open', payments: [] }, transactions: [], total }),
        }));
      sandbox.activeCard = first;
      const stale = sandbox.loadBillDetails();
      sandbox.activeCard = second;
      await sandbox.loadBillDetails();
      await stale;
      expect(sandbox.currentBill.total).toBe(2);
    });

    it('leaves a replacement fragment alone when an old request answers after the dashboard was reloaded', async () => {
      const { sandbox, supersede } = loadFragment('cards', { locale: 'pt-BR' });
      sandbox.categories = [];
      sandbox.fetch = (url: string) =>
        later(20).then(() => ({
          ok: true,
          json: () => Promise.resolve(url === '/api/categories' ? [{ id: 'cat-1', name: 'Comida' }] : []),
        }));
      const pending = sandbox.fetchInitialData();
      supersede();
      await pending;
      expect(sandbox.categories).toEqual([]);
    });

    it('shows no error and clears no loading indicator for a load that outlived its fragment', async () => {
      const { sandbox, document, supersede } = loadFragment('cards', { locale: 'en-US' });
      const cleared: string[] = [];
      sandbox.billLoading.classList.remove = () => cleared.push('bill');
      sandbox.txLoading.classList.remove = () => cleared.push('tx');
      sandbox.activeCard = { id: 'card-1', name: 'Nubank', currency: 'BRL' };
      sandbox.fetch = () => later(20).then(() => Promise.reject(new Error('offline')));

      const initial = sandbox.fetchInitialData();
      const bill = sandbox.loadBillDetails();
      supersede();
      await Promise.all([initial, bill]);

      expect(document.getElementById('toast-box').innerHTML).toBe('');
      expect(cleared).toEqual([]);
    });

    it('keeps the replacement cards when a card reload answers after the dashboard was reloaded', async () => {
      const { sandbox, supersede } = loadFragment('cards', { locale: 'en-US' });
      sandbox.creditCards = [];
      sandbox.fetch = () =>
        later(20).then(() => ({ ok: true, json: () => Promise.resolve([{ id: 'card-1', name: 'Nubank' }]) }));
      const pending = sandbox.loadCreditCards();
      supersede();
      await pending;
      expect(sandbox.creditCards).toEqual([]);
    });

    it('reports a write that completes after a reload without touching the replacement dashboard', async () => {
      const { sandbox, document, supersede } = loadFragment('cards', { locale: 'en-US' });
      const requested: string[] = [];
      const cleared: string[] = [];
      sandbox.billLoading.classList.remove = () => cleared.push('bill');
      sandbox.confirm = () => true;
      sandbox.activeCard = { id: 'card-1', name: 'Nubank', currency: 'BRL' };
      sandbox.fetch = (url: string) => {
        requested.push(url);
        return later(20).then(() => ({ ok: true, json: () => Promise.resolve({}) }));
      };

      const pending = sandbox.deleteTx('tx-1', 'Coffee');
      supersede();
      await pending;

      expect(document.getElementById('toast-box').innerHTML).toContain('Transaction &quot;Coffee&quot; deleted');
      expect(requested).toEqual(['/api/credit-cards/transactions/tx-1?confirm=true']);
      expect(cleared).toEqual([]);
    });

    it('records and reports a payment that completes after a reload, leaving the replacement alone', async () => {
      const { sandbox, document, supersede } = loadFragment('cards', { locale: 'en-US' });
      const requested: string[] = [];
      const cleared: string[] = [];
      sandbox.billLoading.classList.remove = () => cleared.push('bill');
      sandbox.activeCard = { id: 'card-1', name: 'Nubank', currency: 'BRL' };
      sandbox.payTarget = { key: 'card-1:2026-6', token: 'token', card: 'Nubank', month: 6, year: 2026 };
      document.getElementById('pay-amount').value = '10';
      sandbox.fetch = (url: string) => {
        requested.push(url);
        return later(20).then(() => ({ ok: true, json: () => Promise.resolve({}) }));
      };

      const pending = sandbox.handlePaySubmit({ preventDefault() {} });
      supersede();
      await pending;

      expect(document.getElementById('toast-box').innerHTML).toContain('Nubank');
      expect(sandbox.pattyCardsPay.attempts['card-1:2026-6']).toBeUndefined();
      expect(requested).toEqual(['/api/bills/pay']);
      expect(cleared).toEqual([]);
    });

    it('drops a bill answer that arrives after the month changed', async () => {
      const { sandbox, document } = loadFragment('cards', { locale: 'en-US' });
      sandbox.activeCard = { id: 'card-1', name: 'Nubank', currency: 'BRL' };
      const answers = [later(20).then(() => 1), Promise.resolve(2)];
      sandbox.fetch = () =>
        (answers.shift() as Promise<number>).then((total) => ({
          ok: true,
          json: () => Promise.resolve({ bill: { status: 'open', payments: [] }, transactions: [], total }),
        }));
      const stale = sandbox.loadBillDetails();
      document.getElementById('month-select').value = '8';
      await sandbox.loadBillDetails();
      await stale;
      expect(sandbox.currentBill.total).toBe(2);
    });

    it('reads anything but an integer month 1-12 as empty text', () => {
      const { sandbox } = loadFragment('cards', { locale: 'en-US' });
      expect([undefined, 0, 13, -1, 6.5, '6'].map((month) => sandbox.monthLabel(month))).toEqual([
        '',
        '',
        '',
        '',
        '',
        '',
      ]);
      expect(sandbox.monthLabel(6)).toBe('June');
      expect(loadFragment('cards', { locale: 'es' }).sandbox.monthLabel(6)).toBe('Junio');
    });
  });
});

describe('budget.html follows the PATTY language', () => {
  const LANGUAGES = [
    ['en-US', 'en'],
    ['pt-BR', 'pt'],
    ['es', 'es'],
  ] as const;
  const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  const errorStateIn = async (tag: string) => {
    const { sandbox, document } = loadFragment('budget', { locale: tag });
    sandbox.fetch = () => Promise.resolve({ ok: false });
    sandbox.formatMultiCurrency = () => {
      throw new Error('boom');
    };
    await sandbox.loadDashboardData();
    return document.getElementById('income-categories-list').innerHTML as string;
  };

  it('ships en, pt and es entries for every key the page asks for', () => {
    const { sandbox } = loadFragment('budget');
    const source = dashboardSource('budget');
    const keys = new Set([
      ...[...source.matchAll(/data-i18n="(\w+)"/g)].map((match) => match[1]),
      ...[...source.matchAll(/\bt(?:Fill)?\('(\w+)'/g)].map((match) => match[1]),
    ]);
    const missing = ['en', 'pt', 'es'].flatMap((locale) =>
      [...keys]
        .filter((key): key is string => key !== undefined && !(key in sandbox.TRANSLATIONS[locale]))
        .map((key) => `${locale}.${key}`),
    );
    expect(missing).toEqual([]);
  });

  it('has no in-place refresh logic: the shell reloads the dashboard on a language change', () => {
    expect(withoutComments(dashboardSource('budget'))).not.toMatch(/checkLocale|\/api\/status/);
  });

  it('falls back to English when the shell gives no language', () => {
    expect(loadFragment('budget').sandbox.currentLocale).toBe('en');
  });

  it.each(LANGUAGES)('renders in the language of window.PATTY.locale %s', async (tag, key) => {
    const { sandbox } = loadFragment('budget', { locale: tag });
    const table = sandbox.TRANSLATIONS[key];
    expect(sandbox.currentLocale).toBe(key);
    expect(sandbox.t('header_title')).toBe(table.header_title);
    expect(sandbox.t('reference_label')).toBe(table.reference_label);
    expect(sandbox.tFill('kpi_converted_excluded', { n: 2 })).toBe(table.kpi_converted_excluded.replace('{n}', '2'));
    expect(await errorStateIn(tag)).toContain(table.error_loading_income);
  });

  it('words the header, a label and the error state differently in each language', async () => {
    const tags = LANGUAGES.map(([tag]) => tag);
    const distinct = async (read: (tag: string) => Promise<string> | string) =>
      new Set(await Promise.all(tags.map((tag) => read(tag)))).size;
    expect(await distinct((tag) => loadFragment('budget', { locale: tag }).sandbox.t('header_title'))).toBe(3);
    expect(await distinct((tag) => loadFragment('budget', { locale: tag }).sandbox.t('reference_label'))).toBe(3);
    expect(await distinct(errorStateIn)).toBe(3);
  });

  it('leaves a replacement fragment alone when a load answers after the dashboard was reloaded', async () => {
    const { sandbox, document, supersede } = loadFragment('budget', { locale: 'en-US' });
    sandbox.fetch = () => later(20).then(() => ({ ok: true, json: () => Promise.resolve([]) }));
    const list = document.getElementById('income-categories-list');
    const pending = sandbox.loadDashboardData();
    list.innerHTML = 'replacement';
    supersede();
    await pending;
    expect(list.innerHTML).toBe('replacement');
  });

  it('starts the currency selector on the base currency the shell gives', () => {
    const { sandbox, document } = loadFragment('budget', { locale: 'en-US' });
    sandbox.PATTY.baseCurrency = 'USD';
    sandbox.initCurrencySelector();
    expect(document.getElementById('currency-select').value).toBe('USD');
    expect(sandbox.currentDisplayCurrency).toBe('USD');
  });

  it('keeps uncategorized transactions apart from a real category named like their label', () => {
    const { sandbox, document } = loadFragment('budget', { locale: 'pt-BR' });
    const label = sandbox.t('cat_uncategorized');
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
    return sandbox.loadDashboardData().then(() => {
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
      const { sandbox, charts, supersede } = loadFragment('budget', { locale: 'en-US' });
      const requested: string[] = [];
      sandbox.fetch = answerAfter(requested);
      const pending = sandbox.renderTrendChart(2026, 6);
      supersede();
      await pending;
      expect(requested).toEqual([expect.stringContaining('/api/budgets/status')]);
      expect(charts).toEqual([]);
    });

    it('stops after the transaction fetch: no chart is created and the replacement chart stays', async () => {
      const { sandbox, charts, supersede } = loadFragment('budget', { locale: 'en-US' });
      const requested: string[] = [];
      sandbox.fetch = answerAfter(requested);
      const replacement = { destroy() {} };
      const pending = sandbox.renderTrendChart(2026, 6);
      await later(30);
      supersede();
      sandbox.trendChart = replacement;
      await pending;
      expect(requested).toHaveLength(2);
      expect(charts).toEqual([]);
      expect(sandbox.trendChart).toBe(replacement);
    });
  });
});

describe.each(['tags', 'dashboards'])('%s.html follows the PATTY language', (name) => {
  const LANGUAGES = [
    ['en-US', 'en'],
    ['pt-BR', 'pt'],
    ['es', 'es'],
  ] as const;
  const TABLE_LANGUAGES = LANGUAGES.map(([, key]) => key);
  const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const distinctIn = async (read: (tag: string) => Promise<string> | string) =>
    new Set(await Promise.all(LANGUAGES.map(([tag]) => read(tag)))).size;

  const toastOf = (document: ReturnType<typeof loadFragment>['document']) => document.getElementById('toast-container');
  const loadFailureIn = async (tag: string) => {
    const { sandbox, document } = loadFragment(name, { locale: tag });
    sandbox.fetch = () => Promise.resolve({ ok: false });
    await (name === 'tags' ? sandbox.loadTagsData() : sandbox.loadDashboards());
    return toastOf(document).innerHTML as string;
  };
  const deleteConfirmationIn = async (tag: string) => {
    const { sandbox } = loadFragment(name, { locale: tag });
    const asked: string[] = [];
    sandbox.confirm = (message: string) => (asked.push(message), false);
    await (name === 'tags' ? sandbox.handleDeleteTag('tag-1', 'work') : sandbox.deleteDashboard('overview'));
    return asked[0] as string;
  };
  const emptyStateIn = (tag: string) => {
    const { sandbox, document } = loadFragment(name, { locale: tag });
    if (name === 'tags') {
      sandbox.tagsList = [];
      sandbox.renderTagsList();
      return document.getElementById('tags-list').innerHTML as string;
    }
    sandbox.dashboards = [];
    sandbox.renderDashboardList();
    return document.getElementById('dashboard-list').innerHTML as string;
  };
  const emptyKey = name === 'tags' ? 'empty_tags_message' : 'empty_dashboards';
  const loadErrorKey = name === 'tags' ? 'toast_load_error' : 'toast_list_error';
  const confirmKey = name === 'tags' ? 'confirm_delete_tag' : 'confirm_delete_dashboard';
  const confirmName = name === 'tags' ? 'work' : 'overview';

  it('has the same keys in en, pt and es, so no text is missing a language', () => {
    const { sandbox } = loadFragment(name);
    const english = Object.keys(sandbox.TRANSLATIONS.en).sort();
    expect(TABLE_LANGUAGES.map((key) => Object.keys(sandbox.TRANSLATIONS[key]).sort())).toEqual([
      english,
      english,
      english,
    ]);
    expect(Object.values(sandbox.TRANSLATIONS).flatMap((table: any) => Object.values(table))).not.toContain('');
  });

  it('ships en, pt and es entries for every key the page asks for', () => {
    const { sandbox } = loadFragment(name);
    const source = dashboardSource(name);
    const keys = new Set(
      [
        ...source.matchAll(/data-i18n(?:-placeholder|-title|-aria-label)?="(\w+)"/g),
        ...source.matchAll(/\bt(?:Fill)?\('(\w+)'/g),
        ...[...source.matchAll(/capture\(\[([^\]]*)\]/g)].flatMap((list) => [...(list[1] ?? '').matchAll(/'(\w+)'/g)]),
      ].map((match) => match[1]),
    );
    const missing = TABLE_LANGUAGES.flatMap((locale) =>
      [...keys]
        .filter((key): key is string => key !== undefined && !(key in sandbox.TRANSLATIONS[locale]))
        .map((key) => `${locale}.${key}`),
    );
    expect(missing).toEqual([]);
  });

  it('has no locale fetch of its own and no page-local globals for the language or currency', () => {
    expect(withoutComments(dashboardSource(name))).not.toMatch(
      /checkLocale|\/api\/status|\/api\/preferences|BASE_CURRENCY|toLocale\w*\('(?:pt|en|es)/,
    );
  });

  it('falls back to English when the shell gives no language', () => {
    expect(loadFragment(name).sandbox.currentLocale).toBe('en');
  });

  it.each(LANGUAGES)('renders in the language of window.PATTY.locale %s', async (tag, key) => {
    const { sandbox } = loadFragment(name, { locale: tag });
    const table = sandbox.TRANSLATIONS[key];
    expect(sandbox.currentLocale).toBe(key);
    expect(await loadFailureIn(tag)).toContain(table[loadErrorKey]);
    expect(await deleteConfirmationIn(tag)).toBe(table[confirmKey].replace('{name}', confirmName));
    expect(emptyStateIn(tag)).toContain(table[emptyKey]);
  });

  it('words the empty state, an error toast and the delete confirmation differently in each language', async () => {
    expect(await distinctIn(emptyStateIn)).toBe(3);
    expect(await distinctIn(loadFailureIn)).toBe(3);
    expect(await distinctIn(deleteConfirmationIn)).toBe(3);
  });

  it('leaves a replacement fragment alone when a load answers after the dashboard was reloaded', async () => {
    const { sandbox, document, supersede } = loadFragment(name, { locale: 'en-US' });
    const list = document.getElementById(name === 'tags' ? 'tags-list' : 'dashboard-list');
    sandbox.fetch = () =>
      later(20).then(() => ({ ok: true, json: () => Promise.resolve([{ id: 't', name: 'stale' }]) }));
    const pending = name === 'tags' ? sandbox.loadTagsData() : sandbox.loadDashboards();
    list.innerHTML = 'replacement';
    supersede();
    await pending;
    expect(list.innerHTML).toBe('replacement');
  });

  it('shows no error and clears no loading indicator for a load that outlived its fragment', async () => {
    const { sandbox, document, supersede } = loadFragment(name, { locale: 'en-US' });
    const cleared: string[] = [];
    sandbox.listLoading.classList.remove = () => cleared.push('list');
    sandbox.fetch = () => later(20).then(() => Promise.reject(new Error('offline')));
    const pending = name === 'tags' ? sandbox.loadTagsData() : sandbox.loadDashboards();
    supersede();
    await pending;
    expect(toastOf(document).innerHTML).toBe('');
    expect(cleared).toEqual([]);
  });
});

describe('tags.html and dashboards.html texts built from data', () => {
  it('fills the created-tag toast in the page language and keeps the name verbatim', async () => {
    const { sandbox, document } = loadFragment('tags', { locale: 'es' });
    document.getElementById('tag-name').value = 'viaje $&';
    sandbox.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
    await sandbox.handleCreateTag({ preventDefault() {} });
    expect(document.getElementById('toast-container').innerHTML).toContain(
      '¡Etiqueta &quot;viaje $&amp;&quot; creada con éxito!',
    );
  });

  it('words a duplicate tag in the page language', async () => {
    const { sandbox, document } = loadFragment('tags', { locale: 'pt-BR' });
    document.getElementById('tag-name').value = 'work';
    sandbox.fetch = () =>
      Promise.resolve({ ok: false, status: 409, json: () => Promise.resolve({ error: { code: 'duplicate_name' } }) });
    await sandbox.handleCreateTag({ preventDefault() {} });
    expect(document.getElementById('toast-container').innerHTML).toContain('Esta tag já existe.');
  });

  it('words any other refusal, or a body that is not JSON, as a create error', async () => {
    const answers = [
      () => Promise.resolve({ ok: false, status: 409, json: () => Promise.resolve({ error: { code: 'other' } }) }),
      () => Promise.resolve({ ok: false, status: 500, json: () => Promise.reject(new Error('not json')) }),
    ];
    for (const answer of answers) {
      const { sandbox, document } = loadFragment('tags', { locale: 'en-US' });
      document.getElementById('tag-name').value = 'work';
      sandbox.fetch = answer;
      await sandbox.handleCreateTag({ preventDefault() {} });
      const shown = document.getElementById('toast-container').innerHTML as string;
      expect(shown).toContain('Error creating the tag.');
      expect(shown).not.toContain('already exists');
    }
  });

  it('dates a dashboard with the shell formatter and words an unknown date in the page language', () => {
    const { sandbox, document } = loadFragment('dashboards', { locale: 'es' });
    sandbox.dashboards = [
      { name: 'a', updatedAt: '2026-06-01T12:00:00Z' },
      { name: 'b', updatedAt: null },
    ];
    sandbox.renderDashboardList();
    const html = document.getElementById('dashboard-list').innerHTML as string;
    expect(html).toContain('[es] 2026-06-01T12:00:00Z');
    expect(html).not.toContain(new Date('2026-06-01T12:00:00Z').toLocaleString('es'));
    expect(html).toContain('Desconocida');
  });

  it('names the dashboard in the source modal title in the page language', async () => {
    const { sandbox, document } = loadFragment('dashboards', { locale: 'pt-BR' });
    sandbox.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({ html: '<p>x</p>' }) });
    await sandbox.viewDashboardHtml('overview');
    expect(document.getElementById('modal-code-title').innerHTML).toContain('Código Fonte: overview.html');
  });
});

describe('tags.html and dashboards.html answer every action in the page language', () => {
  const LANGUAGES = [
    ['en-US', 'en'],
    ['pt-BR', 'pt'],
    ['es', 'es'],
  ] as const;
  const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const refused = { ok: false, status: 500, json: () => Promise.resolve({ error: { code: 'internal' } }) };
  const accepted = { ok: true, json: () => Promise.resolve({ html: '<p>x</p>' }) };
  const offline = () => Promise.reject(new Error('offline'));
  const submit = { preventDefault() {} };

  type Action = {
    page: string;
    name: string;
    answer: unknown;
    run: (sandbox: any, document: any) => Promise<unknown>;
    toast: string;
    fetches?: false;
    loading?: 'formLoading';
  };
  const withName = (document: any, value: string) => (document.getElementById('tag-name').value = value);
  const upload = (sandbox: any, document: any) => {
    document.getElementById('dash-name').value = 'overview';
    sandbox.uploadedHtmlContent = '<p>x</p>';
    return sandbox.handleUploadDashboard(submit);
  };
  const ACTIONS: Action[] = [
    { page: 'tags', name: 'load fails', answer: refused, run: (s) => s.loadTagsData(), toast: 'toast_load_error' },
    {
      page: 'tags',
      name: 'load offline',
      answer: offline,
      run: (s) => s.loadTagsData(),
      toast: 'toast_load_network_error',
    },
    {
      page: 'tags',
      name: 'empty name',
      fetches: false,
      answer: refused,
      run: (s, d) => (withName(d, '  '), s.handleCreateTag(submit)),
      toast: 'toast_name_required',
    },
    {
      page: 'tags',
      name: 'create succeeds',
      answer: { ok: true, json: () => Promise.resolve([]) },
      run: (s, d) => (withName(d, 'work'), s.handleCreateTag(submit)),
      toast: 'toast_success_tag_created',
    },
    {
      page: 'tags',
      name: 'create fails',
      answer: refused,
      run: (s, d) => (withName(d, 'a'), s.handleCreateTag(submit)),
      toast: 'toast_create_error',
    },
    {
      page: 'tags',
      name: 'create offline',
      answer: offline,
      run: (s, d) => (withName(d, 'a'), s.handleCreateTag(submit)),
      toast: 'toast_create_network_error',
    },
    {
      page: 'tags',
      name: 'delete succeeds',
      answer: { ok: true, json: () => Promise.resolve([]) },
      run: (s) => ((s.confirm = () => true), s.handleDeleteTag('t1', 'work')),
      toast: 'toast_success_tag_deleted',
    },
    {
      page: 'tags',
      name: 'delete fails',
      answer: refused,
      run: (s) => ((s.confirm = () => true), s.handleDeleteTag('t1', 'work')),
      toast: 'toast_delete_error',
    },
    {
      page: 'tags',
      name: 'delete offline',
      answer: offline,
      run: (s) => ((s.confirm = () => true), s.handleDeleteTag('t1', 'work')),
      toast: 'toast_delete_network_error',
    },
    {
      page: 'dashboards',
      name: 'list offline',
      answer: offline,
      run: (s) => s.loadDashboards(),
      toast: 'toast_list_network_error',
    },
    {
      page: 'dashboards',
      name: 'no file',
      fetches: false,
      answer: refused,
      run: (s, d) => ((d.getElementById('dash-name').value = 'a'), s.handleUploadDashboard(submit)),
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
      run: (s) => s.viewDashboardHtml('overview'),
      toast: 'toast_code_error',
    },
    {
      page: 'dashboards',
      name: 'source offline',
      answer: offline,
      run: (s) => s.viewDashboardHtml('overview'),
      toast: 'toast_code_network_error',
    },
    {
      page: 'dashboards',
      name: 'delete succeeds',
      answer: { ok: true, json: () => Promise.resolve([]) },
      run: (s) => ((s.confirm = () => true), s.deleteDashboard('overview')),
      toast: 'toast_delete_success',
    },
    {
      page: 'dashboards',
      name: 'delete fails with an error object',
      answer: refused,
      run: (s) => ((s.confirm = () => true), s.deleteDashboard('overview')),
      toast: 'toast_delete_error',
    },
    {
      page: 'dashboards',
      name: 'delete offline',
      answer: offline,
      run: (s) => ((s.confirm = () => true), s.deleteDashboard('overview')),
      toast: 'toast_delete_network_error',
    },
    {
      page: 'dashboards',
      name: 'download succeeds',
      answer: accepted,
      run: (s) => (
        (s.Blob = class {}),
        (s.URL = { createObjectURL: () => 'blob:x', revokeObjectURL() {} }),
        s.downloadDashboard('overview')
      ),
      toast: 'toast_download_started',
    },
    {
      page: 'dashboards',
      name: 'download fails',
      answer: refused,
      run: (s) => s.downloadDashboard('overview'),
      toast: 'toast_download_error',
    },
    {
      page: 'dashboards',
      name: 'download offline',
      answer: offline,
      run: (s) => s.downloadDashboard('overview'),
      toast: 'toast_download_network_error',
    },
  ];
  const toastFor = (action: Action, tag: string) => {
    const { sandbox, document } = loadFragment(action.page, { locale: tag });
    document.createElement = () => ({ ...makeStubElement(), click() {} });
    sandbox.fetch = typeof action.answer === 'function' ? action.answer : () => Promise.resolve(action.answer);
    return { sandbox, document };
  };

  describe.each(LANGUAGES)('in %s', (tag, key) => {
    it.each(ACTIONS)('$page: $name shows its toast in the page language', async (action) => {
      const { sandbox, document } = toastFor(action, tag);
      await action.run(sandbox, document);
      const subject = action.page === 'tags' ? 'work' : 'overview';
      const text = sandbox.TRANSLATIONS[key][action.toast].replace('{name}', subject).replaceAll('"', '&quot;');
      expect(document.getElementById('toast-container').innerHTML as string).toContain(text);
    });
  });

  it.each(ACTIONS.filter((action) => action.fetches !== false))(
    "$page: $name leaves the replacement dashboard's loading indicator alone when it answers late",
    async (action) => {
      const { sandbox, document, supersede } = loadFragment(action.page, { locale: 'en-US' });
      const cleared: string[] = [];
      sandbox[action.loading ?? 'listLoading'].classList.remove = () => cleared.push('loading');
      const answer = action.answer;
      sandbox.fetch = () => later(20).then(() => (typeof answer === 'function' ? answer() : answer));
      const pending = action.run(sandbox, document);
      supersede();
      await pending;
      expect(cleared).toEqual([]);
    },
  );

  describe.each(LANGUAGES)('a successful write in %s', (tag, key) => {
    it.each(ACTIONS.filter((action) => action.name.includes('succeeds')))(
      '$page: $name reports once, raises no error and goes on to its follow-up',
      async (action) => {
        const { sandbox, document } = loadFragment(action.page, { locale: tag });
        document.createElement = () => ({ ...makeStubElement(), click() {} });
        const errors: unknown[][] = [];
        sandbox.console.error = (...args: unknown[]) => errors.push(args);
        const requested: string[] = [];
        sandbox.fetch = (url: string, init?: { method?: string }) => (
          requested.push(`${init?.method ?? 'GET'} ${url}`),
          Promise.resolve(action.answer)
        );
        await action.run(sandbox, document);
        const subject = action.page === 'tags' ? 'work' : 'overview';
        const success = sandbox.TRANSLATIONS[key][action.toast].replace('{name}', subject).replaceAll('"', '&quot;');
        const toasts = document.getElementById('toast-container').children as { innerHTML: string }[];
        expect(toasts).toHaveLength(1);
        expect(toasts[0]?.innerHTML).toContain(success);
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
      const { sandbox, document, replaceWith } = loadFragment(action.page, { locale: 'en-US' });
      document.createElement = () => ({ ...makeStubElement(), click() {} });
      const own = sandbox.TRANSLATIONS.en[action.toast] as string;
      const answer = action.answer;
      sandbox.fetch = () => later(20).then(() => (typeof answer === 'function' ? answer() : answer));
      const pending = action.run(sandbox, document);
      replaceWith(action.page === 'tags' ? 'dashboards' : 'tags');
      await pending;
      const expected = own
        .replace(/[.*+?^$()|[\]\\]/g, '\\$&')
        .replaceAll('"', '&quot;')
        .replace('{name}', '.+?');
      const shown = document.getElementById('toast-container').innerHTML as string;
      expect(shown).toMatch(new RegExp(expected));
      expect(shown).not.toMatch(/toast_/);
    },
  );

  it.each([
    ['the answer', 0],
    ['its body', 5],
  ])('does not open the source modal when %s arrives after the dashboard was reloaded', async (_late, reloadAfter) => {
    const { sandbox, document, supersede } = loadFragment('dashboards', { locale: 'en-US' });
    const opened: string[] = [];
    sandbox.openModal = (id: string) => opened.push(id);
    const body = () => later(20).then(() => ({ html: '<p>x</p>' }));
    sandbox.fetch = () =>
      reloadAfter === 0 ? later(20).then(() => accepted) : Promise.resolve({ ok: true, json: body });
    const pending = sandbox.viewDashboardHtml('overview');
    await later(reloadAfter);
    supersede();
    await pending;
    expect(document.getElementById('modal-code-title').innerHTML).toBe('');
    expect(opened).toEqual([]);
  });

  it('keeps dollar-sign tokens and escapes markup in a dashboard name', async () => {
    const { sandbox, document } = loadFragment('dashboards', { locale: 'en-US' });
    sandbox.confirm = () => true;
    sandbox.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
    await sandbox.deleteDashboard('a $& <b>');
    expect(document.getElementById('toast-container').innerHTML).toContain('&quot;a $&amp; &lt;b&gt;&quot;');
  });

  it.each(['tags', 'dashboards'])('%s: a toast dismisses itself without throwing', async (page) => {
    const { sandbox, document } = loadFragment(page, { locale: 'en-US' });
    const dismissals: (() => void)[] = [];
    sandbox.setTimeout = (callback: () => void) => dismissals.push(callback);
    sandbox.showToast('done');
    expect(dismissals).toHaveLength(1);
    expect(() => {
      dismissals.shift()?.();
      dismissals.shift()?.();
    }).not.toThrow();
    expect(document.getElementById('toast-container').children).toHaveLength(1);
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
      const { sandbox, markupNodes } = loadFragment(page as string, { locale: tag, markup: true });
      const table = sandbox.TRANSLATIONS[key];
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
      const { sandbox, document } = loadFragment('dashboards', { locale: tag });
      sandbox.dashboards = [{ name: 'a', updatedAt: '2026-06-01T12:00:00Z' }];
      sandbox.renderDashboardList();
      return document.getElementById('dashboard-list').innerHTML as string;
    };
    expect(dateIn('pt-BR')).toContain('[pt-BR] 2026-06-01T12:00:00Z');
    expect(dateIn('pt-BR')).not.toContain(new Date('2026-06-01T12:00:00Z').toLocaleString('pt-BR'));
    expect(dateIn('en-US')).toContain('[en-US] 2026-06-01T12:00:00Z');
  });
});
