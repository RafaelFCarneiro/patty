/* global Chart, addMultiCurrency, magnitudeOf, mergeCurrencyMaps, primaryCurrencyOf, valueIn -- the shell's: ui/money.js and Chart.js */
window.PATTY.definePage('comparative', function () {
window.comparativePage = { toggleCategory, handleCategoryKey };
window.onAppDataChanged = handleAppDataChanged;

const TRANSLATIONS = {
    en: {
        page_title: "Comparative Dashboard",
        page_subtitle: "Income vs expenses by category for the month, settled and still pending",
        reference_label: "Reference:",
        year_label: "Year",
        kpi_income_total: "Total Income",
        kpi_expense_total: "Total Expenses",
        kpi_balance: "Resulting Balance",
        kpi_balance_note: "Net monthly result",
        label_effective: "Settled:",
        label_pending: "Pending:",
        chart_monthly_title: "Monthly Comparison (Income vs Expenses)",
        chart_monthly_aria: "Bar chart of settled and pending income and expenses",
        income_by_category: "Income by Category",
        expense_by_category: "Expenses by Category",
        chart_income_aria: "Doughnut chart of income by category",
        chart_expense_aria: "Doughnut chart of expenses by category",
        chart_empty: "No entries this month.",
        chart_currency_note: "The charts show {currency} only; the totals list every currency.",
        legend_income: "Income",
        legend_expense: "Expenses",
        status_effective: "Settled",
        status_pending: "Pending",
        empty_income: "No income recorded this month.",
        empty_expense: "No expenses recorded this month.",
        col_date: "Date",
        col_description: "Description",
        col_account: "Account",
        col_status: "St.",
        col_value: "Amount",
        category_none: "Uncategorized",
        toast_load_error: "Error loading the financial data."
    },
    pt: {
        page_title: "Comparativo de Resultados",
        page_subtitle: "Receitas vs despesas por categoria no mês, efetivadas e ainda pendentes",
        reference_label: "Referência:",
        year_label: "Ano",
        kpi_income_total: "Receitas Totais",
        kpi_expense_total: "Despesas Totais",
        kpi_balance: "Saldo Resultante",
        kpi_balance_note: "Resultado mensal líquido",
        label_effective: "Efetivado:",
        label_pending: "Pendente:",
        chart_monthly_title: "Comparativo Mensal (Receitas x Despesas)",
        chart_monthly_aria: "Gráfico de barras das receitas e despesas efetivadas e pendentes",
        income_by_category: "Receitas por Categoria",
        expense_by_category: "Despesas por Categoria",
        chart_income_aria: "Gráfico de rosca das receitas por categoria",
        chart_expense_aria: "Gráfico de rosca das despesas por categoria",
        chart_empty: "Nenhum lançamento neste mês.",
        chart_currency_note: "Os gráficos mostram apenas {currency}; os totais listam todas as moedas.",
        legend_income: "Receitas",
        legend_expense: "Despesas",
        status_effective: "Efetivado",
        status_pending: "Pendente",
        empty_income: "Nenhuma receita registrada neste mês.",
        empty_expense: "Nenhuma despesa registrada neste mês.",
        col_date: "Data",
        col_description: "Descrição",
        col_account: "Conta",
        col_status: "Sit.",
        col_value: "Valor",
        category_none: "Sem Categoria",
        toast_load_error: "Erro ao carregar os dados financeiros."
    },
    es: {
        page_title: "Comparación de Resultados",
        page_subtitle: "Ingresos vs gastos por categoría en el mes, efectuados y aún pendientes",
        reference_label: "Referencia:",
        year_label: "Año",
        kpi_income_total: "Ingresos Totales",
        kpi_expense_total: "Gastos Totales",
        kpi_balance: "Saldo Resultante",
        kpi_balance_note: "Resultado mensual neto",
        label_effective: "Efectuado:",
        label_pending: "Pendiente:",
        chart_monthly_title: "Comparativo Mensual (Ingresos x Gastos)",
        chart_monthly_aria: "Gráfico de barras de los ingresos y gastos efectuados y pendientes",
        income_by_category: "Ingresos por Categoría",
        expense_by_category: "Gastos por Categoría",
        chart_income_aria: "Gráfico de anillo de los ingresos por categoría",
        chart_expense_aria: "Gráfico de anillo de los gastos por categoría",
        chart_empty: "Ningún movimiento este mes.",
        chart_currency_note: "Los gráficos muestran solo {currency}; los totales listan todas las monedas.",
        legend_income: "Ingresos",
        legend_expense: "Gastos",
        status_effective: "Efectuado",
        status_pending: "Pendiente",
        empty_income: "No hay ingresos registrados este mes.",
        empty_expense: "No hay gastos registrados este mes.",
        col_date: "Fecha",
        col_description: "Descripción",
        col_account: "Cuenta",
        col_status: "Est.",
        col_value: "Valor",
        category_none: "Sin Categoría",
        toast_load_error: "Error al cargar los datos financieros."
    }
};

const text = window.PATTY.i18n(TRANSLATIONS);
const { escapeHtml } = window.PATTY;

const TYPE_INCOME = 'income';
const TYPE_EXPENSE = 'expense';
const PHASE_EFFECTIVE = 'effective';
const PHASE_PENDING = 'pending';
const PHASE_LABEL_KEYS = { [PHASE_EFFECTIVE]: 'status_effective', [PHASE_PENDING]: 'status_pending' };
const EMPTY_KEYS = { [TYPE_INCOME]: 'empty_income', [TYPE_EXPENSE]: 'empty_expense' };
const ENTITY_TAGS = ['transaction', 'category', 'account', 'userSettings'];
const SHORT_DAY_MONTH = { day: '2-digit', month: '2-digit' };
const PERCENT_FORMAT = { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 };
const SELECT_MIN_WIDTHS = { 'year-select': '90px' };
const REFERENCE_YEAR = 2000;
const DONUT_CUTOUT = '65%';
const INCOME_COLORS = ['#10b981', '#34d399', '#6ee7b7', '#a7f3d0', '#047857', '#065f46'];
const EXPENSE_COLORS = ['#f43f5e', '#fb7185', '#fca5a5', '#ffe4e6', '#be123c', '#9f1239'];
const BAR_COLORS = { effective: ['#10b981', '#f43f5e'], pending: ['rgba(16, 185, 129, 0.45)', 'rgba(244, 63, 94, 0.45)'] };
const DONUT_BORDER = '#111322';
const BAR_CLASSES = {
    [TYPE_INCOME]: { effective: 'effective-inc', pending: 'pending-inc' },
    [TYPE_EXPENSE]: { effective: 'effective-exp', pending: 'pending-exp' },
};

let transactions = [];
let charts = [];
let latestLoad = 0;

const monthSelect = document.getElementById('month-select');
const yearSelect = document.getElementById('year-select');
const categoriesGrid = document.getElementById('categories-grid');
const panelsLoading = document.getElementById('panels-loading');
const chartCurrencyNote = document.getElementById('chart-currency-note');
const LISTS = {
    [TYPE_INCOME]: document.getElementById('income-categories-list'),
    [TYPE_EXPENSE]: document.getElementById('expense-categories-list'),
};
const DONUT_CANVAS_IDS = ['incomePieChart', 'expensePieChart'];
const EMPTY_AMOUNT = window.PATTY.formatNumber(null);
const KPI_IDS = [
    'kpi-income-val',
    'kpi-income-eff',
    'kpi-income-pend',
    'kpi-expense-val',
    'kpi-expense-eff',
    'kpi-expense-pend',
    'kpi-balance-val',
];
const TOTAL_BADGES = {
    [TYPE_INCOME]: document.getElementById('income-categories-total'),
    [TYPE_EXPENSE]: document.getElementById('expense-categories-total'),
};

const initialFilters = () => {
    const params = new URLSearchParams(window.location.search);
    const now = new Date();
    const month = parseInt(params.get('month'), 10);
    const year = parseInt(params.get('year'), 10);
    const hasYear = Array.from(yearSelect.options).some((option) => Number(option.value) === year);
    return {
        month: month >= 1 && month <= 12 ? month : now.getMonth() + 1,
        year: hasYear ? year : now.getFullYear(),
    };
};
let { month: selectedMonth, year: selectedYear } = initialFilters();

// Money is per currency, never blended: every accumulator is a currency -> amount map and formatMultiCurrency
// renders each currency's own amount side by side.
function formatCurrency(value, currency) {
    return window.PATTY.formatMoney(value, currency);
}

function formatMultiCurrency(map) {
    return window.formatMultiCurrencyWith(map, formatCurrency);
}

function pad2(number) {
    return String(number).padStart(2, '0');
}

function capitalize(word) {
    return word.charAt(0).toUpperCase() + word.slice(1);
}

function monthName(month) {
    return capitalize(window.PATTY.formatDate(`${REFERENCE_YEAR}-${pad2(month)}-01`, { month: 'long' }));
}

function setValue(id, value) {
    document.getElementById(id).textContent = value;
}

function setBusy(busy) {
    panelsLoading.classList.toggle('active', busy);
    categoriesGrid.setAttribute('aria-busy', String(busy));
}

// A document listener lives as long as the load that registered it: the first event after the page was replaced
// removes it, so navigating back and forth never stacks handlers.
function listenWhileOnScreen(type, handler) {
    const isActiveFragment = window.PATTY.current();
    const listener = (event) => {
        if (!isActiveFragment()) return document.removeEventListener(type, listener);
        handler(event);
    };
    document.addEventListener(type, listener);
}

async function fetchMonthTransactions(year, month) {
    const items = [];
    let cursor;
    do {
        const query = new URLSearchParams({ month: String(month), year: String(year), sort: 'date', dir: 'desc' });
        if (cursor) query.set('cursor', cursor);
        const res = await fetch(`/api/transactions?${query}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const page = await res.json();
        items.push(...page.items);
        cursor = page.nextCursor;
    } while (cursor);
    return items;
}

function isMovement(tx) {
    return tx.type === TYPE_INCOME || tx.type === TYPE_EXPENSE;
}

function phaseOf(tx) {
    return tx.status === PHASE_EFFECTIVE ? PHASE_EFFECTIVE : PHASE_PENDING;
}

function totalOf(group) {
    return mergeCurrencyMaps(group.effective, group.pending);
}

// Income and expense totals of the month and one group per category and kind, every amount per currency. A category
// of kind "both" gets one group for its income and another for its expenses.
function summarize(entries) {
    const totals = { [TYPE_INCOME]: { effective: {}, pending: {} }, [TYPE_EXPENSE]: { effective: {}, pending: {} } };
    const groups = new Map();
    entries.filter(isMovement).forEach((tx) => {
        const phase = phaseOf(tx);
        addMultiCurrency(totals[tx.type][phase], tx.currency, tx.amount);
        const key = `${tx.type}:${tx.categoryId ?? ''}`;
        if (!groups.has(key)) groups.set(key, { kind: tx.type, name: tx.categoryName, effective: {}, pending: {}, txs: [] });
        const group = groups.get(key);
        addMultiCurrency(group[phase], tx.currency, tx.amount);
        group.txs.push(tx);
    });
    return { totals, groups: [...groups.values()] };
}

function renderKpis({ totals }) {
    const income = totalOf(totals[TYPE_INCOME]);
    const expense = totalOf(totals[TYPE_EXPENSE]);
    setValue('kpi-income-val', formatMultiCurrency(income));
    setValue('kpi-income-eff', formatMultiCurrency(totals[TYPE_INCOME].effective));
    setValue('kpi-income-pend', formatMultiCurrency(totals[TYPE_INCOME].pending));
    setValue('kpi-expense-val', formatMultiCurrency(expense));
    setValue('kpi-expense-eff', formatMultiCurrency(totals[TYPE_EXPENSE].effective));
    setValue('kpi-expense-pend', formatMultiCurrency(totals[TYPE_EXPENSE].pending));
    const net = {};
    new Set([...Object.keys(income), ...Object.keys(expense)]).forEach((currency) => {
        net[currency] = valueIn(income, currency) - valueIn(expense, currency);
    });
    const balance = document.getElementById('kpi-balance-val');
    balance.textContent = formatMultiCurrency(net);
    balance.style.color = valueIn(net, primaryCurrencyOf(net)) >= 0 ? 'var(--income-color)' : 'var(--expense-color)';
}

function percentWidth(ratio) {
    return String(Math.round(ratio * 10000) / 100);
}

function ratioOf(part, whole) {
    return whole > 0 ? part / whole : 0;
}

function statusIconHtml(tx) {
    const phase = phaseOf(tx);
    const effective = phase === PHASE_EFFECTIVE;
    const label = escapeHtml(text.t(PHASE_LABEL_KEYS[phase]));
    const icon = effective
        ? '<i class="fa-solid fa-circle-check" style="color: var(--income-color); font-size: 0.95rem;"></i>'
        : '<i class="fa-solid fa-clock" style="color: var(--accent-primary); font-size: 0.95rem;"></i>';
    return `<span title="${label}" role="img" aria-label="${label}">${icon}</span>`;
}

function transactionRowHtml(tx) {
    const income = tx.type === TYPE_INCOME;
    const color = income ? 'var(--income-color)' : 'var(--expense-color)';
    return `
        <tr>
            <td>${window.PATTY.formatDate(tx.date, SHORT_DAY_MONTH)}</td>
            <td>${escapeHtml(tx.description)}</td>
            <td>${escapeHtml(tx.accountName)}</td>
            <td style="text-align: center;">${statusIconHtml(tx)}</td>
            <td style="text-align:right; font-weight:700; color:${color}; white-space: nowrap;">${income ? '+' : '-'} ${formatCurrency(tx.amount, tx.currency)}</td>
        </tr>`;
}

function transactionTableHtml(txs) {
    return `
        <table class="category-tx-table">
            <colgroup>
                <col style="width: 14%;"><col style="width: 44%;"><col style="width: 22%;"><col style="width: 8%;"><col style="width: 12%;">
            </colgroup>
            <thead>
                <tr>
                    <th>${text.t('col_date')}</th>
                    <th>${text.t('col_description')}</th>
                    <th>${text.t('col_account')}</th>
                    <th>${text.t('col_status')}</th>
                    <th style="text-align:right;">${text.t('col_value')}</th>
                </tr>
            </thead>
            <tbody>${txs.map(transactionRowHtml).join('')}</tbody>
        </table>`;
}

function categoryRowHtml(group, monthTotal) {
    const total = totalOf(group);
    const currency = primaryCurrencyOf(total);
    const kindTotal = valueIn(monthTotal, currency);
    const effective = ratioOf(valueIn(group.effective, currency), kindTotal);
    const pending = ratioOf(valueIn(group.pending, currency), kindTotal);
    const classes = BAR_CLASSES[group.kind];
    const sorted = [...group.txs].sort((a, b) => b.date.localeCompare(a.date));
    return `
        <div class="category-row-header" role="button" tabindex="0" aria-expanded="false"
             onclick="comparativePage.toggleCategory(this)" onkeydown="comparativePage.handleCategoryKey(event, this)">
            <div class="cat-meta-info">
                <div class="cat-name-label"><i class="fa-solid fa-chevron-down"></i> ${escapeHtml(group.name || text.t('category_none'))}</div>
                <div class="cat-val-label">
                    ${formatMultiCurrency(total)}
                    <span class="cat-pct-label">${window.PATTY.formatNumber(effective + pending, PERCENT_FORMAT)}</span>
                </div>
            </div>
            <div class="proportion-bar-container">
                <div class="bar-segment ${classes.effective}" style="width: ${percentWidth(effective)}%;"></div>
                <div class="bar-segment ${classes.pending}" style="width: ${percentWidth(pending)}%;"></div>
            </div>
            <div class="cat-breakdown-text">
                <span>${text.t('label_effective')} <strong>${formatMultiCurrency(group.effective)}</strong></span>
                <span>${text.t('label_pending')} <strong>${formatMultiCurrency(group.pending)}</strong></span>
            </div>
        </div>
        <div class="category-tx-details">${transactionTableHtml(sorted)}</div>`;
}

function categoryRowOf(group, monthTotal) {
    const row = document.createElement('div');
    row.className = 'category-row-container';
    row.innerHTML = categoryRowHtml(group, monthTotal);
    return row;
}

function renderCategoryList(kind, groups, totals) {
    const list = LISTS[kind];
    const monthTotal = totalOf(totals[kind]);
    const rows = groups
        .filter((group) => group.kind === kind)
        .sort((a, b) => magnitudeOf(totalOf(b)) - magnitudeOf(totalOf(a)));
    list.innerHTML = '';
    if (rows.length === 0) {
        list.innerHTML = `<p class="state">${text.t(EMPTY_KEYS[kind])}</p>`;
    }
    rows.forEach((group) => list.appendChild(categoryRowOf(group, monthTotal)));
    TOTAL_BADGES[kind].textContent = formatMultiCurrency(monthTotal);
}

// A failed load leaves nothing of an earlier one: every figure is missing, the charts are gone, the lists say why.
function showLoadError() {
    transactions = [];
    KPI_IDS.forEach((id) => setValue(id, EMPTY_AMOUNT));
    document.getElementById('kpi-balance-val').style.color = '';
    Object.values(TOTAL_BADGES).forEach((badge) => (badge.textContent = EMPTY_AMOUNT));
    destroyCharts();
    chartCurrencyNote.hidden = true;
    chartCurrencyNote.textContent = '';
    Object.values(LISTS).forEach((list) => {
        list.innerHTML = `<p class="state state-error" role="alert">${text.t('toast_load_error')}</p>`;
    });
}

function setCategoryOpen(row, open) {
    row.classList.toggle('open', open);
    row.querySelector('.category-row-header').setAttribute('aria-expanded', String(open));
}

function toggleCategory(header) {
    const row = header.closest('.category-row-container');
    if (!row) return;
    const wasOpen = row.classList.contains('open');
    row.closest('.categories-list')
        .querySelectorAll('.category-row-container.open')
        .forEach((other) => setCategoryOpen(other, false));
    setCategoryOpen(row, !wasOpen);
}

function handleCategoryKey(event, header) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    toggleCategory(header);
}

function clearCanvas(canvas) {
    canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
}

function drawEmptyChart(canvas, message) {
    clearCanvas(canvas);
    const context = canvas.getContext('2d');
    const { color, font } = window.Chart.defaults;
    context.font = `${font.size}px ${font.family}`;
    context.fillStyle = color;
    context.textAlign = 'center';
    context.fillText(message, canvas.width / 2, canvas.height / 2);
}

function barChartConfig(totals, currency) {
    const amounts = (phase) => [totals[TYPE_INCOME][phase], totals[TYPE_EXPENSE][phase]].map((map) => valueIn(map, currency));
    const dataset = (phase) => ({
        label: text.t(PHASE_LABEL_KEYS[phase]),
        data: amounts(phase),
        backgroundColor: BAR_COLORS[phase],
        borderRadius: 6,
    });
    return {
        type: 'bar',
        data: { labels: [text.t('legend_income'), text.t('legend_expense')], datasets: [dataset(PHASE_EFFECTIVE), dataset(PHASE_PENDING)] },
        options: {
            maintainAspectRatio: false,
            plugins: { tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label}: ${formatCurrency(ctx.raw, currency)}` } } },
            scales: { x: { stacked: true }, y: { stacked: true, ticks: { callback: (value) => formatCurrency(value, currency) } } },
        },
    };
}

