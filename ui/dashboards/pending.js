/* global Chart, flatpickr -- the shell's: Chart.js and Flatpickr */
window.PATTY.definePage('pending', function () {
window.pendingPage = {
    toggleSort: toggleSort,
    closeModal: closeModal,
    confirmTx: confirmTx,
    handleConfirmSubmit: handleConfirmSubmit,
    deleteTx: deleteTx,
};

const TRANSLATIONS = {
    en: {
        pending_title: "Pending Transactions",
        pending_subtitle: "Monitor, review and confirm your expected and recurring entries",
        reference_label: "Reference:",
        january: "January", february: "February", march: "March", april: "April", may: "May", june: "June",
        july: "July", august: "August", september: "September", october: "October", november: "November", december: "December",
        kpi_income: "Expected Income",
        kpi_expense: "Expected Expenses",
        kpi_net: "Expected Net Balance",
        panel_title: "Pending Entries",
        search_placeholder: "Search by description or tag...",
        filter_type_both: "Both",
        filter_type_expense: "Expenses",
        filter_type_income: "Income",
        filter_categories: "Categories",
        filter_accounts: "Accounts",
        filter_all: "All",
        filter_none: "None",
        filter_no_categories: "No categories",
        filter_no_accounts: "No accounts",
        filter_categories_count_one: "{count} category",
        filter_categories_count_other: "{count} categories",
        filter_accounts_count_one: "{count} account",
        filter_accounts_count_other: "{count} accounts",
        group_accounts: "Accounts",
        group_credit_cards: "Credit Cards",
        category_none: "Uncategorized",
        col_date: "Date",
        col_type: "Type",
        col_description: "Description",
        col_category: "Category",
        col_account: "Account / Card",
        col_amount: "Amount",
        col_actions: "Actions",
        type_income: "Income",
        type_expense: "Expense",
        action_confirm: "Confirm",
        action_delete: "Delete",
        no_pending_transactions: "No pending transactions found for the selected filters.",
        pagination_range: "Showing {from}–{to} of {total} transactions",
        pagination_empty: "Showing 0 of 0 transactions",
        btn_prev: "Previous",
        btn_next: "Next",
        chart_currency_label: "Currency:",
        chart_by_category: "Expenses by Category ({currency})",
        chart_top_expenses: "Top Pending Expenses ({currency})",
        chart_value_series: "Amount ({currency})",
        chart_category_label: "Expenses by category",
        chart_top_label: "Top pending expenses",
        modal_confirm_tx_title: "Confirm Entry",
        label_entry: "Entry",
        label_confirm_date: "Confirmation Date",
        label_value: "Amount",
        btn_cancel: "Cancel",
        btn_confirm: "Confirm",
        btn_close: "Close",
        date_picker_format: "m/d/Y",
        picker_scroll_title: "Scroll to increment",
        picker_toggle_title: "Click to toggle",
        picker_month_label: "Month",
        picker_year_label: "Year",
        picker_hour_label: "Hour",
        picker_minute_label: "Minute",
        picker_range_separator: " to ",
        picker_week_abbreviation: "Wk",
        confirm_delete_transaction: 'Permanently delete the transaction "{description}"?',
        toast_load_error: "Error loading data from the server. Try again.",
        toast_confirm_success: 'Transaction "{description}" confirmed successfully!',
        toast_confirm_error: "Error confirming: {message}",
        toast_delete_success: 'Transaction "{description}" deleted successfully!',
        toast_delete_error: "Error deleting the transaction: {message}",
        toast_network_error: "Network error. Try again.",
        error_confirm_fallback: "Could not confirm the transaction.",
        error_unknown: "This transaction no longer exists.",
        error_conflict: "The transaction changed at the same time. Try again.",
        error_delete_fallback: "Could not delete the transaction.",

    },
    pt: {
        pending_title: "Transações Pendentes",
        pending_subtitle: "Monitore, analise e confirme seus lançamentos previstos e recorrentes",
        reference_label: "Referência:",
        january: "Janeiro", february: "Fevereiro", march: "Março", april: "Abril", may: "Maio", june: "Junho",
        july: "Julho", august: "Agosto", september: "Setembro", october: "Outubro", november: "Novembro", december: "Dezembro",
        kpi_income: "Receitas Previstas",
        kpi_expense: "Despesas Previstas",
        kpi_net: "Saldo Líquido Previsto",
        panel_title: "Lista de Lançamentos Pendentes",
        search_placeholder: "Pesquisar por descrição ou tag...",
        filter_type_both: "Ambos",
        filter_type_expense: "Despesas",
        filter_type_income: "Receitas",
        filter_categories: "Categorias",
        filter_accounts: "Contas",
        filter_all: "Todas",
        filter_none: "Nenhuma",
        filter_no_categories: "Nenhuma Categoria",
        filter_no_accounts: "Nenhuma Conta",
        filter_categories_count_one: "{count} Categoria",
        filter_categories_count_other: "{count} Categorias",
        filter_accounts_count_one: "{count} Conta",
        filter_accounts_count_other: "{count} Contas",
        group_accounts: "Contas",
        group_credit_cards: "Cartões de Crédito",
        category_none: "Sem Categoria",
        col_date: "Data",
        col_type: "Tipo",
        col_description: "Descrição",
        col_category: "Categoria",
        col_account: "Conta / Cartão",
        col_amount: "Valor",
        col_actions: "Ações",
        type_income: "Receita",
        type_expense: "Despesa",
        action_confirm: "Confirmar",
        action_delete: "Excluir",
        no_pending_transactions: "Nenhuma transação pendente encontrada para os filtros selecionados.",
        pagination_range: "Exibindo {from}–{to} de {total} transações",
        pagination_empty: "Exibindo 0 de 0 transações",
        btn_prev: "Anterior",
        btn_next: "Próxima",
        chart_currency_label: "Moeda:",
        chart_by_category: "Despesas por Categoria ({currency})",
        chart_top_expenses: "Maiores Despesas Previstas ({currency})",
        chart_value_series: "Valor ({currency})",
        chart_category_label: "Despesas por categoria",
        chart_top_label: "Maiores despesas previstas",
        modal_confirm_tx_title: "Confirmar Lançamento",
        label_entry: "Lançamento",
        label_confirm_date: "Data da Confirmação",
        label_value: "Valor",
        btn_cancel: "Cancelar",
        btn_confirm: "Confirmar",
        btn_close: "Fechar",
        date_picker_format: "d/m/Y",
        picker_scroll_title: "Role para alterar",
        picker_toggle_title: "Clique para alternar",
        picker_month_label: "Mês",
        picker_year_label: "Ano",
        picker_hour_label: "Hora",
        picker_minute_label: "Minuto",
        picker_range_separator: " até ",
        picker_week_abbreviation: "Sem",
        confirm_delete_transaction: 'Deseja excluir definitivamente a transação "{description}"?',
        toast_load_error: "Erro ao carregar dados do servidor. Tente novamente.",
        toast_confirm_success: 'Transação "{description}" confirmada com sucesso!',
        toast_confirm_error: "Erro ao confirmar: {message}",
        toast_delete_success: 'Transação "{description}" excluída com sucesso!',
        toast_delete_error: "Erro ao excluir a transação: {message}",
        toast_network_error: "Erro de rede. Tente novamente.",
        error_confirm_fallback: "Não foi possível confirmar a transação.",
        error_unknown: "Esta transação não existe mais.",
        error_conflict: "A transação foi alterada ao mesmo tempo. Tente novamente.",
        error_delete_fallback: "Não foi possível excluir a transação.",

    },
    es: {
        pending_title: "Transacciones Pendientes",
        pending_subtitle: "Monitoree, analice y confirme sus movimientos previstos y recurrentes",
        reference_label: "Referencia:",
        january: "Enero", february: "Febrero", march: "Marzo", april: "Abril", may: "Mayo", june: "Junio",
        july: "Julio", august: "Agosto", september: "Septiembre", october: "Octubre", november: "Noviembre", december: "Diciembre",
        kpi_income: "Ingresos Previstos",
        kpi_expense: "Gastos Previstos",
        kpi_net: "Saldo Neto Previsto",
        panel_title: "Lista de Movimientos Pendientes",
        search_placeholder: "Buscar por descripción o etiqueta...",
        filter_type_both: "Ambos",
        filter_type_expense: "Gastos",
        filter_type_income: "Ingresos",
        filter_categories: "Categorías",
        filter_accounts: "Cuentas",
        filter_all: "Todas",
        filter_none: "Ninguna",
        filter_no_categories: "Ninguna Categoría",
        filter_no_accounts: "Ninguna Cuenta",
        filter_categories_count_one: "{count} Categoría",
        filter_categories_count_other: "{count} Categorías",
        filter_accounts_count_one: "{count} Cuenta",
        filter_accounts_count_other: "{count} Cuentas",
        group_accounts: "Cuentas",
        group_credit_cards: "Tarjetas de Crédito",
        category_none: "Sin Categoría",
        col_date: "Fecha",
        col_type: "Tipo",
        col_description: "Descripción",
        col_category: "Categoría",
        col_account: "Cuenta / Tarjeta",
        col_amount: "Importe",
        col_actions: "Acciones",
        type_income: "Ingreso",
        type_expense: "Gasto",
        action_confirm: "Confirmar",
        action_delete: "Eliminar",
        no_pending_transactions: "No se encontraron transacciones pendientes con los filtros seleccionados.",
        pagination_range: "Mostrando {from}–{to} de {total} transacciones",
        pagination_empty: "Mostrando 0 de 0 transacciones",
        btn_prev: "Anterior",
        btn_next: "Siguiente",
        chart_currency_label: "Moneda:",
        chart_by_category: "Gastos por Categoría ({currency})",
        chart_top_expenses: "Mayores Gastos Previstos ({currency})",
        chart_value_series: "Importe ({currency})",
        chart_category_label: "Gastos por categoría",
        chart_top_label: "Mayores gastos previstos",
        modal_confirm_tx_title: "Confirmar Movimiento",
        label_entry: "Movimiento",
        label_confirm_date: "Fecha de Confirmación",
        label_value: "Importe",
        btn_cancel: "Cancelar",
        btn_confirm: "Confirmar",
        btn_close: "Cerrar",
        date_picker_format: "d/m/Y",
        picker_scroll_title: "Desplázate para cambiar",
        picker_toggle_title: "Haz clic para alternar",
        picker_month_label: "Mes",
        picker_year_label: "Año",
        picker_hour_label: "Hora",
        picker_minute_label: "Minuto",
        picker_range_separator: " a ",
        picker_week_abbreviation: "Sem",
        confirm_delete_transaction: '¿Desea eliminar definitivamente la transacción "{description}"?',
        toast_load_error: "Error al cargar los datos del servidor. Inténtelo de nuevo.",
        toast_confirm_success: '¡Transacción "{description}" confirmada con éxito!',
        toast_confirm_error: "Error al confirmar: {message}",
        toast_delete_success: '¡Transacción "{description}" eliminada con éxito!',
        toast_delete_error: "Error al eliminar la transacción: {message}",
        toast_network_error: "Error de red. Inténtelo de nuevo.",
        error_confirm_fallback: "No se pudo confirmar la transacción.",
        error_unknown: "Esta transacción ya no existe.",
        error_conflict: "La transacción cambió al mismo tiempo. Inténtalo de nuevo.",
        error_delete_fallback: "No se pudo eliminar la transacción.",

    }
};

const text = window.PATTY.i18n(TRANSLATIONS);
const { escapeHtml } = window.PATTY;

// The sentinel keeps an uncategorized transaction apart from a real category named like its label.
const JSON_HEADERS = { 'Content-Type': 'application/json' };
const UNCATEGORIZED_KEY = '\u0000uncategorized';
const ENTITY_TAGS = ['transaction', 'recurring', 'account', 'category', 'creditCard', 'tag', 'userSettings'];
const CATEGORY_MULTISELECT = 'category-multiselect';
const ACCOUNT_MULTISELECT = 'account-multiselect';
const MULTISELECT_KEYS = {
    [CATEGORY_MULTISELECT]: {
        all: 'filter_categories',
        none: 'filter_no_categories',
        one: 'filter_categories_count_one',
        other: 'filter_categories_count_other',
    },
    [ACCOUNT_MULTISELECT]: {
        all: 'filter_accounts',
        none: 'filter_no_accounts',
        one: 'filter_accounts_count_one',
        other: 'filter_accounts_count_other',
    },
};
const SHORT_DAY_MONTH = { day: '2-digit', month: '2-digit' };

let allTransactions = [];
let filteredTransactions = [];
let currentPage = 1;
const itemsPerPage = 12;
let latestLoad = 0;

// Custom filter states: the selected keys, and every key the dropdown offers
let selectedCategories = new Set();
let selectedAccounts = new Set();
let categoryKeys = [];
let accountKeys = [];
let creditAccountNames = new Set();

let sortColumn = 'date';
let sortDirection = 'asc';

const vibrantColors = [
    { hex: '#8b5cf6', bg: 'rgba(139, 92, 246, 0.1)', border: 'rgba(139, 92, 246, 0.25)', text: '#c084fc' }, // Purple
    { hex: '#3b82f6', bg: 'rgba(59, 130, 246, 0.1)',  border: 'rgba(59, 130, 246, 0.25)',  text: '#93c5fd' }, // Blue
    { hex: '#ec4899', bg: 'rgba(236, 72, 153, 0.1)', border: 'rgba(236, 72, 153, 0.25)', text: '#f9a8d4' }, // Pink
    { hex: '#f43f5e', bg: 'rgba(244, 63, 94, 0.1)',  border: 'rgba(244, 63, 94, 0.25)',  text: '#fda4af' }, // Rose
    { hex: '#06b6d4', bg: 'rgba(6, 182, 212, 0.1)',   border: 'rgba(6, 182, 212, 0.25)',   text: '#67e8f9' }, // Cyan
    { hex: '#f59e0b', bg: 'rgba(245, 158, 11, 0.1)',  border: 'rgba(245, 158, 11, 0.25)',  text: '#fcd34d' }, // Amber
    { hex: '#f97316', bg: 'rgba(249, 115, 22, 0.1)',  border: 'rgba(249, 115, 22, 0.25)',  text: '#fdba74' }, // Orange
    { hex: '#a855f7', bg: 'rgba(168, 85, 247, 0.1)',  border: 'rgba(168, 85, 247, 0.25)',  text: '#d8b4fe' }, // Violet
    { hex: '#6366f1', bg: 'rgba(99, 102, 241, 0.1)',  border: 'rgba(99, 102, 241, 0.25)',  text: '#a5b4fc' }  // Indigo
];

const incomeColors = [
    { hex: '#10b981', bg: 'rgba(16, 185, 129, 0.1)',  border: 'rgba(16, 185, 129, 0.25)',  text: '#6ee7b7' }, // Emerald
    { hex: '#14b8a6', bg: 'rgba(20, 184, 166, 0.1)',  border: 'rgba(20, 184, 166, 0.25)',  text: '#5eead4' }, // Teal
    { hex: '#22c55e', bg: 'rgba(34, 197, 94, 0.1)',   border: 'rgba(34, 197, 94, 0.25)',   text: '#86efac' }, // Green
    { hex: '#059669', bg: 'rgba(5, 150, 105, 0.1)',   border: 'rgba(5, 150, 105, 0.25)',   text: '#a7f3d0' }  // Jade
];

const categoryColors = {};
let expenseColorCounter = 0;
let incomeColorCounter = 0;

function getCategoryColor(catKey, type = 'expense') {
    const normalized = catKey || UNCATEGORIZED_KEY;
    const cacheKey = `${type}_${normalized}`;
    if (!categoryColors[cacheKey]) {
        if (type === 'income') {
            categoryColors[cacheKey] = incomeColors[incomeColorCounter % incomeColors.length];
            incomeColorCounter++;
        } else {
            categoryColors[cacheKey] = vibrantColors[expenseColorCounter % vibrantColors.length];
            expenseColorCounter++;
        }
    }
    return categoryColors[cacheKey];
}

function categoryLabel(catKey) {
    return !catKey || catKey === UNCATEGORIZED_KEY ? text.t('category_none') : catKey;
}

function pad2(number) {
    return String(number).padStart(2, '0');
}

// Primary currency of the loaded period (KPI first line, chart default) and the currency
// the charts currently show; a chart never mixes currencies.
let primary = window.PATTY.baseCurrency;
let chartCurrency = window.PATTY.baseCurrency;
let chartCurrencyChosen = false;

let catChartInstance = null;
let topExpChartInstance = null;

const monthSelect = document.getElementById('month-select');
const yearSelect = document.getElementById('year-select');
const searchInput = document.getElementById('search-text');
const filterType = document.getElementById('filter-type');
const tableBody = document.getElementById('table-body');
const noDataMsg = document.getElementById('no-data');
const paginationText = document.getElementById('pagination-text');
const btnPrev = document.getElementById('btn-prev');
const btnNext = document.getElementById('btn-next');
const tableLoading = document.getElementById('table-loading');

const now = new Date();
const params = new URLSearchParams(window.location.search);
const defaultMonth = parseInt(params.get('month')) || (now.getMonth() + 1);
const defaultYear = parseInt(params.get('year')) || now.getFullYear();
monthSelect.value = String(defaultMonth);
yearSelect.value = String(defaultYear);

function formatCurrency(value, currency) {
    return window.PATTY.formatMoney(value, currency || window.PATTY.baseCurrency);
}

function setupMultiselectToggles() {
    document.querySelectorAll('.multiselect-container').forEach(container => {
        const btn = container.querySelector('.multiselect-btn');
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            document.querySelectorAll('.multiselect-container').forEach(c => {
                if (c !== container) c.classList.remove('open');
            });
            container.classList.toggle('open');
        });
    });

    document.addEventListener('click', (e) => {
        document.querySelectorAll('.multiselect-container').forEach(c => {
            if (!c.contains(e.target)) {
                c.classList.remove('open');
            }
        });
    });
}

