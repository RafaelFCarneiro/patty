/* global Chart, DEFAULT_CURRENCY, addMultiCurrency, magnitudeOf, mergeCurrencyMaps, primaryCurrencyOf, valueIn -- the shell's: ui/money.js and Chart.js */
window.PATTY.definePage('budget', function () {
const ACTIONS = {
    change: {
        'filter': () => onFilterChange(),
        'pick-currency': () => onCurrencyChange(),
    },
    click: { 'toggle-row': (header) => toggleAccordion(header.dataset.row) },
    keydown: { 'toggle-row': (header, event) => handleRowKey(event, header.dataset.row) },
};
const TRANSLATIONS = {
    en: {
        reference_label: "Reference:",
        header_title: "Monthly Budget",
        header_subtitle: "Monitor your monthly limits, committed spending, and category balance",
        period_label: "Period:",
        currency_label: "Currency:",
        currency_none: "No conversion",
        kpi_converted_label: "Converted total:",
        kpi_converted_excluded: "{n} currency(ies) excluded (no rate)",
        rate_stale_tooltip: "Outdated exchange rate",
        btn_update: "Update",
        kpi_income_total: "Total Incomes",
        kpi_budget_limits: "Budget Limits",
        kpi_planned_balance: "Planned Balance (Income - Budget)",
        kpi_effective: "Effective:",
        kpi_pending: "Pending:",
        kpi_remaining: "Remaining:",
        kpi_committed: "Committed:",
        kpi_usage: "Usage:",
        kpi_balance_desc: "Estimated monthly net result based on active budgets",
        chart_compare_title: "Monthly Comparison (Incomes vs Budget)",
        chart_trend_title: "Projected Cash Flow Trend",
        panel_income_cat_title: "Incomes by Category",
        panel_expense_budget_title: "Expenses vs Budget by Category",
        cat_no_limit: "No Limit",
        note_limit_covers: "Only {amount} is in sub-categories with a limit.",
        note_only_in: "only in {month}",
        note_until: "until {month}",
        note_month_year: "{month} {year}",
        week: "Week",
        day_label: "Day",
        to_range: "to",
        cumulative: "Cumulative",
        col_date: "Date",
        col_description: "Description",
        col_account: "Account",
        col_status: "Status",
        col_value: "Value",
        status_effective: "Effective",
        status_pending: "Pending",
        loading_incomes: "Loading incomes by category...",
        loading_budgets: "Loading budgets and expenses by category...",
        no_incomes_month: "No incomes recorded in this month.",
        no_budgets_period: "No budgets configured for this period.",
        no_txs_period: "No transactions in this period.",
        error_loading_income: "Could not load the income data. Reload the page to try again.",
        error_loading_budget: "Could not load the budget data. Reload the page to try again.",
        chart_lbl_planned: "Planned / Limit",
        chart_lbl_committed: "Currently Committed",
        chart_lbl_proj_income: "Projected Incomes",
        chart_lbl_budget_exp: "Budgeted Expenses",
        chart_lbl_net_balance: "Projected Net Balance",
        cat_uncategorized: "Uncategorized",
        january: "January", february: "February", march: "March", april: "April",
        may: "May", june: "June", july: "July", august: "August",
        september: "September", october: "October", november: "November", december: "December"
    },
    pt: {
        reference_label: "Referência:",
        header_title: "Orçamento Mensal",
        header_subtitle: "Monitore seus limites mensais, despesas comprometidas e saldo por categoria",
        period_label: "Período:",
        currency_label: "Moeda:",
        currency_none: "Sem conversão",
        kpi_converted_label: "Total convertido:",
        kpi_converted_excluded: "{n} moeda(s) excluída(s) (sem cotação)",
        rate_stale_tooltip: "Cotação desatualizada",
        btn_update: "Atualizar",
        kpi_income_total: "Receitas Totais",
        kpi_budget_limits: "Despesas Orçadas (Limites)",
        kpi_planned_balance: "Saldo Planejado (Receita - Orçamento)",
        kpi_effective: "Efetivado:",
        kpi_pending: "Pendente:",
        kpi_remaining: "Restante:",
        kpi_committed: "Comprometido:",
        kpi_usage: "Uso:",
        kpi_balance_desc: "Resultado mensal estimado com base no orçamento estipulado",
        chart_compare_title: "Comparativo Mensal (Receitas x Orçamento)",
        chart_trend_title: "Tendência de Fluxo de Caixa Projetado",
        panel_income_cat_title: "Receitas por Categoria",
        panel_expense_budget_title: "Despesas vs Orçamento por Categoria",
        cat_no_limit: "Sem Limite",
        note_limit_covers: "Só {amount} está em subcategorias com limite.",
        note_only_in: "só em {month}",
        note_until: "até {month}",
        note_month_year: "{month} de {year}",
        week: "Semana",
        day_label: "Dia",
        to_range: "a",
        cumulative: "Acumulado",
        col_date: "Data",
        col_description: "Descrição",
        col_account: "Conta",
        col_status: "Status",
        col_value: "Valor",
        status_effective: "Efetivado",
        status_pending: "Pendente",
        loading_incomes: "Carregando receitas por categoria...",
        loading_budgets: "Carregando orçamento e despesas por categoria...",
        no_incomes_month: "Nenhuma receita registrada neste mês.",
        no_budgets_period: "Nenhum orçamento configurado para este período.",
        no_txs_period: "Nenhum lançamento no período.",
        error_loading_income: "Não foi possível carregar as receitas. Recarregue a página para tentar de novo.",
        error_loading_budget: "Não foi possível carregar o orçamento. Recarregue a página para tentar de novo.",
        chart_lbl_planned: "Planejado / Teto",
        chart_lbl_committed: "Comprometido Atual",
        chart_lbl_proj_income: "Receitas Projetadas",
        chart_lbl_budget_exp: "Despesa Orçada",
        chart_lbl_net_balance: "Saldo Líquido Orçado",
        cat_uncategorized: "Sem Categoria",
        january: "Janeiro", february: "Fevereiro", march: "Março", april: "Abril",
        may: "Maio", june: "Junho", july: "Julho", august: "Agosto",
        september: "Setembro", october: "Outubro", november: "Novembro", december: "Dezembro"
    },
    es: {
        reference_label: "Referencia:",
        header_title: "Presupuesto Mensual",
        header_subtitle: "Monitoree sus límites mensuales, gastos comprometidos y saldo por categoría",
        period_label: "Período:",
        currency_label: "Moneda:",
        currency_none: "Sin conversión",
        kpi_converted_label: "Total convertido:",
        kpi_converted_excluded: "{n} moneda(s) excluida(s) (sin cotización)",
        rate_stale_tooltip: "Tipo de cambio desactualizado",
        btn_update: "Actualizar",
        kpi_income_total: "Ingresos Totales",
        kpi_budget_limits: "Presupuestos (Límites)",
        kpi_planned_balance: "Saldo Planificado (Ingreso - Presupuesto)",
        kpi_effective: "Efectuado:",
        kpi_pending: "Pendiente:",
        kpi_remaining: "Restante:",
        kpi_committed: "Comprometido:",
        kpi_usage: "Uso:",
        kpi_balance_desc: "Resultado mensual estimado según presupuesto activo",
        chart_compare_title: "Comparativo Mensual (Ingresos vs Presupuesto)",
        chart_trend_title: "Tendencia de Flujo de Caja Proyectado",
        panel_income_cat_title: "Ingresos por Categoría",
        panel_expense_budget_title: "Gastos vs Presupuesto por Categoría",
        cat_no_limit: "Sin Límite",
        note_limit_covers: "Solo {amount} está en subcategorías con límite.",
        note_only_in: "solo en {month}",
        note_until: "hasta {month}",
        note_month_year: "{month} de {year}",
        week: "Semana",
        day_label: "Día",
        to_range: "a",
        cumulative: "Acumulado",
        col_date: "Fecha",
        col_description: "Descripción",
        col_account: "Cuenta",
        col_status: "Estado",
        col_value: "Valor",
        status_effective: "Efectuado",
        status_pending: "Pendiente",
        loading_incomes: "Cargando ingresos...",
        loading_budgets: "Cargando presupuesto...",
        no_incomes_month: "No hay ingresos registrados en este mes.",
        no_budgets_period: "No hay presupuestos configurados para este período.",
        no_txs_period: "Sin transacciones en este período.",
        error_loading_income: "No se pudieron cargar los ingresos. Recargue la página para intentarlo de nuevo.",
        error_loading_budget: "No se pudo cargar el presupuesto. Recargue la página para intentarlo de nuevo.",
        chart_lbl_planned: "Planificado / Límite",
        chart_lbl_committed: "Comprometido Actual",
        chart_lbl_proj_income: "Ingresos Proyectados",
        chart_lbl_budget_exp: "Gasto Presupuestado",
        chart_lbl_net_balance: "Saldo Neto Proyectado",
        cat_uncategorized: "Sin Categoría",
        january: "Enero", february: "Febrero", march: "Marzo", april: "Abril",
        may: "Mayo", june: "Junio", july: "Julio", august: "Agosto",
        september: "Septiembre", october: "Octubre", november: "Noviembre", december: "Diciembre"
    }
};

const text = window.PATTY.i18n(TRANSLATIONS);

const MONTH_KEYS = [
    'january', 'february', 'march', 'april', 'may', 'june',
    'july', 'august', 'september', 'october', 'november', 'december'
];

// Map key of transactions without a category: no real category name can equal it, so only the label is translated.
var UNCATEGORIZED_KEY = '\u0000uncategorized';
var TYPE_EXPENSE = 'expense';
var STATUS_EFFECTIVE = 'effective';
// Every figure the page computes, blanked when a load fails so that none stays from before.
var FIGURE_IDS = [
    'kpi-income-val', 'kpi-income-eff', 'kpi-income-pend', 'kpi-budget-limit-val', 'kpi-budget-comm-val',
    'kpi-budget-pct-val', 'kpi-balance-val', 'income-categories-total', 'expense-categories-total'
];
var compareChart = null;
var trendChart = null;
var currentDisplayCurrency = '';
// True once the person picks a currency; until then the selection follows the base currency.
var displayCurrencyChosen = false;
let latestLoad = 0;

// Sync the reference selectors to ?month&year query params (deep links) or today's date, instead
// of always loading the HTML's static placeholder selection — mirrors pending.html's pattern.
(function initDefaultPeriod() {
    var params = new URLSearchParams(window.location.search);
    var now = new Date();
    var defaultMonth = parseInt(params.get('month'), 10) || (now.getMonth() + 1);
    var defaultYear = parseInt(params.get('year'), 10) || now.getFullYear();
    var monthSelect = document.getElementById('month-select');
    var yearSelect = document.getElementById('year-select');
    if (monthSelect) monthSelect.value = String(defaultMonth);
    if (yearSelect) yearSelect.value = String(defaultYear);
})();

// Only English capitalizes month names.
function monthLabel(yearMonth, yearOnScreen) {
    const [year, month] = yearMonth.split('-').map(Number);
    const listed = text.t(MONTH_KEYS[month - 1]);
    const locale = window.PATTY.locale;
    const name = locale.startsWith('en') ? listed : listed.toLocaleLowerCase(locale);
    return year === yearOnScreen ? name : text.fill('note_month_year', { month: name, year });
}

function lineNote(line, yearOnScreen, currency) {
    if (!line.endMonth) return null;
    const onlyOne = line.kind === 'temporary' && line.startMonth === line.endMonth;
    const note = text.fill(onlyOne ? 'note_only_in' : 'note_until', { month: monthLabel(line.endMonth, yearOnScreen) });
    const subject = line.subCategory && currency ? `${line.subCategory} (${currency})` : line.subCategory || currency;
    return subject ? `${subject}: ${note}` : note;
}

function sumByCurrency(items, currencyOf, amountOf) {
    return items.reduce((map, item) => {
        addMultiCurrency(map, currencyOf(item), amountOf(item));
        return map;
    }, {});
}

// A sub-category limit is part of its category's limit in the same currency: it counts only where there is none.
function countedLines(lines) {
    const withCategoryLimit = new Set(lines.filter(line => !line.subCategory).map(line => line.currency));
    return lines.filter(line => !line.subCategory || !withCategoryLimit.has(line.currency));
}

function coverageOf(lines) {
    const counted = countedLines(lines);
    const sum = (amountOf) => sumByCurrency(counted, line => line.currency, amountOf);
    return {
        limit: sum(line => line.limit),
        committed: sum(line => line.committed?.amount),
        effective: sum(line => line.effective?.amount),
        pending: sum(line => line.pending?.amount),
        remaining: sum(line => line.remaining)
    };
}

function statusGroups(status) {
    return status && Array.isArray(status.categories) ? status.categories : [];
}

function spendingOf(txs, limit) {
    const currencies = [...Object.keys(limit), ...txs.map(tx => tx.currency)];
    const zeros = Object.fromEntries(currencies.map(currency => [currency, 0]));
    const sum = (items) => mergeCurrencyMaps(zeros, sumByCurrency(items, tx => tx.currency, tx => tx.amount));
    return {
        committed: sum(txs),
        effective: sum(txs.filter(tx => tx.status === STATUS_EFFECTIVE)),
        pending: sum(txs.filter(tx => tx.status !== STATUS_EFFECTIVE))
    };
}

function lineNotes(lines, year) {
    return lines.map(line => {
        const sameTarget = lines.filter(other => other.subCategory === line.subCategory);
        const severalCurrencies = new Set(sameTarget.map(other => other.currency)).size > 1;
        return lineNote(line, year, severalCurrencies ? line.currency : null);
    }).filter(Boolean);
}

function expenseRows(status, txItems, year) {
    const linesByName = new Map(statusGroups(status).map(group => [group.category, group.lines || []]));
    const txsByName = new Map();
    txItems.filter(tx => tx.type === TYPE_EXPENSE).forEach(tx => {
        const name = tx.categoryName || UNCATEGORIZED_KEY;
        txsByName.set(name, [...(txsByName.get(name) || []), tx]);
    });

    return [...new Set([...linesByName.keys(), ...txsByName.keys()])].map(name => {
        const lines = linesByName.get(name) || [];
        const txs = txsByName.get(name) || [];
        const covered = coverageOf(lines);
        const spent = spendingOf(txs, covered.limit);
        const hasLimit = Object.values(covered.limit).some(amount => amount > 0);
        const remaining = hasLimit
            ? covered.remaining
            : Object.fromEntries(Object.entries(spent.committed).map(([currency, amount]) => [currency, -amount]));
        const withCategoryLimit = new Set(lines.filter(line => !line.subCategory).map(line => line.currency));
        const subOnly = Object.keys(covered.limit).filter(currency => !withCategoryLimit.has(currency));
        return { name, hasLimit, subOnly, covered, spent, remaining, notes: lineNotes(lines, year), txs };
    });
}

function coverageNotes(row) {
    return row.subOnly
        .map(currency => {
            const covered = valueIn(row.covered.committed, currency);
            const spent = valueIn(row.spent.committed, currency);
            const amount = formatCurrency(covered, currency);
            const isPart = covered < spent && amount !== formatCurrency(spent, currency);
            return isPart ? text.fill('note_limit_covers', { amount }) : null;
        })
        .filter(Boolean);
}

// A chart reads one currency: one of the income or the limits, and with neither, one of the spending.
function chartCurrencyOf(incomeAndLimits, spending) {
    return primaryCurrencyOf(Object.keys(incomeAndLimits).length ? incomeAndLimits : spending);
}

function categoryLabel(catName) {
    return catName === UNCATEGORIZED_KEY ? text.t('cat_uncategorized') : catName;
}

// window.__appCurrencies and window.PATTY.baseCurrency are set by the shell (ui/app.js) before this script runs.
// Defaults the selection to the base currency so the converted total shows without an extra click.
function initCurrencySelector() {
    const select = document.getElementById('currency-select');
    if (!select) return;

    const codes = Object.keys(window.__appCurrencies || {}).sort();
    codes.forEach(code => {
        const opt = document.createElement('option');
        opt.value = code;
        opt.textContent = code;
        select.appendChild(opt);
    });

    const baseCurrency = window.PATTY.baseCurrency;
    if (baseCurrency && codes.indexOf(baseCurrency) !== -1) {
        select.value = baseCurrency;
    }
    currentDisplayCurrency = select.value;
}

// addMultiCurrency/valueIn/primaryCurrencyOf/magnitudeOf/mergeCurrencyMaps/formatMultiCurrencyWith/
// DEFAULT_CURRENCY are shared globals from ui/money.js (loaded before this fragment's script — see
// docs/ui.md) rather than defined here. formatCurrency stays local — and formatMultiCurrency is
// just a 1-line delegate to formatMultiCurrencyWith passing it — because they format with the page's language.
function formatMultiCurrency(map, delimiter) {
    return window.formatMultiCurrencyWith(map, formatCurrency, delimiter);
}

function formatCurrency(val, currency = DEFAULT_CURRENCY) {
    const code = currency || DEFAULT_CURRENCY;
    return window.formatMoney(val || 0, code, { locale: window.PATTY.locale });
}

function formatPct(val) {
    return `${((val || 0) * 100).toFixed(1)}%`;
}

function onFilterChange() {
    const currencySelect = document.getElementById('currency-select');
    currentDisplayCurrency = currencySelect ? currencySelect.value : '';
    loadDashboardData();
}

// Only the currency selector counts as a choice; changing the month or year leaves the default following the base.
function onCurrencyChange() {
    displayCurrencyChosen = true;
    onFilterChange();
}

// The shell has already refreshed window.BASE_CURRENCY when a userSettings event reaches this fragment.
function followBaseCurrency() {
    const select = document.getElementById('currency-select');
    if (displayCurrencyChosen || !select || !window.BASE_CURRENCY) return;
    if (!Object.prototype.hasOwnProperty.call(window.__appCurrencies || {}, window.BASE_CURRENCY)) return;
    select.value = window.BASE_CURRENCY;
    currentDisplayCurrency = select.value;
}

async function fetchBudgetStatus(month, year, displayCurrency) {
    try {
        const params = new URLSearchParams({ month: String(month), year: String(year) });
        if (displayCurrency) params.set('displayCurrency', displayCurrency);
        const res = await fetch(`/api/budgets/status?${params.toString()}`);
        if (!res.ok) return null;
        return await res.json();
    } catch (err) {
        console.error('Error fetching budget status:', err);
        return null;
    }
}

// A page that cannot be read fails the load: a partial list would show as a smaller total.
async function fetchAllTransactionsForMonth(year, month) {
    let items = [];
    let cursor = null;

    while (true) {
        const params = new URLSearchParams({
            month: String(month),
            year: String(year),
            sort: 'date',
            dir: 'desc'
        });
        if (cursor) params.set('cursor', cursor);

        const res = await fetch(`/api/transactions?${params.toString()}`);
        if (!res.ok) throw new Error(`transactions answered ${res.status}`);
        const data = await res.json();

        if (data && Array.isArray(data.items)) {
            items = items.concat(data.items);
            if (data.nextCursor) {
                cursor = data.nextCursor;
            } else {
                break;
            }
        } else if (Array.isArray(data)) {
            items = data;
            break;
        } else {
            break;
        }
    }
    return items;
}

function clearFigures() {
    FIGURE_IDS.forEach(id => { document.getElementById(id).textContent = '—'; });
    document.getElementById('kpi-balance-card').classList.remove('negative');
    renderConvertedTotal(null);
    if (compareChart) compareChart.destroy();
    if (trendChart) trendChart.destroy();
    compareChart = null;
    trendChart = null;
}

// Loads can overlap (a month change, a live update): only the latest one still on screen writes into the page.
async function loadDashboardData() {
    const month = parseInt(document.getElementById('month-select').value);
    const year = parseInt(document.getElementById('year-select').value);

    const isActiveFragment = window.PATTY.current();
    const load = ++latestLoad;
    const isLatest = () => isActiveFragment() && load === latestLoad;
    const incomeListEl = document.getElementById('income-categories-list');
    const expenseListEl = document.getElementById('expense-categories-list');

    incomeListEl.innerHTML = `
        <div class="state-container">
            <i class="fa-solid fa-spinner fa-spin"></i>
            <div>${text.t('loading_incomes')}</div>
        </div>`;
    expenseListEl.innerHTML = `
        <div class="state-container">
            <i class="fa-solid fa-spinner fa-spin"></i>
            <div>${text.t('loading_budgets')}</div>
        </div>`;

    try {
        const [budgetStatus, txItems] = await Promise.all([
            fetchBudgetStatus(month, year, currentDisplayCurrency),
            fetchAllTransactionsForMonth(year, month)
        ]);
        if (!isLatest()) return;

        // Calculate Income totals and categories
        const incomeTotalEff = {};
        const incomeTotalPend = {};
        const incomeCats = {};

        txItems.forEach(tx => {
            if (tx.type === 'income') {
                const amt = Number(tx.amount) || 0;
                const curr = tx.currency || DEFAULT_CURRENCY;
                const catName = tx.categoryName || UNCATEGORIZED_KEY;
                
                if (!incomeCats[catName]) {
                    incomeCats[catName] = { effective: {}, pending: {}, total: {}, txs: [] };
                }
                
                incomeCats[catName].txs.push(tx);
                addMultiCurrency(incomeCats[catName].total, curr, amt);
                
                if (tx.status === 'effective') {
                    addMultiCurrency(incomeTotalEff, curr, amt);
                    addMultiCurrency(incomeCats[catName].effective, curr, amt);
                } else {
                    addMultiCurrency(incomeTotalPend, curr, amt);
                    addMultiCurrency(incomeCats[catName].pending, curr, amt);
                }
            }
        });

        // Compute totalIncome map
        const totalIncome = {};
        for (const c in incomeTotalEff) {
            addMultiCurrency(totalIncome, c, incomeTotalEff[c]);
        }
        for (const c in incomeTotalPend) {
            addMultiCurrency(totalIncome, c, incomeTotalPend[c]);
        }

        const rows = expenseRows(budgetStatus, txItems, year);
        const totalOf = (mapOf) => mergeCurrencyMaps(...rows.map(mapOf));
        const totalExpense = totalOf(row => row.spent.committed);
        const totalExpenseEffective = totalOf(row => row.spent.effective);
        const totalExpensePending = totalOf(row => row.spent.pending);
        const totalBudgetLimit = totalOf(row => row.covered.limit);
        const totalBudgetCommitted = totalOf(row => row.covered.committed);

        // Render KPI Cards
        document.getElementById('kpi-income-val').textContent = formatMultiCurrency(totalIncome);
        document.getElementById('kpi-income-eff').textContent = formatMultiCurrency(incomeTotalEff);
        document.getElementById('kpi-income-pend').textContent = formatMultiCurrency(incomeTotalPend);

        document.getElementById('kpi-budget-limit-val').textContent = formatMultiCurrency(totalBudgetLimit, ' / ');
        document.getElementById('kpi-budget-comm-val').textContent = formatMultiCurrency(totalBudgetCommitted);

        // "Usage" is a single percentage, so it can only read one real currency's own limit/committed
        // — never a blended total across currencies.
        const budgetCurrency = primaryCurrencyOf(totalBudgetLimit);
        const budgetLimitInCurrency = valueIn(totalBudgetLimit, budgetCurrency);
        const budgetCommittedInCurrency = valueIn(totalBudgetCommitted, budgetCurrency);
        const overallBudgetPct = budgetLimitInCurrency > 0 ? (budgetCommittedInCurrency / budgetLimitInCurrency) : 0;
        document.getElementById('kpi-budget-pct-val').textContent = formatPct(overallBudgetPct);

        renderConvertedTotal(budgetStatus && budgetStatus.converted);

        // Planned Balance (Income map - Limit map), kept per-currency — never combined into one total.
        const plannedBalance = {};
        const allCurrs = new Set([...Object.keys(totalIncome), ...Object.keys(totalBudgetLimit)]);
        allCurrs.forEach(c => {
            plannedBalance[c] = (totalIncome[c] || 0) - (totalBudgetLimit[c] || 0);
        });

        const balanceCard = document.getElementById('kpi-balance-card');
        const balanceValEl = document.getElementById('kpi-balance-val');
        balanceValEl.textContent = formatMultiCurrency(plannedBalance, ' / ');

        const primaryBalanceCurrency = primaryCurrencyOf(plannedBalance);
        if (valueIn(plannedBalance, primaryBalanceCurrency) < 0) {
            balanceCard.classList.add('negative');
        } else {
            balanceCard.classList.remove('negative');
        }

        document.getElementById('income-categories-total').textContent = formatMultiCurrency(totalIncome);
        document.getElementById('expense-categories-total').textContent = formatMultiCurrency(totalExpense);

        // Render Income Categories List
        renderIncomeCategories(incomeCats, totalIncome);

        // Render Expense vs Budget Categories List
        renderExpenseBudgetCategories(rows);

        // Render Charts — Chart.js needs single numeric series, so pick ONE real currency (never a
        // converted/blended total; the KPI cards above already show every currency correctly).
        const compareChartCurrency = chartCurrencyOf(mergeCurrencyMaps(totalIncome, totalBudgetLimit), totalExpense);
        renderMonthlyCompareChart({
            currency: compareChartCurrency,
            effIncome: valueIn(incomeTotalEff, compareChartCurrency),
            pendIncome: valueIn(incomeTotalPend, compareChartCurrency),
            limitExpense: valueIn(totalBudgetLimit, compareChartCurrency),
            effExpense: valueIn(totalExpenseEffective, compareChartCurrency),
            pendExpense: valueIn(totalExpensePending, compareChartCurrency),
            coveredExpense: valueIn(totalBudgetCommitted, compareChartCurrency)
        });
        renderTrendChart(year, month, isLatest).catch(err => console.error('Error loading the trend chart:', err));

    } catch (err) {
        console.error('Error loading budget dashboard:', err);
        if (!isLatest()) return;
        clearFigures();
        incomeListEl.innerHTML = `
            <div class="state-container" style="color: #f43f5e">
                <i class="fa-solid fa-triangle-exclamation"></i>
                <div>${text.t('error_loading_income')}</div>
            </div>`;
        expenseListEl.innerHTML = `
            <div class="state-container" style="color: #f43f5e">
                <i class="fa-solid fa-triangle-exclamation"></i>
                <div>${text.t('error_loading_budget')}</div>
            </div>`;
    }
}

// `converted` is a cross-currency grand total — deliberately not a replacement for the per-currency
// figures rendered elsewhere on this page, which stay the source of truth.
function renderConvertedTotal(converted) {
    const el = document.getElementById('kpi-budget-converted');
    if (!el) return;
    if (!converted) {
        el.style.display = 'none';
        el.classList.remove('stale');
        return;
    }

    const totalText = formatCurrency(converted.total, converted.displayCurrency);
    const excludedCount = converted.excluded.length;
    const staleLabel = window.PATTY.escapeHtml(text.t('rate_stale_tooltip'));
    // A `title` tooltip alone is invisible to keyboard/screen-reader users (no way to trigger a
    // hover, and `title` isn't reliably announced) — the warning icon is a real focusable button
    // with an aria-label carrying the same text, so it's reachable and announced either way.
    const staleFlag = converted.stale
        ? ` <button type="button" class="stale-flag" title="${staleLabel}" aria-label="${staleLabel}">` +
          '<i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i></button>'
        : '';

    el.classList.toggle('stale', converted.stale);
    el.innerHTML = `
        <span>${text.t('kpi_converted_label')} <strong>${totalText}</strong>${staleFlag}</span>
        ${excludedCount > 0
            ? `<span class="kpi-converted-excluded">${text.fill('kpi_converted_excluded', { n: excludedCount })}</span>`
            : ''}
    `;
    el.style.display = 'block';
}

function renderIncomeCategories(incomeCats, totalIncome) {
    const listEl = document.getElementById('income-categories-list');
    const sortedCatNames = Object.keys(incomeCats).sort((a, b) => magnitudeOf(incomeCats[b].total) - magnitudeOf(incomeCats[a].total));

    if (sortedCatNames.length === 0) {
        listEl.innerHTML = `
            <div class="state-container">
                <i class="fa-regular fa-folder-open"></i>
                <div>${text.t('no_incomes_month')}</div>
            </div>`;
        return;
    }

    let html = '';
    sortedCatNames.forEach((catName, idx) => {
        const data = incomeCats[catName];
        // A displayed percentage can only compare amounts in the same currency — this category's
        // own share of that same currency's total income, never a blend across currencies.
        const rowCurrency = primaryCurrencyOf(data.total);
        const rowTotal = valueIn(data.total, rowCurrency);
        const rowEffective = valueIn(data.effective, rowCurrency);
        const rowPending = valueIn(data.pending, rowCurrency);
        const pct = valueIn(totalIncome, rowCurrency) > 0 ? (rowTotal / valueIn(totalIncome, rowCurrency)) * 100 : 0;
        const effPct = rowTotal > 0 ? (rowEffective / rowTotal) * 100 : 0;
        const pendPct = rowTotal > 0 ? (rowPending / rowTotal) * 100 : 0;

        const rowId = `inc-cat-${idx}`;

        html += `
            <div class="category-row-container" id="${rowId}">
                <div class="category-row-header" role="button" tabindex="0" aria-expanded="false" data-action="toggle-row" data-row="${rowId}">
                    <div class="cat-meta-info">
                        <div class="cat-name-label">
                            <i class="fa-solid fa-chevron-down"></i> ${window.PATTY.escapeHtml(categoryLabel(catName))}
                        </div>
                        <div>
                            <span class="cat-val-label">${formatMultiCurrency(data.total)}</span>
                            <span class="cat-pct-label">${pct.toFixed(1)}%</span>
                        </div>
                    </div>
                    <div class="proportion-bar-container">
                        <div class="bar-segment effective-inc" style="width: ${effPct}%" title="${text.t('kpi_effective')} ${formatMultiCurrency(data.effective)}"></div>
                        <div class="bar-segment pending-inc" style="width: ${pendPct}%" title="${text.t('kpi_pending')} ${formatMultiCurrency(data.pending)}"></div>
                    </div>
                    <div class="cat-breakdown-text">
                        <span>${text.t('kpi_effective')} <strong>${formatMultiCurrency(data.effective)}</strong></span>
                        <span>${text.t('kpi_pending')} <strong>${formatMultiCurrency(data.pending)}</strong></span>
                    </div>
                </div>
                <div class="category-tx-details">
                    ${renderTransactionsTable(data.txs)}
                </div>
            </div>`;
    });

    listEl.innerHTML = html;
}

function renderExpenseBudgetCategories(rows) {
    const listEl = document.getElementById('expense-categories-list');
    const sizeOf = (row) => magnitudeOf(row.spent.committed) || magnitudeOf(row.covered.limit);
    const sortedRows = [...rows].sort((a, b) => sizeOf(b) - sizeOf(a));

    if (sortedRows.length === 0) {
        listEl.innerHTML = `
            <div class="state-container">
                <i class="fa-regular fa-folder-open"></i>
                <div>${text.t('no_budgets_period')}</div>
            </div>`;
        return;
    }

    let html = '';
    sortedRows.forEach((data, idx) => {
        const { hasLimit } = data;
        const barAmounts = hasLimit ? data.covered : data.spent;
        // A displayed pct/over-budget flag/progress bar can only read one real currency's own
        // limit-vs-committed — never a blended total across currencies (formatMultiCurrency below
        // still shows every currency correctly as text).
        const rowCurrency = primaryCurrencyOf(hasLimit ? data.covered.limit : data.spent.committed);
        const rowLimit = valueIn(data.covered.limit, rowCurrency);
        const rowCommitted = valueIn(data.covered.committed, rowCurrency);
        const rowRemaining = valueIn(data.remaining, rowCurrency);
        const isOver = rowLimit > 0 && rowCommitted > rowLimit;
        const pctUsed = rowLimit > 0 ? (rowCommitted / rowLimit) * 100 : 0;

        const rowEffective = valueIn(data.covered.effective, rowCurrency);
        const rowPending = valueIn(data.covered.pending, rowCurrency);

        let effPct = rowLimit > 0 ? (rowEffective / rowLimit) * 100 : 0;
        let pendPct = rowLimit > 0 ? (rowPending / rowLimit) * 100 : 0;

        if (effPct > 100) {
            effPct = 100;
            pendPct = 0;
        } else if (effPct + pendPct > 100) {
            pendPct = 100 - effPct;
        }

        let barClass = 'budget-ok';
        if (pctUsed > 100) barClass = 'budget-over';
        else if (pctUsed > 80) barClass = 'budget-warn';

        const rowId = `exp-cat-${idx}`;
        const limitStr = hasLimit ? `/ ${formatMultiCurrency(data.covered.limit)}` : '';
        // Beside a limit, "/" separates spent from limit, so several spent currencies take another mark.
        const valLabel = `${formatMultiCurrency(data.spent.committed, hasLimit ? ' · ' : undefined)} ${limitStr}`;
        const notes = [...coverageNotes(data), ...data.notes].map(note => `<div class="cat-note">${window.PATTY.escapeHtml(note)}</div>`).join('');
        const pctLabel = hasLimit ? pctUsed.toFixed(1) + '%' : text.t('cat_no_limit');

        html += `
            <div class="category-row-container ${isOver ? 'over-budget' : ''}" id="${rowId}">
                <div class="category-row-header" role="button" tabindex="0" aria-expanded="false" data-action="toggle-row" data-row="${rowId}">
                    <div class="cat-meta-info">
                        <div class="cat-name-label">
                            <i class="fa-solid fa-chevron-down"></i> ${window.PATTY.escapeHtml(categoryLabel(data.name))}
                        </div>
                        <div>
                            <span class="cat-val-label">${valLabel}</span>
                            <span class="cat-pct-label ${isOver ? 'over' : ''}">${pctLabel}</span>
                        </div>
                    </div>
                    ${notes}
                    <div class="proportion-bar-container">
                        <div class="bar-segment ${barClass}-eff" style="width: ${hasLimit ? effPct : 0}%" title="${text.t('kpi_effective')} ${formatMultiCurrency(barAmounts.effective)}"></div>
                        <div class="bar-segment ${barClass}-pend" style="width: ${hasLimit ? pendPct : 0}%" title="${text.t('kpi_pending')} ${formatMultiCurrency(barAmounts.pending)}"></div>
                    </div>
                    <div class="cat-breakdown-text">
                        <span>${text.t('kpi_effective')} <strong>${formatMultiCurrency(data.spent.effective)}</strong></span>
                        <span>${text.t('kpi_pending')} <strong>${formatMultiCurrency(data.spent.pending)}</strong></span>
                        <span>${text.t('kpi_remaining')} <strong style="color: ${rowRemaining < 0 ? '#f43f5e' : '#10b981'}">${formatMultiCurrency(data.remaining)}</strong></span>
                    </div>
                </div>
                <div class="category-tx-details">
                    ${renderTransactionsTable(data.txs)}
                </div>
            </div>`;
    });

    listEl.innerHTML = html;
}

function renderTransactionsTable(txs) {
    if (!txs || txs.length === 0) {
        return `<div style="color: var(--text-muted); font-size: 0.8rem; padding: 0.5rem;">${text.t('no_txs_period')}</div>`;
    }

    let rows = '';
    txs.forEach(tx => {
        const isEff = tx.status === 'effective';
        const dateStr = tx.date ? tx.date.split('-').reverse().join('/') : '-';
        const valStr = formatCurrency(tx.amount, tx.currency || DEFAULT_CURRENCY);

        rows += `
            <tr>
                <td>${dateStr}</td>
                <td>${window.PATTY.escapeHtml(tx.description || '-')}</td>
                <td>${window.PATTY.escapeHtml(tx.accountName || '-')}</td>
                <td>
                    <i class="fa-solid ${isEff ? 'fa-circle-check tx-status-icon effective' : 'fa-clock tx-status-icon pending'}" title="${isEff ? text.t('status_effective') : text.t('status_pending')}"></i>
                </td>
                <td style="font-weight: 600; text-align: right; color: ${tx.type === 'income' ? 'var(--income-color,#10b981)' : 'var(--expense-color,#f43f5e)'}">
                    ${tx.type === 'expense' ? '-' : '+'}${valStr}
                </td>
            </tr>`;
    });

    return `
        <table class="category-tx-table">
            <thead>
                <tr>
                    <th>${text.t('col_date')}</th>
                    <th>${text.t('col_description')}</th>
                    <th>${text.t('col_account')}</th>
                    <th>${text.t('col_status')}</th>
                    <th style="text-align: right">${text.t('col_value')}</th>
                </tr>
            </thead>
            <tbody>
                ${rows}
            </tbody>
        </table>`;
}

function handleRowKey(event, rowId) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    toggleAccordion(rowId);
}

function toggleAccordion(rowId) {
    const el = document.getElementById(rowId);
    if (!el) return;
    const isOpen = el.classList.contains('open');

    // Toggle details visibility
    const details = el.querySelector('.category-tx-details');
    const header = el.querySelector('.category-row-header');
    if (isOpen) {
        el.classList.remove('open');
        if (details) details.style.display = 'none';
        if (header) header.setAttribute('aria-expanded', 'false');
    } else {
        el.classList.add('open');
        if (details) details.style.display = 'block';
        if (header) header.setAttribute('aria-expanded', 'true');
    }
}

function renderMonthlyCompareChart(data) {
    const ctx = document.getElementById('monthlyCompareChart');
    if (!ctx) return;

    if (compareChart) {
        compareChart.destroy();
    }

    var remainingExpense = Math.max(0, data.limitExpense - data.coveredExpense);

    compareChart = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: [text.t('chart_lbl_proj_income'), text.t('chart_lbl_budget_exp')],
            datasets: [
                {
                    label: text.t('kpi_effective'),
                    data: [data.effIncome, data.effExpense],
                    backgroundColor: ['#10b981', '#f43f5e'],
                    borderRadius: 8,
                    maxBarThickness: 80
                },
                {
                    label: text.t('kpi_pending'),
                    data: [data.pendIncome, data.pendExpense],
                    backgroundColor: ['#064e3b', '#9f1239'],
                    borderRadius: 8,
                    maxBarThickness: 80
                },
                {
                    label: text.t('kpi_remaining'),
                    data: [null, remainingExpense],
                    backgroundColor: ['rgba(0, 0, 0, 0)', 'rgba(244, 63, 94, 0.25)'],
                    borderRadius: 8,
                    maxBarThickness: 80
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    onClick: null,
                    labels: {
                        color: '#9ca3af',
                        font: { family: 'Inter, sans-serif' },
                        boxWidth: 12,
                        generateLabels: function() {
                            return [
                                {
                                    text: text.t('kpi_effective'),
                                    fillStyle: '#10b981',
                                    strokeStyle: '#10b981',
                                    lineWidth: 0,
                                    hidden: false,
                                    fontColor: '#9ca3af',
                                    color: '#9ca3af'
                                },
                                {
                                    text: text.t('kpi_pending'),
                                    fillStyle: '#064e3b',
                                    strokeStyle: '#064e3b',
                                    lineWidth: 0,
                                    hidden: false,
                                    fontColor: '#9ca3af',
                                    color: '#9ca3af'
                                },
                                {
                                    text: text.t('kpi_remaining'),
                                    fillStyle: 'rgba(244, 63, 94, 0.5)',
                                    strokeStyle: 'rgba(244, 63, 94, 0.5)',
                                    lineWidth: 0,
                                    hidden: false,
                                    fontColor: '#9ca3af',
                                    color: '#9ca3af'
                                }
                            ];
                        }
                    }
                },
                tooltip: {
                    callbacks: {
                        label: function(ctx) {
                            if (ctx.raw === null || ctx.raw === undefined) return '';
                            var val = ctx.raw;
                            var label = ctx.dataset.label || '';
                            
                            var dataIndex = ctx.dataIndex;
                            var datasetIndex = ctx.datasetIndex;
                            
                            var v0 = ctx.chart.data.datasets[0].data[dataIndex] || 0;
                            var v1 = ctx.chart.data.datasets[1].data[dataIndex] || 0;
                            var v2 = (ctx.chart.data.datasets[2] && ctx.chart.data.datasets[2].data[dataIndex]) || 0;
                            
                            var separator = label.endsWith(':') ? ' ' : ': ';
                            var individualStr = label + separator + formatCurrency(val, data.currency);

                            var accumLabel = text.t('cumulative');
                            var accumSeparator = accumLabel.endsWith(':') ? ' ' : ': ';

                            if (datasetIndex === 0) {
                                return individualStr;
                            } else if (datasetIndex === 1) {
                                const cum = v0 + v1;
                                return [
                                    individualStr,
                                    '• ' + accumLabel + accumSeparator + formatCurrency(cum, data.currency)
                                ];
                            } else if (datasetIndex === 2) {
                                const cum = v0 + v1 + v2;
                                return [
                                    individualStr,
                                    '• ' + accumLabel + accumSeparator + formatCurrency(cum, data.currency)
                                ];
                            }
                            return individualStr;
                        }
                    }
                }
            },
            scales: {
                x: {
                    stacked: true,
                    grid: { display: false },
                    ticks: { color: '#9ca3af' }
                },
                y: {
                    stacked: true,
                    grid: { color: 'rgba(255, 255, 255, 0.05)' },
                    ticks: {
                        color: '#9ca3af',
                        callback: function(val) { return formatCurrency(val, data.currency); }
                    }
                }
            }
        }
    });
}