function donutConfig(slices, colors, currency) {
    return {
        type: 'doughnut',
        data: {
            labels: slices.map((slice) => slice.name),
            datasets: [{ data: slices.map((slice) => slice.total), backgroundColor: colors, borderWidth: 1, borderColor: DONUT_BORDER }],
        },
        options: {
            maintainAspectRatio: false,
            cutout: DONUT_CUTOUT,
            plugins: { legend: { display: false }, tooltip: { callbacks: { label: (ctx) => `${ctx.label}: ${formatCurrency(ctx.raw, currency)}` } } },
        },
    };
}

function slicesOf(groups, kind, currency) {
    return groups
        .filter((group) => group.kind === kind)
        .map((group) => ({ name: group.name || text.t('category_none'), total: valueIn(totalOf(group), currency) }))
        .filter((slice) => slice.total > 0);
}

function renderDonut(canvasId, slices, colors, currency) {
    const canvas = document.getElementById(canvasId);
    if (slices.length === 0) return void drawEmptyChart(canvas, text.t('chart_empty'));
    charts.push(new Chart(canvas.getContext('2d'), donutConfig(slices, colors, currency)));
}

// Chart.js draws one numeric series, so the charts show ONE real currency (never a converted total); the totals
// above list every currency.
function chartCurrencyOf({ totals }) {
    const all = mergeCurrencyMaps(...Object.values(totals).flatMap((phases) => [phases.effective, phases.pending]));
    return { currency: primaryCurrencyOf(all), several: Object.keys(all).length > 1 };
}