function updateMultiselectButton(dropdownId, count, total) {
    const container = document.getElementById(dropdownId);
    const label = container.querySelector('.multiselect-label');
    const keys = MULTISELECT_KEYS[dropdownId];

    if (count === total && total > 0) {
        label.textContent = text.t(keys.all); // Always keep clean label when all selected
    } else if (count === 0) {
        label.textContent = text.t(keys.none);
    } else {
        label.textContent = text.fill(count === 1 ? keys.one : keys.other, { count: window.PATTY.formatNumber(count) });
    }
}

// One checkbox row of a multiselect: toggling it adds or removes its key from the selection.
function createMultiselectOption({ key, label, checked, selection, dropdownId, total }) {
    if (checked) selection.add(key);

    const optionDiv = document.createElement('div');
    optionDiv.className = 'multiselect-option';
    optionDiv.innerHTML = `
        <label style="display: flex; align-items: center; gap: 0.5rem; width: 100%; cursor: pointer; margin: 0;">
            <input type="checkbox" ${checked ? 'checked' : ''}>
            <span style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 200px;">${escapeHtml(label)}</span>
        </label>
    `;

    optionDiv.querySelector('input').addEventListener('change', (e) => {
        if (e.target.checked) {
            selection.add(key);
        } else {
            selection.delete(key);
        }
        updateMultiselectButton(dropdownId, selection.size, total());
        applyFiltersAndRender(false);
    });

    return optionDiv;
}

