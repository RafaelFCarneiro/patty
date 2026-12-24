/* global Chart, addMultiCurrency, magnitudeOf, mergeCurrencyMaps, primaryCurrencyOf, valueIn -- the shell's: ui/money.js and Chart.js */
window.PATTY.definePage('projections', function () {
window.projectionsPage = { showCellDetails, closeModal };
window.onAppDataChanged = handleAppDataChanged;

const TRANSLATIONS = {
    en: {
        page_title: "Recurring & Installment Projections",
        page_subtitle: "Visual map of the active recurrences and installments projected for the coming months",
        reference_label: "Reference:",
        year_label: "Year",
        trend_title: "Projected Cash Flow Trend",
        chart_trend_aria: "Line chart of the projected income, expenses and net balance by month",
        chart_currency_note: "The chart shows {currency} only; the tables list every currency.",
        line_income: "Projected Income",
        line_expense: "Projected Expenses",
        line_net: "Projected Net Balance",
        map_title: "Heat Map: Recurring & Installment Projection",
        map_hint: "Click a cell to see the detailed entries.",
        projection_label: "Projection:",
        horizon_option: "{count} Months",
        income_table_title: "Recurring / Installment Income",
        expense_table_title: "Recurring / Installment Expenses",
        col_category: "Category",
        col_projected_total: "Projected Total",
        total: "Total",
        empty_income: "No active recurring or installment income in the selected period.",
        empty_expense: "No active recurring or installment expenses in the selected period.",
        modal_title: "Projected Entries",
        modal_subtitle: "Category: {category} | Month: {month}",
        col_date: "Date",
        col_description: "Description",
        col_account: "Account",
        col_value: "Amount",
        btn_close: "Close",
        category_none: "Uncategorized",
        toast_load_error: "Error loading the financial data."
    },
    pt: {
        page_title: "Projeções de Recorrências e Parcelas",
        page_subtitle: "Mapa visual das recorrências e parcelas ativas projetadas para os próximos meses",
        reference_label: "Referência:",
        year_label: "Ano",
        trend_title: "Tendência de Fluxo de Caixa Projetado",
        chart_trend_aria: "Gráfico de linhas das receitas, despesas e saldo líquido projetados por mês",
        chart_currency_note: "O gráfico mostra apenas {currency}; as tabelas listam todas as moedas.",
        line_income: "Receitas Projetadas",
        line_expense: "Despesas Projetadas",
        line_net: "Saldo Líquido Projetado",
        map_title: "Mapa de Calor: Projeção de Recorrências e Parcelas",
        map_hint: "Clique nas células para ver os lançamentos detalhados.",
        projection_label: "Projeção:",
        horizon_option: "{count} Meses",
        income_table_title: "Receitas Recorrentes / Parceladas",
        expense_table_title: "Despesas Recorrentes / Parceladas",
        col_category: "Categoria",
        col_projected_total: "Total Projetado",
        total: "Total",
        empty_income: "Nenhuma receita recorrente ou parcelada ativa no período selecionado.",
        empty_expense: "Nenhuma despesa recorrente ou parcelada ativa no período selecionado.",
        modal_title: "Lançamentos Projetados",
        modal_subtitle: "Categoria: {category} | Mês: {month}",
        col_date: "Data",
        col_description: "Descrição",
        col_account: "Conta",
        col_value: "Valor",
        btn_close: "Fechar",
        category_none: "Sem Categoria",
        toast_load_error: "Erro ao carregar os dados financeiros."
    },
    es: {
        page_title: "Proyecciones de Recurrencias y Cuotas",
        page_subtitle: "Mapa visual de las recurrencias y cuotas activas proyectadas para los próximos meses",
        reference_label: "Referencia:",
        year_label: "Año",
        trend_title: "Tendencia de Flujo de Caja Proyectado",
        chart_trend_aria: "Gráfico de líneas de los ingresos, gastos y saldo neto proyectados por mes",
        chart_currency_note: "El gráfico muestra solo {currency}; las tablas listan todas las monedas.",
        line_income: "Ingresos Proyectados",
        line_expense: "Gastos Proyectados",
        line_net: "Saldo Neto Proyectado",
        map_title: "Mapa de Calor: Proyección de Recurrencias y Cuotas",
        map_hint: "Haga clic en una celda para ver los movimientos detallados.",
        projection_label: "Proyección:",
        horizon_option: "{count} Meses",
        income_table_title: "Ingresos Recurrentes / en Cuotas",
        expense_table_title: "Gastos Recurrentes / en Cuotas",
        col_category: "Categoría",
        col_projected_total: "Total Proyectado",
        total: "Total",
        empty_income: "Ningún ingreso recurrente o en cuotas activo en el período seleccionado.",
        empty_expense: "Ningún gasto recurrente o en cuotas activo en el período seleccionado.",
        modal_title: "Movimientos Proyectados",
        modal_subtitle: "Categoría: {category} | Mes: {month}",
        col_date: "Fecha",
        col_description: "Descripción",
        col_account: "Cuenta",
        col_value: "Valor",
        btn_close: "Cerrar",
        category_none: "Sin Categoría",
        toast_load_error: "Error al cargar los datos financieros."
    }
};

const text = window.PATTY.i18n(TRANSLATIONS);
const { escapeHtml } = window.PATTY;

const TYPE_INCOME = 'income';
const TYPE_EXPENSE = 'expense';
const ENTITY_TAGS = ['transaction', 'recurring', 'account', 'category', 'userSettings'];
const SELECT_MIN_WIDTHS = { 'year-select': '90px', 'heatmap-months-select': '110px' };
const REFERENCE_YEAR = 2000;
const MONTHS_PER_YEAR = 12;
const KEY_ESCAPE = 'Escape';
const KEY_TAB = 'Tab';
const FOCUSABLE_SELECTOR = 'button:not([disabled])';
const MONTH_KEY_LENGTH = 7;
const DEFAULT_HORIZON = 6;
const HEAT_EXPONENT = 0.4;
const MIN_HEAT_OPACITY = 0.12;
const LIGHT_TEXT_OPACITY = 0.65;
const HEAT_RGB = { [TYPE_INCOME]: '16, 185, 129', [TYPE_EXPENSE]: '244, 63, 94' };
const KIND_COLOR = { [TYPE_INCOME]: 'var(--income-color)', [TYPE_EXPENSE]: 'var(--expense-color)' };
const NET_KEY = 'net';
const LINE_COLORS = { [TYPE_INCOME]: '#10b981', [TYPE_EXPENSE]: '#f43f5e', [NET_KEY]: '#8b5cf6' };
const LINE_DASH = [5, 5];
const EMPTY_KEYS = { [TYPE_INCOME]: 'empty_income', [TYPE_EXPENSE]: 'empty_expense' };
const TABLE_IDS = {
    [TYPE_INCOME]: { head: 'heatmap-income-header-row', body: 'heatmap-income-body', foot: 'heatmap-income-foot' },
    [TYPE_EXPENSE]: { head: 'heatmap-expense-header-row', body: 'heatmap-expense-body', foot: 'heatmap-expense-foot' },
};
const KINDS = [TYPE_INCOME, TYPE_EXPENSE];

let projection = { months: [], rows: [] };
let lineChart = null;
let modalOpener = null;
let latestLoad = 0;

const monthSelect = document.getElementById('month-select');
const yearSelect = document.getElementById('year-select');
const horizonSelect = document.getElementById('heatmap-months-select');
const heatmapLoading = document.getElementById('heatmap-loading');
const chartCurrencyNote = document.getElementById('chart-currency-note');
const modal = document.getElementById('modal-cell-details');
const EMPTY_CELL = window.PATTY.formatNumber(null);

const initialFilters = () => {
    const params = new URLSearchParams(window.location.search);
    const now = new Date();
    const month = parseInt(params.get('month'), 10);
    const year = parseInt(params.get('year'), 10);
    const hasYear = Array.from(yearSelect.options).some((option) => Number(option.value) === year);
    return {
        month: month >= 1 && month <= MONTHS_PER_YEAR ? month : now.getMonth() + 1,
        year: hasYear ? year : now.getFullYear(),
    };
};
let { month: selectedMonth, year: selectedYear } = initialFilters();
let selectedHorizon = DEFAULT_HORIZON;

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

function monthKeyOf(year, month) {
    return `${year}-${pad2(month)}`;
}

function monthKeyOfDate(date) {
    return date.slice(0, MONTH_KEY_LENGTH);
}

function monthName(month) {
    return capitalize(window.PATTY.formatDate(`${REFERENCE_YEAR}-${pad2(month)}-01`, { month: 'long' }));
}

function shortMonthLabel(month) {
    const name = window.PATTY.formatDate(`${month.key}-01`, { month: 'short' }).replace(/\.$/, '');
    return `${capitalize(name)} ${String(month.year).slice(-2)}`;
}

function longMonthLabel(key) {
    return capitalize(window.PATTY.formatDate(`${key}-01`, { month: 'long', year: 'numeric' }));
}

function setBusy(busy) {
    heatmapLoading.classList.toggle('active', busy);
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

function projectionMonthsFrom(year, month, count) {
    return Array.from({ length: count }, (_, index) => {
        const offset = month - 1 + index;
        const projected = { year: year + Math.floor(offset / MONTHS_PER_YEAR), month: (offset % MONTHS_PER_YEAR) + 1 };
        return { ...projected, key: monthKeyOf(projected.year, projected.month) };
    });
}

function isMovement(tx) {
    return tx.type === TYPE_INCOME || tx.type === TYPE_EXPENSE;
}

function sumByCurrency(txs) {
    const sums = {};
    txs.forEach((tx) => addMultiCurrency(sums, tx.currency, tx.amount));
    return sums;
}

// One row per category and kind (a category of kind "both" has an income row and an expense row), each with the
// entries of every projected month and their per-currency sums.
function buildRows(entries, months) {
    const wanted = new Set(months.map((month) => month.key));
    const rows = new Map();
    entries.filter((tx) => isMovement(tx) && wanted.has(monthKeyOfDate(tx.date))).forEach((tx) => {
        const key = `${tx.type}:${tx.categoryId ?? ''}`;
        if (!rows.has(key)) rows.set(key, { key, kind: tx.type, name: tx.categoryName, byMonth: {} });
        const row = rows.get(key);
        const monthKey = monthKeyOfDate(tx.date);
        (row.byMonth[monthKey] ??= []).push(tx);
    });
    return [...rows.values()].map((row) => {
        const sums = Object.fromEntries(Object.entries(row.byMonth).map(([key, txs]) => [key, sumByCurrency(txs)]));
        return { ...row, sums, total: mergeCurrencyMaps(...Object.values(sums)) };
    });
}

function rowsOf(kind) {
    return projection.rows
        .filter((row) => row.kind === kind)
        .sort((a, b) => magnitudeOf(b.total) - magnitudeOf(a.total));
}

// Per currency, the largest cell of the kind: a cell is shaded against its own currency's maximum, as a BTC cell
// and a BRL cell are not comparable in raw units.
function maxCellByCurrency(rows) {
    const maxima = {};
    rows.forEach((row) => {
        Object.values(row.sums).forEach((sums) => {
            Object.keys(sums).forEach((currency) => {
                maxima[currency] = Math.max(sums[currency], maxima[currency] || 0);
            });
        });
    });
    return maxima;
}

function heatStyleOf(kind, sums, maxima) {
    const currency = primaryCurrencyOf(sums);
    const value = valueIn(sums, currency);
    const ratio = Math.pow(value / (valueIn(maxima, currency) || value), HEAT_EXPONENT);
    const opacity = Math.min(1, Math.max(MIN_HEAT_OPACITY, ratio));
    const color = opacity > LIGHT_TEXT_OPACITY ? '#fff' : 'var(--text-main)';
    return `background: rgba(${HEAT_RGB[kind]}, ${opacity}); color: ${color};`;
}

function cellHtml(row, month, maxima) {
    const sums = row.sums[month.key];
    if (!sums || magnitudeOf(sums) === 0) return `<td class="heatmap-empty">${EMPTY_CELL}</td>`;
    return `
        <td style="padding:0.4rem;">
            <button type="button" class="heatmap-cell-value" style="${heatStyleOf(row.kind, sums, maxima)}"
                    data-row-key="${escapeHtml(row.key)}" data-month-key="${month.key}"
                    onclick="projectionsPage.showCellDetails(this)">${formatMultiCurrency(sums)}</button>
        </td>`;
}

function rowHtml(row, months, maxima) {
    return `<tr><td>${escapeHtml(row.name || text.t('category_none'))}</td>${months.map((month) => cellHtml(row, month, maxima)).join('')}<td>${formatMultiCurrency(row.total)}</td></tr>`;
}

function headerHtml(months) {
    const monthCells = months.map((month) => `<th>${shortMonthLabel(month)}</th>`).join('');
    return `<th>${text.t('col_category')}</th>${monthCells}<th>${text.t('col_projected_total')}</th>`;
}

function footerOf(rows, months) {
    const byMonth = months.map((month) => mergeCurrencyMaps(...rows.map((row) => row.sums[month.key])));
    return { byMonth, overall: mergeCurrencyMaps(...rows.map((row) => row.total)) };
}

function footerHtml(kind, rows, months) {
    if (rows.length === 0) return '';
    const { byMonth, overall } = footerOf(rows, months);
    const cell = (map) =>
        `<td style="font-weight:700; color:${KIND_COLOR[kind]};">${magnitudeOf(map) === 0 ? EMPTY_CELL : formatMultiCurrency(map)}</td>`;
    return `<tr><td style="text-align:left; font-weight:700;">${text.t('total')}</td>${byMonth.map(cell).join('')}${cell(overall)}</tr>`;
}

function renderHeatTable(kind) {
    const ids = TABLE_IDS[kind];
    const { months } = projection;
    const rows = rowsOf(kind);
    const maxima = maxCellByCurrency(rows);
    document.getElementById(ids.head).innerHTML = headerHtml(months);
    document.getElementById(ids.body).innerHTML =
        rows.length === 0
            ? `<tr><td colspan="${months.length + 2}" class="heatmap-empty" style="text-align:center;">${text.t(EMPTY_KEYS[kind])}</td></tr>`
            : rows.map((row) => rowHtml(row, months, maxima)).join('');
    document.getElementById(ids.foot).innerHTML = footerHtml(kind, rows, months);
}

function lineDataset(label, data, color, extra) {
    return { label, data, borderColor: color, borderWidth: 2.5, tension: 0.45, fill: false, ...extra };
}

function lineChartConfig(months, income, expense, currency) {
    const net = income.map((value, index) => value - expense[index]);
    return {
        type: 'line',
        data: {
            labels: months.map(shortMonthLabel),
            datasets: [
                lineDataset(text.t('line_income'), income, LINE_COLORS[TYPE_INCOME]),
                lineDataset(text.t('line_expense'), expense, LINE_COLORS[TYPE_EXPENSE]),
                lineDataset(text.t('line_net'), net, LINE_COLORS[NET_KEY], { borderWidth: 2, borderDash: LINE_DASH }),
            ],
        },
        options: {
            maintainAspectRatio: false,
            plugins: { tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label}: ${formatCurrency(ctx.raw, currency)}` } } },
            scales: { y: { ticks: { callback: (value) => formatCurrency(value, currency) } } },
        },
    };
}

// Chart.js draws one numeric series, so the chart shows ONE real currency (never a converted total); the tables
// list every currency.
function destroyLineChart() {
    if (lineChart) lineChart.destroy();
    lineChart = null;
}

function renderLineChart() {
    const { months } = projection;
    const totals = Object.fromEntries(KINDS.map((kind) => [kind, footerOf(rowsOf(kind), months)]));
    const all = mergeCurrencyMaps(...KINDS.flatMap((kind) => [...totals[kind].byMonth, totals[kind].overall]));
    const currency = primaryCurrencyOf(all);
    const several = Object.keys(all).length > 1;
    chartCurrencyNote.hidden = !several;
    chartCurrencyNote.textContent = several ? text.fill('chart_currency_note', { currency }) : '';
    const series = (kind) => totals[kind].byMonth.map((map) => valueIn(map, currency));
    destroyLineChart();
    lineChart = new Chart(
        document.getElementById('projectionLineChart').getContext('2d'),
        lineChartConfig(months, series(TYPE_INCOME), series(TYPE_EXPENSE), currency),
    );
}

function render() {
    KINDS.forEach(renderHeatTable);
    drawCharts(renderLineChart);
    refreshOpenDialog();
}

// Chart.js comes from a CDN: when it is missing or throws, the tables stay and only the chart is lost.
function drawCharts(draw) {
    if (typeof Chart === 'undefined') return console.warn('Chart.js was not loaded.');
    try {
        draw();
    } catch (err) {
        console.error('Error drawing the chart:', err);
    }
}

// A failed load leaves nothing of an earlier one: no month, row or total, no chart; the tables say why.
function showLoadError() {
    projection = { months: [], rows: [] };
    destroyLineChart();
    chartCurrencyNote.hidden = true;
    chartCurrencyNote.textContent = '';
    KINDS.forEach((kind) => {
        const ids = TABLE_IDS[kind];
        document.getElementById(ids.head).innerHTML = '';
        document.getElementById(ids.foot).innerHTML = '';
        document.getElementById(ids.body).innerHTML =
            `<tr><td colspan="${selectedHorizon + 2}" class="state state-error" role="alert">${text.t('toast_load_error')}</td></tr>`;
    });
    refreshOpenDialog();
}

// Reloads can overlap (a filter change, a live update): only the latest load that is still on screen writes into the page.
async function loadDashboardData() {
    const isActiveFragment = window.PATTY.current();
    const loadId = ++latestLoad;
    const isCurrent = () => isActiveFragment() && loadId === latestLoad;
    setBusy(true);
    try {
        const months = projectionMonthsFrom(selectedYear, selectedMonth, selectedHorizon);
        const lists = await Promise.all(months.map((month) => fetchMonthTransactions(month.year, month.month)));
        if (!isCurrent()) return;
        projection = { months, rows: buildRows(lists.flat(), months) };
        render();
    } catch (err) {
        console.error('Error loading the projections dashboard:', err);
        if (isCurrent()) {
            showLoadError();
            window.PATTY.toast(text.t('toast_load_error'), 'error');
        }
    } finally {
        if (isCurrent()) setBusy(false);
    }
}

function modalRowHtml(tx) {
    const income = tx.type === TYPE_INCOME;
    return `
        <tr>
            <td style="padding:0.5rem 0.75rem;">${window.PATTY.formatDate(tx.date)}</td>
            <td style="padding:0.5rem 0.75rem; font-weight:500;">${escapeHtml(tx.description)}</td>
            <td style="padding:0.5rem 0.75rem;">${escapeHtml(tx.accountName)}</td>
            <td style="padding:0.5rem 0.75rem; text-align:right; font-weight:700; white-space:nowrap; color:${KIND_COLOR[tx.type]}">${income ? '+' : '-'} ${formatCurrency(tx.amount, tx.currency)}</td>
        </tr>`;
}

// Fills the dialog from the current projection for a row and month; false when that cell is no longer in it.
function fillDetails({ rowKey, monthKey }) {
    const row = projection.rows.find((candidate) => candidate.key === rowKey);
    const entries = [...(row?.byMonth[monthKey] ?? [])].sort((a, b) => a.date.localeCompare(b.date));
    if (entries.length === 0) return false;
    document.getElementById('modal-details-subtitle').textContent = text.fill('modal_subtitle', {
        category: row.name || text.t('category_none'),
        month: longMonthLabel(monthKey),
    });
    document.getElementById('modal-details-table-body').innerHTML = entries.map(modalRowHtml).join('');
    return true;
}

function showCellDetails(cell) {
    const opener = { rowKey: cell.dataset.rowKey, monthKey: cell.dataset.monthKey };
    if (!fillDetails(opener)) return;
    modalOpener = opener;
    modal.classList.add('open');
    document.getElementById('modal-close-button').focus();
}

// An open dialog follows every load: refilled from the new projection, or closed when its cell is gone.
function refreshOpenDialog() {
    if (modalOpener && !fillDetails(modalOpener)) closeModal();
}

// A live update re-renders the heat map while the dialog is open: focus goes back to the cell now on screen for
// the same row and month, or to the first cell when that one is gone.
function focusOpenerCell(opener) {
    const cells = Array.from(document.querySelectorAll('.heatmap-cell-value'));
    const sameCell = cells.find((cell) => cell.dataset.rowKey === opener.rowKey && cell.dataset.monthKey === opener.monthKey);
    const target = sameCell ?? cells[0];
    if (target) target.focus();
}

function closeModal() {
    modal.classList.remove('open');
    if (modalOpener) focusOpenerCell(modalOpener);
    modalOpener = null;
}

// While the dialog is open Tab cycles between its own buttons, and focus that is outside it is pulled back in.
function trapTab(event) {
    const focusable = Array.from(modal.querySelectorAll(FOCUSABLE_SELECTOR));
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    const leavesFirst = event.shiftKey && active === first;
    const leavesLast = !event.shiftKey && active === last;
    if (!focusable.includes(active) || leavesFirst || leavesLast) {
        event.preventDefault();
        (leavesFirst ? last : first).focus();
    }
}

function handleDocumentKeydown(event) {
    if (!modal.classList.contains('open')) return;
    if (event.key === KEY_ESCAPE) closeModal();
    if (event.key === KEY_TAB) trapTab(event);
}

function handleFilterChange() {
    selectedMonth = Number(monthSelect.value);
    selectedYear = Number(yearSelect.value);
    selectedHorizon = Number(horizonSelect.value);
    loadDashboardData();
}

function handleAppDataChanged(entities) {
    if (entities.some((tag) => ENTITY_TAGS.includes(tag))) loadDashboardData();
}

function fillSelectOptions() {
    Array.from(monthSelect.options).forEach((option) => {
        option.textContent = monthName(Number(option.value));
    });
    Array.from(horizonSelect.options).forEach((option) => {
        option.textContent = text.fill('horizon_option', { count: option.value });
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
fillSelectOptions();
monthSelect.value = String(selectedMonth);
yearSelect.value = String(selectedYear);
horizonSelect.value = String(selectedHorizon);
initCustomSelects();
[monthSelect, yearSelect, horizonSelect].forEach((select) => select.addEventListener('change', handleFilterChange));
listenWhileOnScreen('click', closeCustomSelects);
listenWhileOnScreen('keydown', handleDocumentKeydown);
loadDashboardData();
});