// The donut canvases also hold the empty-month message, which no chart instance owns.
function destroyCharts() {
    charts.forEach((chart) => chart.destroy());
    charts = [];
    DONUT_CANVAS_IDS.forEach((id) => clearCanvas(document.getElementById(id)));
}

function renderCharts(summary) {
    destroyCharts();
    const { currency, several } = chartCurrencyOf(summary);
    chartCurrencyNote.hidden = !several;
    chartCurrencyNote.textContent = several ? text.fill('chart_currency_note', { currency }) : '';
    charts.push(new Chart(document.getElementById('barChart').getContext('2d'), barChartConfig(summary.totals, currency)));
    renderDonut('incomePieChart', slicesOf(summary.groups, TYPE_INCOME, currency), INCOME_COLORS, currency);
    renderDonut('expensePieChart', slicesOf(summary.groups, TYPE_EXPENSE, currency), EXPENSE_COLORS, currency);
}

function render() {
    const summary = summarize(transactions);
    renderKpis(summary);
    renderCategoryList(TYPE_INCOME, summary.groups, summary.totals);
    renderCategoryList(TYPE_EXPENSE, summary.groups, summary.totals);
    drawCharts(() => renderCharts(summary));
}

// Chart.js comes from a CDN: when it is missing or throws, the figures and lists above stay and only the charts are lost.
function drawCharts(draw) {
    if (typeof Chart === 'undefined') return console.warn('Chart.js was not loaded.');
    try {
        draw();
    } catch (err) {
        console.error('Error drawing the charts:', err);
    }
}