function createGroupHeader(label, marginTop) {
    const header = document.createElement('div');
    header.style = `font-size:0.65rem; font-weight:700; color:var(--text-dark); margin:${marginTop} 0.25rem 0.15rem; text-transform:uppercase; letter-spacing:0.05em;`;
    header.textContent = label;
    return header;
}

function fillCategoryOptions(cats) {
    const optionsContainer = document.getElementById('category-multiselect-options');
    optionsContainer.innerHTML = '';
    selectedCategories.clear();

    const sorted = cats.slice().sort((a, b) => a.name.localeCompare(b.name, window.PATTY.locale));
    const entries = [{ key: UNCATEGORIZED_KEY, label: text.t('category_none') }]
        .concat(sorted.map(c => ({ key: c.name, label: c.name })));
    categoryKeys = entries.map(entry => entry.key);

    entries.forEach(entry => {
        optionsContainer.appendChild(createMultiselectOption({
            ...entry,
            checked: true,
            selection: selectedCategories,
            dropdownId: CATEGORY_MULTISELECT,
            total: () => categoryKeys.length,
        }));
    });

    updateMultiselectButton(CATEGORY_MULTISELECT, selectedCategories.size, categoryKeys.length);
}

function fillAccountOptions(accs) {
    const optionsContainer = document.getElementById('account-multiselect-options');
    optionsContainer.innerHTML = '';
    selectedAccounts.clear();

    const sorted = accs.slice().sort((a, b) => a.name.localeCompare(b.name, window.PATTY.locale));
    accountKeys = sorted.map(a => a.name);

    const normalAccounts = sorted.filter(a => a.type !== 'credit');
    const creditCards = sorted.filter(a => a.type === 'credit');
    creditAccountNames = new Set(creditCards.map(a => a.name));

    const addOptions = (list, checked) => list.forEach(a => {
        optionsContainer.appendChild(createMultiselectOption({
            key: a.name,
            label: a.name,
            checked,
            selection: selectedAccounts,
            dropdownId: ACCOUNT_MULTISELECT,
            total: () => accountKeys.length,
        }));
    });

    // Normal accounts are checked by default, credit cards are not
    if (normalAccounts.length > 0) {
        optionsContainer.appendChild(createGroupHeader(text.t('group_accounts'), '0.35rem'));
        addOptions(normalAccounts, true);
    }
    if (creditCards.length > 0) {
        optionsContainer.appendChild(createGroupHeader(text.t('group_credit_cards'), '0.5rem'));
        addOptions(creditCards, false);
    }

    updateMultiselectButton(ACCOUNT_MULTISELECT, selectedAccounts.size, accountKeys.length);
}