async function renderTrendChart(selectedYear, selectedMonth, isLatest) {
    const ctx = document.getElementById('trendChart');
    if (!ctx) return;

    if (trendChart) {
        trendChart.destroy();
    }

    // Days in the selected month
    const daysInMonth = new Date(selectedYear, selectedMonth, 0).getDate();
    const numWeeks = daysInMonth > 28 ? 5 : 4;

    // Fetch budget status for the selected month to get the monthly budget limit, per currency
    const bStatus = await fetchBudgetStatus(selectedMonth, selectedYear);
    if (!isLatest()) return;
    const monthlyLimitByCurrency = mergeCurrencyMaps(
        ...statusGroups(bStatus).map(group => coverageOf(group.lines || []).limit));

    // Fetch all transactions for the selected month
    const txs = await fetchAllTransactionsForMonth(selectedYear, selectedMonth);
    if (!isLatest()) return;
    const monthlyIncomeByCurrency = {};
    txs.forEach(tx => {
        if (tx.type === 'income') addMultiCurrency(monthlyIncomeByCurrency, tx.currency, Number(tx.amount) || 0);
    });

    // A line chart needs a single numeric series, so pick ONE real currency (never a
    // converted/blended total) — weekly figures below only include that currency's own transactions.
    const monthlyExpenseByCurrency = sumByCurrency(
        txs.filter(tx => tx.type === TYPE_EXPENSE), tx => tx.currency, tx => tx.amount);
    const trendCurrency = chartCurrencyOf(
        mergeCurrencyMaps(monthlyLimitByCurrency, monthlyIncomeByCurrency), monthlyExpenseByCurrency);
    const totalMonthlyLimit = valueIn(monthlyLimitByCurrency, trendCurrency);

    const labels = ["1"];
    const incomeData = [0];
    const budgetData = [totalMonthlyLimit];
    const actualExpenseData = [0];
    const balanceData = [0];

    let accumIncome = 0;
    let accumExpense = 0;

    for (let w = 1; w <= numWeeks; w++) {
        const startDay = (w - 1) * 7 + 1;
        const endDay = w === 5 ? daysInMonth : Math.min(w * 7, daysInMonth);

        labels.push(endDay.toString());

        // Filter transactions for this week, restricted to the chart's single currency
        const weekTxs = txs.filter(tx => {
            if (!tx.date) return false;
            if ((tx.currency || DEFAULT_CURRENCY) !== trendCurrency) return false;
            const parts = tx.date.split('T')[0].split('-');
            const day = parseInt(parts[2], 10);
            return day >= startDay && day <= endDay;
        });

        const weeklyIncome = weekTxs
            .filter(t => t.type === 'income')
            .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);

        const weeklyActualExpense = weekTxs
            .filter(t => t.type === 'expense')
            .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);

        accumIncome += weeklyIncome;
        accumExpense += weeklyActualExpense;

        incomeData.push(accumIncome);
        budgetData.push(totalMonthlyLimit);
        actualExpenseData.push(accumExpense);
        balanceData.push(accumIncome - accumExpense);
    }

    trendChart = new Chart(ctx, {
        type: 'line',
        data: {
            labels: labels,
            datasets: [
                {
                    label: text.t('chart_lbl_proj_income'),
                    data: incomeData,
                    borderColor: '#10b981',
                    backgroundColor: 'rgba(16, 185, 129, 0.1)',
                    tension: 0.3,
                    fill: false
                },
                {
                    label: text.t('chart_lbl_budget_exp'),
                    data: budgetData,
                    borderColor: '#f43f5e',
                    backgroundColor: 'rgba(244, 63, 94, 0.1)',
                    tension: 0.3,
                    fill: false
                },
                {
                    label: text.t('chart_lbl_committed'),
                    data: actualExpenseData,
                    borderColor: '#f59e0b',
                    backgroundColor: 'rgba(245, 158, 11, 0.1)',
                    tension: 0.3,
                    fill: false
                },
                {
                    label: text.t('chart_lbl_net_balance'),
                    data: balanceData,
                    borderColor: '#8b5cf6',
                    borderDash: [5, 5],
                    tension: 0.3,
                    fill: false
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    labels: { color: '#9ca3af', font: { family: 'Inter, sans-serif' } }
                },
                tooltip: {
                    callbacks: {
                        label: function(ctx) {
                            return `${ctx.dataset.label}: ${formatCurrency(ctx.raw, trendCurrency)}`;
                        }
                    }
                }
            },
            scales: {
                x: {
                    grid: { color: 'rgba(255, 255, 255, 0.05)' },
                    ticks: { color: '#9ca3af' }
                },
                y: {
                    grid: { color: 'rgba(255, 255, 255, 0.05)' },
                    ticks: {
                        color: '#9ca3af',
                        callback: function(val) { return formatCurrency(val, trendCurrency); }
                    }
                }
            }
        }
    });
}

(function init() {
    text.translate();
    window.PATTY.delegate(document.getElementById('budget-filters'), ACTIONS);
    window.PATTY.delegate(document.getElementById('budget-categories'), ACTIONS);
    initCurrencySelector();
    loadDashboardData();
})();

// ADR-027 Live-update listener
window.onAppDataChanged = function(entities) {
    var affected = entities.some(function(tag) {
        return ['budget', 'transaction', 'category', 'recurring', 'userSettings', 'account', 'currency_rate'].indexOf(tag) !== -1;
    });
    if (affected) {
        if (entities.indexOf('userSettings') !== -1) followBaseCurrency();
        console.log("budget refetching due to entity change:", entities);
        loadDashboardData();
    }
};
});