// Reloads can overlap (a filter change, a live update): only the latest load that is still on screen writes into the page.
async function loadDashboardData() {
    const isActiveFragment = window.PATTY.current();
    const loadId = ++latestLoad;
    const isCurrent = () => isActiveFragment() && loadId === latestLoad;
    setBusy(true);
    try {
        const fetched = await fetchMonthTransactions(selectedYear, selectedMonth);
        if (!isCurrent()) return;
        transactions = fetched;
        render();
    } catch (err) {
        console.error('Error loading the comparative dashboard:', err);
        if (isCurrent()) {
            showLoadError();
            window.PATTY.toast(text.t('toast_load_error'), 'error');
        }
    } finally {
        if (isCurrent()) setBusy(false);
    }
}

function handleFilterChange() {
    selectedMonth = Number(monthSelect.value);
    selectedYear = Number(yearSelect.value);
    loadDashboardData();
}

function handleAppDataChanged(entities) {
    if (entities.some((tag) => ENTITY_TAGS.includes(tag))) loadDashboardData();
}

function fillMonthOptions() {
    Array.from(monthSelect.options).forEach((option) => {
        option.textContent = monthName(Number(option.value));
    });
}

function closeCustomSelects() {
    document.querySelectorAll('.select-container-custom').forEach((el) => el.classList.remove('open'));
}