async function fetchDropdownData() {
    const isActiveFragment = window.PATTY.current();
    try {
        const [catsRes, accsRes] = await Promise.all([
            fetch('/api/categories'),
            fetch('/api/accounts')
        ]);
        if (!isActiveFragment()) return;

        if (catsRes.ok) {
            const cats = await catsRes.json();
            if (!isActiveFragment()) return;
            fillCategoryOptions(cats);
        }

        if (accsRes.ok) {
            const accs = await accsRes.json();
            if (!isActiveFragment()) return;
            fillAccountOptions(accs);
        }
    } catch (err) {
        console.error("Error loading filters data", err);
    }
}

// Select all / clear all of one multiselect: the dropdown's checkboxes and its selection stay in step.
function setMultiselectSelection(dropdownId, selection, keys, selectAll) {
    document.querySelectorAll(`#${dropdownId}-options input[type="checkbox"]`).forEach(cb => {
        cb.checked = selectAll;
    });
    selection.clear();
    if (selectAll) keys.forEach(key => selection.add(key));
    updateMultiselectButton(dropdownId, selection.size, keys.length);
    applyFiltersAndRender(false);
}

function setupActionLinks() {
    [
        [CATEGORY_MULTISELECT, selectedCategories, () => categoryKeys],
        [ACCOUNT_MULTISELECT, selectedAccounts, () => accountKeys],
    ].forEach(([dropdownId, selection, keys]) => {
        document.querySelector(`#${dropdownId} .select-all`).addEventListener('click', (e) => {
            e.stopPropagation();
            setMultiselectSelection(dropdownId, selection, keys(), true);
        });
        document.querySelector(`#${dropdownId} .clear-all`).addEventListener('click', (e) => {
            e.stopPropagation();
            setMultiselectSelection(dropdownId, selection, keys(), false);
        });
    });
}

async function fetchPendingTransactions(year, month) {
    const allItems = [];
    let cursor = null;

    while (true) {
        const queryParams = new URLSearchParams({
            month: String(month),
            year: String(year),
            status: 'pending',
            sort: 'date',
            dir: 'desc'
        });
        if (cursor) {
            queryParams.set('cursor', cursor);
        }

        const res = await fetch(`/api/transactions?${queryParams.toString()}`);
        if (!res.ok) throw new Error(`HTTP error ${res.status}`);

        const data = await res.json();

        let items = [];
        let nextCursor = null;
        if (data && typeof data === 'object') {
            if (Array.isArray(data.items)) {
                items = data.items;
                nextCursor = data.nextCursor;
            } else if (Array.isArray(data)) {
                items = data;
            }
        }

        allItems.push(...items);

        if (!nextCursor) {
            break;
        }
        cursor = nextCursor;
    }

    return allItems;
}

// Main data loader. Reloads can overlap (a filter change, a live update): only the latest load that is
// still on screen writes into the page.
async function fetchDashboardData(focusToday = false) {
    const isActiveFragment = window.PATTY.current();
    const loadId = ++latestLoad;
    const isCurrent = () => isActiveFragment() && loadId === latestLoad;
    tableLoading.classList.add('active');
    const month = parseInt(monthSelect.value);
    const year = parseInt(yearSelect.value);

    try {
        const loaded = await fetchPendingTransactions(year, month);
        if (!isCurrent()) return;
        allTransactions = loaded;

        updateKPIs();
        applyFiltersAndRender(focusToday);
        renderCharts();
    } catch (err) {
        console.error("Dashboard Load Error:", err);
        if (isCurrent()) window.PATTY.toast(text.t('toast_load_error'), "error");
    } finally {
        if (isCurrent()) tableLoading.classList.remove('active');
    }
}