function syncCustomSelect(select, triggerLabel, optionsContainer) {
    const selectedOption = select.options[select.selectedIndex] || select.options[0];
    if (!selectedOption) return;
    triggerLabel.textContent = selectedOption.textContent;
    Array.from(optionsContainer.children).forEach((child) => {
        child.classList.toggle('selected', child.getAttribute('data-value') === select.value);
    });
}

function populateCustomSelect(select, container, optionsContainer, sync) {
    optionsContainer.innerHTML = '';
    Array.from(select.options).forEach((option) => {
        const item = document.createElement('div');
        item.className = 'select-option-custom';
        item.textContent = option.textContent;
        item.setAttribute('data-value', option.value);
        item.addEventListener('click', (event) => {
            event.stopPropagation();
            select.value = option.value;
            select.dispatchEvent(new Event('change'));
            sync();
            container.classList.remove('open');
        });
        optionsContainer.appendChild(item);
    });
}

function buildCustomSelect(select) {
    select.style.display = 'none';
    const container = document.createElement('div');
    container.className = 'select-container-custom';
    if (SELECT_MIN_WIDTHS[select.id]) container.style.minWidth = SELECT_MIN_WIDTHS[select.id];
    const trigger = document.createElement('div');
    trigger.className = 'select-trigger-custom';
    const triggerLabel = document.createElement('span');
    trigger.appendChild(triggerLabel);
    const optionsContainer = document.createElement('div');
    optionsContainer.className = 'select-options-custom';
    container.append(trigger, optionsContainer);
    return { container, trigger, triggerLabel, optionsContainer };
}