// Calculate KPI values — per-currency (never mixed into one total). The primary currency
// (the user's base currency when the data has it, else the most active one) is the first
// line; any other currency present is a secondary line, so a crypto account's activity
// isn't silently dropped from these cards.
function updateKPIs() {
    const incByCurrency = {};
    const expByCurrency = {};

    allTransactions.forEach(t => {
        const currency = t.currency || window.PATTY.baseCurrency;
        const amt = t.amount || 0;
        if (t.type === 'income') {
            incByCurrency[currency] = (incByCurrency[currency] || 0) + amt;
        } else if (t.type === 'expense') {
            expByCurrency[currency] = (expByCurrency[currency] || 0) + amt;
        }
    });

    primary = window.primaryCurrencyOf(window.mergeCurrencyMaps(incByCurrency, expByCurrency));

    const currencies = Array.from(new Set([...Object.keys(incByCurrency), ...Object.keys(expByCurrency), primary]))
        .sort((a, b) => (a === primary ? -1 : b === primary ? 1 : a.localeCompare(b)));

    const netByCurrency = {};
    currencies.forEach(c => {
        netByCurrency[c] = (incByCurrency[c] || 0) - (expByCurrency[c] || 0);
    });

    const renderLines = (map) => {
        const primaryVal = map[primary] || 0;
        const secondary = currencies.filter(c => c !== primary && map[c]);
        return `<span>${escapeHtml(formatCurrency(primaryVal, primary))}</span>` +
            secondary.map(c => `<span class="secondary-val">${escapeHtml(formatCurrency(map[c], c))}</span>`).join('');
    };

    document.getElementById('kpi-total-income').innerHTML = renderLines(incByCurrency);
    document.getElementById('kpi-total-expense').innerHTML = renderLines(expByCurrency);

    const netEl = document.getElementById('kpi-net-balance');
    netEl.innerHTML = renderLines(netByCurrency);

    const netPrimary = netByCurrency[primary] || 0;
    const netCard = netEl.closest('.kpi-card');
    if (netPrimary >= 0) {
        netEl.style.color = 'var(--income-color)';
        netCard.style.setProperty('--accent-primary', 'var(--income-color)');
    } else {
        netEl.style.color = 'var(--expense-color)';
        netCard.style.setProperty('--accent-primary', 'var(--expense-color)');
    }
}

function toggleSort(column) {
    if (sortColumn === column) {
        sortDirection = sortDirection === 'asc' ? 'desc' : 'asc';
    } else {
        sortColumn = column;
        sortDirection = 'asc';
    }
    updateSortHeaders();
    applyFiltersAndRender(false);
}

function updateSortHeaders() {
    const columns = ['date', 'type', 'description', 'category', 'account', 'amount'];
    columns.forEach(col => {
        const icon = document.getElementById(`sort-icon-${col}`);
        if (!icon) return;

        if (sortColumn === col) {
            icon.className = `fa-solid fa-sort-${sortDirection === 'asc' ? 'up' : 'down'}`;
            icon.style.opacity = '1';
            icon.style.color = 'var(--accent-primary)';
        } else {
            icon.className = 'fa-solid fa-sort';
            icon.style.opacity = '0.3';
            icon.style.color = 'inherit';
        }
    });
}

// The value a transaction is ordered by under the current sort column.
function sortValueOf(t) {
    if (sortColumn === 'date') return t.date;
    if (sortColumn === 'type') return t.type.toLowerCase();
    if (sortColumn === 'description') return t.description.toLowerCase();
    if (sortColumn === 'category') return categoryLabel(t.categoryName).toLowerCase();
    if (sortColumn === 'account') return t.accountName.toLowerCase();
    // Signed values: expense is negative, income is positive
    return t.type === 'expense' ? -t.amount : t.amount;
}

function compareForSort(a, b) {
    const valA = sortValueOf(a);
    const valB = sortValueOf(b);

    if (valA < valB) return sortDirection === 'asc' ? -1 : 1;
    if (valA > valB) return sortDirection === 'asc' ? 1 : -1;

    // Secondary sort: keep it stable with date if sorting by other fields
    return sortColumn !== 'date' ? a.date.localeCompare(b.date) : 0;
}

function localTodayString() {
    const localToday = new Date();
    return `${localToday.getFullYear()}-${pad2(localToday.getMonth() + 1)}-${pad2(localToday.getDate())}`;
}

function applyFiltersAndRender(focusToday = false) {
    const query = searchInput.value.toLowerCase().trim();
    const typeVal = filterType.value;

    filteredTransactions = allTransactions.filter(t => {
        const descMatch = t.description.toLowerCase().includes(query);
        const tagMatch = t.tags && t.tags.some(tag => tag.toLowerCase().includes(query));
        const matchQuery = !query || descMatch || tagMatch;

        const matchType = !typeVal || t.type === typeVal;

        const matchCategory = selectedCategories.has(t.categoryName || UNCATEGORIZED_KEY);

        const matchAccount = selectedAccounts.has(t.accountName);

        return matchQuery && matchType && matchCategory && matchAccount;
    });

    filteredTransactions.sort(compareForSort);

    if (focusToday && filteredTransactions.length > 0) {
        const todayStr = localTodayString();

        let targetIndex = filteredTransactions.findIndex(t => t.date >= todayStr);
        if (targetIndex === -1) {
            targetIndex = filteredTransactions.length - 1;
        }

        if (targetIndex >= 0) {
            currentPage = Math.floor(targetIndex / itemsPerPage) + 1;
        } else {
            currentPage = 1;
        }
    } else if (!focusToday) {
        currentPage = 1;
    }

    renderTable();
}

function isCardTransaction(t) {
    return Boolean(t.cardName) || creditAccountNames.has(t.accountName);
}