function initCustomSelect(select) {
    const { container, trigger, triggerLabel, optionsContainer } = buildCustomSelect(select);
    const sync = () => syncCustomSelect(select, triggerLabel, optionsContainer);
    const populate = () => populateCustomSelect(select, container, optionsContainer, sync);
    trigger.addEventListener('click', (event) => {
        event.stopPropagation();
        const isOpen = container.classList.contains('open');
        closeCustomSelects();
        if (isOpen) return;
        populate();
        sync();
        container.classList.add('open');
        setTimeout(() => {
            const selected = optionsContainer.querySelector('.select-option-custom.selected');
            if (selected) optionsContainer.scrollTop = Math.max(0, selected.offsetTop - (selected.offsetHeight || 36));
        }, 10);
    });
    populate();
    sync();
    select.parentNode.insertBefore(container, select.nextSibling);
    select.addEventListener('change', sync);
    new MutationObserver(sync).observe(select, { childList: true, subtree: true });
}

function initCustomSelects() {
    document.querySelectorAll('select.select-custom').forEach(initCustomSelect);
}

text.translate();
fillMonthOptions();
monthSelect.value = String(selectedMonth);
yearSelect.value = String(selectedYear);
initCustomSelects();
monthSelect.addEventListener('change', handleFilterChange);
yearSelect.addEventListener('change', handleFilterChange);
listenWhileOnScreen('click', closeCustomSelects);
loadDashboardData();
});