function renderTableRow(t, todayStr) {
    const tr = document.createElement('tr');

    if (t.date === todayStr) {
        tr.className = 'today-row';
    }

    const isIncome = t.type === 'income';
    const badgeTypeClass = isIncome ? 'income' : 'expense';
    const accountIcon = isCardTransaction(t)
        ? '<i class="fa-solid fa-credit-card"></i>'
        : '<i class="fa-solid fa-building-columns"></i>';

    const catKey = t.categoryName || UNCATEGORIZED_KEY;
    const catColor = getCategoryColor(catKey, t.type);

    const typeTitle = escapeHtml(text.t(isIncome ? 'type_income' : 'type_expense'));
    const typeIcon = isIncome
        ? `<i class="fa-solid fa-arrow-trend-up" style="color: var(--income-color); font-size: 0.95rem;" title="${typeTitle}"></i>`
        : `<i class="fa-solid fa-arrow-trend-down" style="color: var(--expense-color); font-size: 0.95rem;" title="${typeTitle}"></i>`;
    const confirmTitle = escapeHtml(text.t('action_confirm'));
    const deleteTitle = escapeHtml(text.t('action_delete'));

    tr.innerHTML = `
        <td class="col-date">${escapeHtml(window.PATTY.formatDate(t.date, SHORT_DAY_MONTH))}</td>
        <td style="text-align: center; vertical-align: middle;">${typeIcon}</td>
        <td class="col-desc">
            <div>${escapeHtml(t.description)}</div>
            ${t.tags && t.tags.length > 0 ? `<div style="margin-top: 4px; display:flex; gap: 4px; flex-wrap:wrap;">${t.tags.map(tag => `<span class="badge-cat" style="font-size:0.7rem; padding:1px 4px; border-radius:4px; color:#c084fc; border-color:rgba(192, 132, 252, 0.2); background:rgba(192, 132, 252, 0.05);"><i class="fa-solid fa-tag" style="font-size:0.6rem;"></i> ${escapeHtml(tag)}</span>`).join('')}</div>` : ''}
        </td>
        <td class="col-category">
            <span class="badge-cat" style="background: ${catColor.bg}; border-color: ${catColor.border}; color: ${catColor.text}; font-weight: 500;">
                ${escapeHtml(categoryLabel(catKey))}
            </span>
        </td>
        <td>
            <span class="badge-acc">
                ${accountIcon}
                <span>${escapeHtml(t.accountName)}</span>
            </span>
        </td>
        <td class="amount-cell ${badgeTypeClass}">${escapeHtml(formatCurrency(t.amount, t.currency))}</td>
        <td style="text-align: center;">
            <div class="actions-cell">
                <button class="action-btn btn-confirm-icon" title="${confirmTitle}" aria-label="${confirmTitle}" onclick="pendingPage.confirmTx('${escapeJsAttr(t.id)}', '${escapeJsAttr(t.description)}', '${escapeJsAttr(t.date)}', ${Number(t.amount)})">
                    <i class="fa-solid fa-check"></i>
                </button>
                <button class="action-btn btn-delete-icon" title="${deleteTitle}" aria-label="${deleteTitle}" onclick="pendingPage.deleteTx('${escapeJsAttr(t.id)}', '${escapeJsAttr(t.description)}')">
                    <i class="fa-solid fa-trash-can"></i>
                </button>
            </div>
        </td>
    `;
    return tr;
}

function renderTable() {
    tableBody.innerHTML = '';

    if (filteredTransactions.length === 0) {
        noDataMsg.style.display = 'block';
        document.getElementById('transactions-table').style.display = 'none';
        paginationText.textContent = text.t('pagination_empty');
        btnPrev.disabled = true;
        btnNext.disabled = true;
        return;
    }

    noDataMsg.style.display = 'none';
    document.getElementById('transactions-table').style.display = 'table';

    const totalItems = filteredTransactions.length;
    const totalPages = Math.ceil(totalItems / itemsPerPage);
    const startIndex = (currentPage - 1) * itemsPerPage;
    const endIndex = Math.min(startIndex + itemsPerPage, totalItems);

    const todayStr = localTodayString();
    filteredTransactions.slice(startIndex, endIndex).forEach(t => {
        tableBody.appendChild(renderTableRow(t, todayStr));
    });

    paginationText.textContent = text.fill('pagination_range', {
        from: window.PATTY.formatNumber(startIndex + 1),
        to: window.PATTY.formatNumber(endIndex),
        total: window.PATTY.formatNumber(totalItems),
    });
    btnPrev.disabled = currentPage === 1;
    btnNext.disabled = currentPage === totalPages;
}

function openModal(id) {
    document.getElementById(id).classList.add('open');
}

function closeModal(id) {
    document.getElementById(id).classList.remove('open');
}

async function confirmTx(id, description, date, amount) {
    document.getElementById('confirm-tx-id').value = id;
    document.getElementById('confirm-tx-listed-date').value = date;
    document.getElementById('confirm-tx-listed-amount').value = amount;
    document.getElementById('confirm-tx-desc').textContent = description;

    const dateInput = document.getElementById('confirm-tx-date');
    const todayStr = new Date().toISOString().split('T')[0];

    if (dateInput._flatpickr) {
        dateInput._flatpickr.setDate(date || todayStr, true);
        dateInput._flatpickr.set('maxDate', todayStr);
    } else {
        dateInput.value = date || todayStr;
        dateInput.max = todayStr;
    }

    document.getElementById('confirm-tx-amount').value = amount || '';

    openModal('modal-confirm-tx');
}

const CODE = window.PATTY.errorCode;
const REFUSALS = {
    [CODE.unknownTransaction]: () => text.t('error_unknown'),
    [CODE.conflict]: () => text.t('error_conflict')
};

const refusalMessage = (res, fallbackKey) =>
    window.PATTY.refusal(res, { words: REFUSALS, fallback: text.t(fallbackKey) });

// Only what the user changed is sent: the API refuses an amount or a date on a transfer even when unchanged.
function confirmBody(date, amount, listed) {
    return {
        ...(date && date !== listed.date ? { date } : {}),
        ...(Number.isFinite(amount) && amount !== listed.amount ? { amount } : {}),
    };
}

async function handleConfirmSubmit(e) {
    e.preventDefault();
    const isActiveFragment = window.PATTY.current();
    const id = document.getElementById('confirm-tx-id').value;
    const description = document.getElementById('confirm-tx-desc').textContent;
    const date = document.getElementById('confirm-tx-date').value;
    const amount = parseFloat(document.getElementById('confirm-tx-amount').value);
    const listed = {
        date: document.getElementById('confirm-tx-listed-date').value,
        amount: Number(document.getElementById('confirm-tx-listed-amount').value)
    };

    closeModal('modal-confirm-tx');
    tableLoading.classList.add('active');

    try {
        const res = await fetch(`/api/transactions/${encodeURIComponent(id)}/confirm`, {
            method: 'POST',
            headers: JSON_HEADERS,
            body: JSON.stringify(confirmBody(date, amount, listed))
        });

        if (!res.ok) {
            const message = await refusalMessage(res, 'error_confirm_fallback');
            window.PATTY.toast(text.fill('toast_confirm_error', { message }), 'error');
            return;
        }

        window.PATTY.toast(text.fill('toast_confirm_success', { description }), 'success');
        if (isActiveFragment()) await fetchDashboardData(false);
    } catch (err) {
        console.error("Confirmation error:", err);
        window.PATTY.toast(text.t('toast_network_error'), 'error');
    } finally {
        if (isActiveFragment()) tableLoading.classList.remove('active');
    }
}

async function deleteTx(id, description) {
    const isActiveFragment = window.PATTY.current();
    const tx = allTransactions.find(t => t.id === id);
    const isCard = tx && (tx.cardId || tx.billId || tx.cardName);
    const deleteUrl = isCard
        ? `/api/credit-cards/transactions/${encodeURIComponent(id)}`
        : `/api/accounts/transactions/${encodeURIComponent(id)}`;

    tableLoading.classList.add('active');
    try {
        const res = await window.PATTY.deleteAfterPreview(
            deleteUrl,
            { method: 'DELETE' },
            (wouldDelete) => confirm(text.fill('confirm_delete_transaction', { description: wouldDelete.description }))
        );
        if (res === null) return;

        if (!res.ok) {
            const message = await refusalMessage(res, 'error_delete_fallback');
            window.PATTY.toast(text.fill('toast_delete_error', { message }), 'error');
            return;
        }

        window.PATTY.toast(text.fill('toast_delete_success', { description }), 'success');
        if (isActiveFragment()) await fetchDashboardData(false);
    } catch (err) {
        console.error("Deletion error:", err);
        window.PATTY.toast(text.t('toast_network_error'), 'error');
    } finally {
        if (isActiveFragment()) tableLoading.classList.remove('active');
    }
}

// Keeps the charts' currency valid for the period: the user's pick while the period still
// has expenses in it, else the primary currency. The selector only shows when the period
// has expenses in more than one currency.
function syncChartCurrency(expenses) {
    const codes = Array.from(new Set(expenses.map(t => t.currency || window.PATTY.baseCurrency)))
        .sort((a, b) => (a === primary ? -1 : b === primary ? 1 : a.localeCompare(b)));
    const fallback = codes.includes(primary) ? primary : (codes[0] ?? primary);
    if (!codes.includes(chartCurrency)) chartCurrencyChosen = false;
    chartCurrency = chartCurrencyChosen ? chartCurrency : fallback;

    const group = document.getElementById('chart-currency-group');
    const select = document.getElementById('chart-currency-select');
    group.style.display = codes.length > 1 ? '' : 'none';
    select.innerHTML = codes.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    select.value = chartCurrency;
    translateChartTitles();
}

function translateChartTitles() {
    document.getElementById('chart-title-category').textContent = text.fill('chart_by_category', { currency: chartCurrency });
    document.getElementById('chart-title-top').textContent = text.fill('chart_top_expenses', { currency: chartCurrency });
}

function renderCharts() {
    const expensesOnly = allTransactions.filter(t => t.type === 'expense');

    syncChartCurrency(expensesOnly);
    const inChartCurrency = expensesOnly.filter(t => (t.currency || window.PATTY.baseCurrency) === chartCurrency);

    const catMap = {};
    inChartCurrency.forEach(t => {
        const cat = t.categoryName || UNCATEGORIZED_KEY;
        catMap[cat] = (catMap[cat] || 0) + (t.amount || 0);
    });

    const catKeys = Object.keys(catMap);
    const catValues = Object.values(catMap);

    if (catChartInstance) catChartInstance.destroy();

    const catCtx = document.getElementById('categoryChart').getContext('2d');
    if (catKeys.length === 0) {
        catChartInstance = null;
    } else {
        const catBgs = catKeys.map(key => getCategoryColor(key, 'expense').hex);

        catChartInstance = new Chart(catCtx, {
            type: 'doughnut',
            data: {
                labels: catKeys.map(categoryLabel),
                datasets: [{
                    data: catValues,
                    backgroundColor: catBgs,
                    borderWidth: 1,
                    borderColor: '#1e293b'
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: {
                        position: 'right',
                        labels: {
                            color: '#9ca3af',
                            font: { family: 'Plus Jakarta Sans', size: 11 }
                        }
                    },
                    tooltip: {
                        callbacks: {
                            label: function(context) {
                                return ` ${context.label}: ${formatCurrency(context.raw || 0, chartCurrency)}`;
                            }
                        }
                    }
                }
            }
        });
    }

    const top5 = inChartCurrency
        .slice()
        .sort((a, b) => b.amount - a.amount)
        .slice(0, 5);

    const topLabels = top5.map(t => t.description.length > 20 ? t.description.slice(0, 18) + '...' : t.description);
    const topValues = top5.map(t => t.amount);

    if (topExpChartInstance) topExpChartInstance.destroy();

    const topCtx = document.getElementById('topExpensesChart').getContext('2d');
    if (topLabels.length === 0) {
        topExpChartInstance = null;
    } else {
        topExpChartInstance = new Chart(topCtx, {
            type: 'bar',
            data: {
                labels: topLabels,
                datasets: [{
                    label: text.fill('chart_value_series', { currency: chartCurrency }),
                    data: topValues,
                    backgroundColor: 'rgba(244, 63, 94, 0.85)',
                    borderColor: 'var(--expense-color)',
                    borderWidth: 1,
                    borderRadius: 6
                }]
            },
            options: {
                indexAxis: 'y',
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            label: function(context) {
                                return ` ${formatCurrency(context.raw, chartCurrency)}`;
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        grid: { color: 'rgba(255, 255, 255, 0.05)' },
                        ticks: { color: '#9ca3af', font: { family: 'Plus Jakarta Sans' } }
                    },
                    y: {
                        grid: { display: false },
                        ticks: { color: '#9ca3af', font: { family: 'Plus Jakarta Sans' } }
                    }
                }
            }
        });
    }
}

// escapeHtml alone is not enough inside onclick="fn('...')": the browser decodes the attribute before the JS
// parser reads it, so an escaped quote becomes a real quote again. Escaping backslash and quote for the JS layer
// first, then HTML-escaping the result, survives that double decode.
function escapeJsAttr(str) {
    if (!str) return '';
    return escapeHtml(String(str).replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
}

function datePickerOptions() {
    const names = (count, dateOf, opts) =>
        Array.from({ length: count }, (_, i) => window.PATTY.formatDate(dateOf(i), opts));
    const weekdayOf = (i) => `2023-01-${pad2(1 + i)}`; // 2023-01-01 is a Sunday
    const monthOf = (i) => `2023-${pad2(1 + i)}-15`;
    return {
        locale: {
            firstDayOfWeek: 0,
            weekdays: {
                shorthand: names(7, weekdayOf, { weekday: 'short' }),
                longhand: names(7, weekdayOf, { weekday: 'long' }),
            },
            months: {
                shorthand: names(12, monthOf, { month: 'short' }),
                longhand: names(12, monthOf, { month: 'long' }),
            },
            scrollTitle: text.t('picker_scroll_title'),
            toggleTitle: text.t('picker_toggle_title'),
            monthAriaLabel: text.t('picker_month_label'),
            yearAriaLabel: text.t('picker_year_label'),
            hourAriaLabel: text.t('picker_hour_label'),
            minuteAriaLabel: text.t('picker_minute_label'),
            rangeSeparator: text.t('picker_range_separator'),
            weekAbbreviation: text.t('picker_week_abbreviation'),
        },
        dateFormat: "Y-m-d",
        altInput: true,
        altFormat: text.t('date_picker_format'),
        allowInput: true,
        disableMobile: true
    };
}

// Runs once per load of the page: listeners, sort icons, date picker.
function setup() {
    setupMultiselectToggles();
    setupActionLinks();
    updateSortHeaders(); // Show default sort icon
    translateChartTitles();
    paginationText.textContent = text.t('pagination_empty');

    document.getElementById('chart-currency-select').addEventListener('change', (e) => {
        chartCurrency = e.target.value;
        chartCurrencyChosen = chartCurrency !== primary;
        renderCharts();
    });
    monthSelect.addEventListener('change', () => fetchDashboardData(true));
    yearSelect.addEventListener('change', () => fetchDashboardData(true));
    searchInput.addEventListener('input', () => applyFiltersAndRender(false));
    filterType.addEventListener('change', () => applyFiltersAndRender(false));

    btnPrev.addEventListener('click', () => {
        if (currentPage > 1) {
            currentPage--;
            renderTable();
        }
    });

    btnNext.addEventListener('click', () => {
        const totalPages = Math.ceil(filteredTransactions.length / itemsPerPage);
        if (currentPage < totalPages) {
            currentPage++;
            renderTable();
        }
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            const activeModal = document.querySelector('.modal-overlay.open');
            if (activeModal) {
                closeModal(activeModal.id);
            }
        }
    });

    flatpickr("input[type='date']", datePickerOptions());
}

// The filters' options, then the pending list of the selected month.
async function reload() {
    const isActiveFragment = window.PATTY.current();
    await fetchDropdownData();
    if (isActiveFragment()) await fetchDashboardData(true);
}

function initCustomSelects() {
    document.querySelectorAll('select.select-custom').forEach(select => {
        if (select.nextElementSibling && select.nextElementSibling.classList.contains('select-container-custom')) {
            const container = select.nextElementSibling;
            const triggerSpan = container.querySelector('.select-trigger-custom span');
            const selectedOpt = select.options[select.selectedIndex];
            if (selectedOpt && triggerSpan) {
                triggerSpan.textContent = selectedOpt.textContent;
            }
            return;
        }
        select.style.display = 'none';
        const container = document.createElement('div');
        container.className = 'select-container-custom';

        if (select.id === 'year-select') {
            container.style.minWidth = '90px';
        } else if (select.id === 'filter-type') {
            container.style.minWidth = '115px';
        }

        const trigger = document.createElement('div');
        trigger.className = 'select-trigger-custom';
        const triggerSpan = document.createElement('span');
        trigger.appendChild(triggerSpan);
        container.appendChild(trigger);
        const optionsContainer = document.createElement('div');
        optionsContainer.className = 'select-options-custom';
        container.appendChild(optionsContainer);

        function syncSelected() {
            const selectedOpt = select.options[select.selectedIndex] || select.options[0];
            if (selectedOpt) {
                triggerSpan.textContent = selectedOpt.textContent;
                Array.from(optionsContainer.children).forEach(child => {
                    if (child.getAttribute('data-value') === select.value) {
                        child.classList.add('selected');
                    } else {
                        child.classList.remove('selected');
                    }
                });
            }
        }

        function populateOptions() {
            optionsContainer.innerHTML = '';
            Array.from(select.options).forEach(opt => {
                const optDiv = document.createElement('div');
                optDiv.className = 'select-option-custom';
                optDiv.textContent = opt.textContent;
                optDiv.setAttribute('data-value', opt.value);
                optDiv.addEventListener('click', (e) => {
                    e.stopPropagation();
                    select.value = opt.value;
                    select.dispatchEvent(new Event('change'));
                    syncSelected();
                    container.classList.remove('open');
                });
                optionsContainer.appendChild(optDiv);
            });
        }

        populateOptions();
        syncSelected();

        trigger.addEventListener('click', (e) => {
            e.stopPropagation();
            const isOpen = container.classList.contains('open');
            document.querySelectorAll('.select-container-custom').forEach(el => {
                el.classList.remove('open');
            });
            if (!isOpen) {
                populateOptions();
                syncSelected();
                container.classList.add('open');
                setTimeout(() => {
                    const selectedEl = optionsContainer.querySelector('.select-option-custom.selected');
                    if (selectedEl) {
                        const itemHeight = selectedEl.offsetHeight || 36;
                        optionsContainer.scrollTop = Math.max(0, selectedEl.offsetTop - itemHeight);
                    }
                }, 10);
            }
        });

        select.parentNode.insertBefore(container, select.nextSibling);
        select.addEventListener('change', syncSelected);

        const observer = new MutationObserver(() => {
            syncSelected();
        });
        observer.observe(select, { childList: true, subtree: true });

        setTimeout(syncSelected, 200);
        setTimeout(syncSelected, 1000);
    });

    // One click listener closes the open dropdowns for every dashboard that builds them.
    if (!window.customSelectGlobalBound) {
        window.customSelectGlobalBound = true;
        document.addEventListener('click', () => {
            document.querySelectorAll('.select-container-custom').forEach(el => {
                el.classList.remove('open');
            });
        });
    }
}

text.translate();
initCustomSelects();
setup();
reload();

window.onAppDataChanged = function(entities) {
    if (entities.some((tag) => ENTITY_TAGS.includes(tag))) reload();
};
});
