/* global flatpickr -- the shell's Flatpickr */
window.PATTY.definePage('accounts', function () {
const ACTIONS = {
    click: {
        'filter-accounts': (pill) => selectAccountTypeFilter(pill.dataset.filter),
        'open-add-tx': () => openAddTxModal(),
        'open-add-transfer': () => openAddTransferModal(),
        'sort': (header) => toggleSort(header.dataset.column),
        'edit-tx': (button) => openEditTxModal(button.dataset.id),
        'delete-tx': (button) => deleteTx(button.dataset.id),
        'set-type': (button) => setTransactionType(button.dataset.prefix, button.dataset.type),
        'close-modal': (button) => closeModal(button.dataset.modal),
    },
    input: { 'filter-table': () => renderTransactionsTable() },
    change: { 'filter-table': () => renderTransactionsTable() },
    submit: {
        'create-tx': (_form, event) => handleAddTxSubmit(event),
        'create-transfer': (_form, event) => handleAddTransferSubmit(event),
        'save-tx': (_form, event) => handleEditTxSubmit(event),
    },
};
window.onAppDataChanged = handleAppDataChanged;

const TRANSLATIONS = {
    en: {
        page_title: "Accounts & Cash Flow",
        page_subtitle: "Track current and projected balances, account statements and transfers",
        reference_label: "Reference:",
        year_label: "Year",
        january: "January", february: "February", march: "March", april: "April", may: "May", june: "June",
        july: "July", august: "August", september: "September", october: "October", november: "November", december: "December",
        accounts_title: "Bank Accounts",
        pill_all: "All accounts",
        type_checking: "Checking",
        type_savings: "Savings",
        type_investment: "Invest.",
        type_wallet: "Wallet",
        active_account_statement: "Account Statement",
        statement_of: "Statement of {name}",
        btn_new_tx: "New Transaction",
        btn_new_transfer: "New Transfer",
        filter_search_label: "Search",
        filter_search_placeholder: "Type to filter...",
        filter_type_label: "Type",
        filter_all: "All",
        filter_type_income: "Income",
        filter_type_expense: "Expenses",
        filter_type_transfer: "Transfers",
        filter_category_label: "Category",
        filter_all_categories: "All",
        col_date: "Date",
        col_description: "Description",
        col_category_destination: "Category / Destination",
        col_type: "Type",
        col_amount: "Amount",
        col_actions: "Actions",
        empty_transactions: "No transactions found for the selected filters.",
        empty_accounts: "No accounts found.",
        uncategorized: "Uncategorized",
        nw_label: "Consolidated Net Worth",
        nw_excluded_one: "{count} account without an exchange rate",
        nw_excluded_other: "{count} accounts without an exchange rate",
        projected_prefix: "Projected:",
        rate_stale_title: "Outdated exchange rate",
        rate_missing: "No exchange rate",
        type_expense: "Expense",
        type_income: "Income",
        type_transfer: "Transfer",
        action_edit: "Edit",
        action_delete: "Delete",
        bill_payment_not_editable: "A credit card bill payment cannot be edited",
        bill_payment_not_deletable: "A credit card bill payment cannot be deleted here",
        btn_close: "Close",
        btn_cancel: "Cancel",
        label_description: "Description",
        placeholder_description: "E.g. Salary",
        label_amount: "Amount",
        placeholder_amount: "0.00",
        label_date: "Date",
        label_type: "Type",
        label_account: "Account",
        label_category: "Category",
        label_note: "Notes about this transaction",
        placeholder_note: "Write notes about this transaction...",
        placeholder_select_or_type: "Select or type...",
        placeholder_select_account: "Select account...",
        placeholder_select_category: "Select category...",
        no_results: "No results found",
        btn_create_tx: "Create Transaction",
        label_from: "From account",
        label_to: "To account",
        placeholder_select_from: "Select source account...",
        placeholder_select_to: "Select destination account...",
        label_transfer_description: "Description / Note",
        placeholder_transfer_description: "E.g. Monthly savings deposit",
        btn_do_transfer: "Make Transfer",
        transfer_default_description: "Transfer from {from} to {to}",
        modal_edit_title: "Edit Transaction",
        edit_transfer_note: "Transfer entry. Changing its accounts and category is restricted.",
        btn_save_tx: "Save Transaction",
        confirm_delete: 'Permanently delete the transaction "{description}"?',
        toast_load_error: "Could not load the accounts.",
        toast_categories_error: "Could not load the categories.",
        toast_balances_error: "Could not load the account balances.",
        toast_transactions_error: "Could not load the account's transactions.",
        toast_pick_account: "Please select a valid account.",
        toast_pick_category: "Please select a valid category.",
        toast_pick_source: "Please select a source account.",
        toast_pick_destination: "Please select a destination account in the same currency.",
        toast_tx_created: 'Transaction "{description}" created!',
        toast_transfer_done: "Transfer completed!",
        toast_tx_already_recorded: 'Transaction "{description}" was already recorded; nothing changed.',
        toast_transfer_already_recorded: "This transfer was already recorded; nothing changed.",
        toast_tx_updated: "Transaction updated!",
        toast_tx_deleted: 'Transaction "{description}" removed!',
        toast_add_error: "Could not add the transaction: {message}",
        toast_transfer_error: "Could not transfer: {message}",
        toast_edit_error: "Could not save the changes: {message}",
        toast_delete_error: "Could not delete: {message}",
        error_add_fallback: "The server did not accept the transaction.",
        error_transfer_fallback: "The server did not accept the transfer.",
        error_edit_fallback: "The server did not accept the changes.",
        error_delete_fallback: "The server did not delete the transaction.",
        date_picker_format: "m/d/Y",
        picker_scroll_title: "Scroll to increment",
        picker_toggle_title: "Click to toggle",
        picker_month_label: "Month",
        picker_year_label: "Year",
        picker_hour_label: "Hour",
        picker_minute_label: "Minute",
        picker_range_separator: " to ",
        picker_week_abbreviation: "Wk"
    },
    pt: {
        page_title: "Contas & Fluxo de Caixa",
        page_subtitle: "Monitore saldos atuais e projetados, extratos de movimentações e realize transferências",
        reference_label: "Referência:",
        year_label: "Ano",
        january: "Janeiro", february: "Fevereiro", march: "Março", april: "Abril", may: "Maio", june: "Junho",
        july: "Julho", august: "Agosto", september: "Setembro", october: "Outubro", november: "Novembro", december: "Dezembro",
        accounts_title: "Contas Bancárias",
        pill_all: "Todas as contas",
        type_checking: "Corrente",
        type_savings: "Poupança",
        type_investment: "Invest.",
        type_wallet: "Carteira",
        active_account_statement: "Extrato da Conta",
        statement_of: "Extrato de {name}",
        btn_new_tx: "Novo Lançamento",
        btn_new_transfer: "Nova Transferência",
        filter_search_label: "Buscar",
        filter_search_placeholder: "Digite para filtrar...",
        filter_type_label: "Tipo",
        filter_all: "Todos",
        filter_type_income: "Receitas",
        filter_type_expense: "Despesas",
        filter_type_transfer: "Transferências",
        filter_category_label: "Categoria",
        filter_all_categories: "Todas",
        col_date: "Data",
        col_description: "Descrição",
        col_category_destination: "Categoria / Destino",
        col_type: "Tipo",
        col_amount: "Valor",
        col_actions: "Ações",
        empty_transactions: "Nenhuma transação encontrada para os filtros selecionados.",
        empty_accounts: "Nenhuma conta encontrada.",
        uncategorized: "Sem Categoria",
        nw_label: "Patrimônio Consolidado",
        nw_excluded_one: "{count} conta sem cotação",
        nw_excluded_other: "{count} contas sem cotação",
        projected_prefix: "Proj:",
        rate_stale_title: "Cotação desatualizada",
        rate_missing: "Sem cotação",
        type_expense: "Despesa",
        type_income: "Receita",
        type_transfer: "Transferência",
        action_edit: "Editar",
        action_delete: "Excluir",
        bill_payment_not_editable: "Pagamento de fatura não editável",
        bill_payment_not_deletable: "Pagamento de fatura não excluível por aqui",
        btn_close: "Fechar",
        btn_cancel: "Cancelar",
        label_description: "Descrição",
        placeholder_description: "Ex: Salário",
        label_amount: "Valor",
        placeholder_amount: "0,00",
        label_date: "Data",
        label_type: "Tipo",
        label_account: "Conta",
        label_category: "Categoria",
        label_note: "Observações da transação",
        placeholder_note: "Escreva observações sobre este lançamento...",
        placeholder_select_or_type: "Selecione ou digite...",
        placeholder_select_account: "Selecione a conta...",
        placeholder_select_category: "Selecione a categoria...",
        no_results: "Nenhum resultado encontrado",
        btn_create_tx: "Criar Lançamento",
        label_from: "Conta de origem",
        label_to: "Conta de destino",
        placeholder_select_from: "Selecione a conta de origem...",
        placeholder_select_to: "Selecione a conta de destino...",
        label_transfer_description: "Descrição / Nota",
        placeholder_transfer_description: "Ex: Aporte mensal na poupança",
        btn_do_transfer: "Efetuar Transferência",
        transfer_default_description: "Transferência de {from} para {to}",
        modal_edit_title: "Editar Lançamento",
        edit_transfer_note: "Lançamento de transferência. A alteração de contas e categoria é restrita.",
        btn_save_tx: "Salvar Lançamento",
        confirm_delete: 'Deseja realmente excluir permanentemente a movimentação "{description}"?',
        toast_load_error: "Não foi possível carregar as contas.",
        toast_categories_error: "Não foi possível carregar as categorias.",
        toast_balances_error: "Não foi possível carregar os saldos das contas.",
        toast_transactions_error: "Não foi possível carregar os lançamentos da conta.",
        toast_pick_account: "Por favor, selecione uma conta válida.",
        toast_pick_category: "Por favor, selecione uma categoria válida.",
        toast_pick_source: "Por favor, selecione uma conta de origem.",
        toast_pick_destination: "Por favor, selecione uma conta de destino na mesma moeda.",
        toast_tx_created: 'Lançamento "{description}" criado com sucesso!',
        toast_transfer_done: "Transferência efetuada com sucesso!",
        toast_tx_already_recorded: 'O lançamento "{description}" já estava registrado; nada foi alterado.',
        toast_transfer_already_recorded: "Esta transferência já estava registrada; nada foi alterado.",
        toast_tx_updated: "Lançamento atualizado com sucesso!",
        toast_tx_deleted: 'Lançamento "{description}" removido com sucesso!',
        toast_add_error: "Erro ao adicionar: {message}",
        toast_transfer_error: "Erro ao transferir: {message}",
        toast_edit_error: "Erro ao editar: {message}",
        toast_delete_error: "Erro ao excluir: {message}",
        error_add_fallback: "O servidor não aceitou o lançamento.",
        error_transfer_fallback: "O servidor não aceitou a transferência.",
        error_edit_fallback: "O servidor não aceitou as alterações.",
        error_delete_fallback: "O servidor não excluiu o lançamento.",
        date_picker_format: "d/m/Y",
        picker_scroll_title: "Role para alterar",
        picker_toggle_title: "Clique para alternar",
        picker_month_label: "Mês",
        picker_year_label: "Ano",
        picker_hour_label: "Hora",
        picker_minute_label: "Minuto",
        picker_range_separator: " até ",
        picker_week_abbreviation: "Sem"
    },
    es: {
        page_title: "Cuentas y Flujo de Caja",
        page_subtitle: "Controla saldos actuales y proyectados, extractos de movimientos y realiza transferencias",
        reference_label: "Referencia:",
        year_label: "Año",
        january: "Enero", february: "Febrero", march: "Marzo", april: "Abril", may: "Mayo", june: "Junio",
        july: "Julio", august: "Agosto", september: "Septiembre", october: "Octubre", november: "Noviembre", december: "Diciembre",
        accounts_title: "Cuentas Bancarias",
        pill_all: "Todas las cuentas",
        type_checking: "Corriente",
        type_savings: "Ahorros",
        type_investment: "Invers.",
        type_wallet: "Billetera",
        active_account_statement: "Extracto de la Cuenta",
        statement_of: "Extracto de {name}",
        btn_new_tx: "Nuevo Movimiento",
        btn_new_transfer: "Nueva Transferencia",
        filter_search_label: "Buscar",
        filter_search_placeholder: "Escribe para filtrar...",
        filter_type_label: "Tipo",
        filter_all: "Todos",
        filter_type_income: "Ingresos",
        filter_type_expense: "Gastos",
        filter_type_transfer: "Transferencias",
        filter_category_label: "Categoría",
        filter_all_categories: "Todas",
        col_date: "Fecha",
        col_description: "Descripción",
        col_category_destination: "Categoría / Destino",
        col_type: "Tipo",
        col_amount: "Importe",
        col_actions: "Acciones",
        empty_transactions: "No se encontraron transacciones para los filtros seleccionados.",
        empty_accounts: "No se encontraron cuentas.",
        uncategorized: "Sin categoría",
        nw_label: "Patrimonio Consolidado",
        nw_excluded_one: "{count} cuenta sin cotización",
        nw_excluded_other: "{count} cuentas sin cotización",
        projected_prefix: "Proy:",
        rate_stale_title: "Cotización desactualizada",
        rate_missing: "Sin cotización",
        type_expense: "Gasto",
        type_income: "Ingreso",
        type_transfer: "Transferencia",
        action_edit: "Editar",
        action_delete: "Eliminar",
        bill_payment_not_editable: "El pago de una factura no se puede editar",
        bill_payment_not_deletable: "El pago de una factura no se puede eliminar aquí",
        btn_close: "Cerrar",
        btn_cancel: "Cancelar",
        label_description: "Descripción",
        placeholder_description: "Ej: Salario",
        label_amount: "Importe",
        placeholder_amount: "0,00",
        label_date: "Fecha",
        label_type: "Tipo",
        label_account: "Cuenta",
        label_category: "Categoría",
        label_note: "Notas de la transacción",
        placeholder_note: "Escribe notas sobre este movimiento...",
        placeholder_select_or_type: "Selecciona o escribe...",
        placeholder_select_account: "Selecciona la cuenta...",
        placeholder_select_category: "Selecciona la categoría...",
        no_results: "No se encontraron resultados",
        btn_create_tx: "Crear Movimiento",
        label_from: "Cuenta de origen",
        label_to: "Cuenta de destino",
        placeholder_select_from: "Selecciona la cuenta de origen...",
        placeholder_select_to: "Selecciona la cuenta de destino...",
        label_transfer_description: "Descripción / Nota",
        placeholder_transfer_description: "Ej: Aporte mensual a ahorros",
        btn_do_transfer: "Realizar Transferencia",
        transfer_default_description: "Transferencia de {from} a {to}",
        modal_edit_title: "Editar Movimiento",
        edit_transfer_note: "Movimiento de transferencia. El cambio de cuentas y categoría está restringido.",
        btn_save_tx: "Guardar Movimiento",
        confirm_delete: '¿Desea eliminar definitivamente el movimiento "{description}"?',
        toast_load_error: "No se pudieron cargar las cuentas.",
        toast_categories_error: "No se pudieron cargar las categorías.",
        toast_balances_error: "No se pudieron cargar los saldos de las cuentas.",
        toast_transactions_error: "No se pudieron cargar los movimientos de la cuenta.",
        toast_pick_account: "Por favor, selecciona una cuenta válida.",
        toast_pick_category: "Por favor, selecciona una categoría válida.",
        toast_pick_source: "Por favor, selecciona una cuenta de origen.",
        toast_pick_destination: "Por favor, selecciona una cuenta de destino en la misma moneda.",
        toast_tx_created: '¡Movimiento "{description}" creado con éxito!',
        toast_transfer_done: "¡Transferencia realizada con éxito!",
        toast_tx_already_recorded: 'El movimiento "{description}" ya estaba registrado; no se cambió nada.',
        toast_transfer_already_recorded: "Esta transferencia ya estaba registrada; no se cambió nada.",
        toast_tx_updated: "¡Movimiento actualizado con éxito!",
        toast_tx_deleted: '¡Movimiento "{description}" eliminado con éxito!',
        toast_add_error: "Error al agregar: {message}",
        toast_transfer_error: "Error al transferir: {message}",
        toast_edit_error: "Error al editar: {message}",
        toast_delete_error: "Error al eliminar: {message}",
        error_add_fallback: "El servidor no aceptó el movimiento.",
        error_transfer_fallback: "El servidor no aceptó la transferencia.",
        error_edit_fallback: "El servidor no aceptó los cambios.",
        error_delete_fallback: "El servidor no eliminó el movimiento.",
        date_picker_format: "d/m/Y",
        picker_scroll_title: "Desplázate para cambiar",
        picker_toggle_title: "Haz clic para alternar",
        picker_month_label: "Mes",
        picker_year_label: "Año",
        picker_hour_label: "Hora",
        picker_minute_label: "Minuto",
        picker_range_separator: " a ",
        picker_week_abbreviation: "Sem"
    }
};

const text = window.PATTY.i18n(TRANSLATIONS);
const { escapeHtml } = window.PATTY;

const Api = {
    accounts: '/api/accounts',
    categories: '/api/categories',
    balances: (projectedAsOf) => `/api/accounts/balances?projectedAsOf=${projectedAsOf}`,
    transactions: (query) => `/api/transactions?${query}`,
    income: '/api/accounts/income',
    expenses: '/api/accounts/expenses',
    transfers: '/api/transfers',
    transaction: (id) => `/api/accounts/transactions/${encodeURIComponent(id)}`,
};
// asset_price and investment_event change the holdings behind the balances; currency_rate and userSettings change
// the net-worth badge (stored rates, the base currency).
const ENTITY_TAGS = [
    'account', 'transaction', 'category', 'tag', 'currency_rate', 'userSettings', 'asset_price', 'investment_event',
];

const FILTER_ALL = 'all';
const CREDIT_ACCOUNT_TYPE = 'credit';
const TX_TYPE = { income: 'income', expense: 'expense', transfer: 'transfer' };
const ACCOUNT_TYPE_VIEWS = {
    checking: { icon: 'fa-building-columns', cardClass: 'acc-checking' },
    savings: { icon: 'fa-piggy-bank', cardClass: 'acc-savings' },
    investment: { icon: 'fa-chart-line', cardClass: 'acc-investment' },
    wallet: { icon: 'fa-wallet', cardClass: 'acc-wallet' },
};
const DEFAULT_ACCOUNT_VIEW = { icon: ACCOUNT_TYPE_VIEWS.wallet.icon, cardClass: ACCOUNT_TYPE_VIEWS.checking.cardClass };
const ACCOUNT_TYPES = Object.keys(ACCOUNT_TYPE_VIEWS);
const TX_VIEWS = {
    income: { icon: 'fa-arrow-trend-up', badge: 'type-income', amount: 'income', sign: '+', titleKey: 'type_income' },
    expense: { icon: 'fa-arrow-trend-down', badge: 'type-expense', amount: 'expense', sign: '-', titleKey: 'type_expense' },
    transfer: { icon: 'fa-right-arrow-left', badge: 'type-transfer', amount: 'expense', sign: '-', titleKey: 'type_transfer' },
};
const SORT_COLUMNS = ['date', 'description', 'category', 'amount'];
const SORT_DIRECTION = { asc: 'asc', desc: 'desc' };
const DEFAULT_SORT = { column: SORT_COLUMNS[0], direction: SORT_DIRECTION.desc };
const WRAPPER = {
    addAccount: 'add-account-wrapper',
    addCategory: 'add-category-wrapper',
    editAccount: 'edit-account-wrapper',
    editCategory: 'edit-category-wrapper',
    transferFrom: 'tf-from-wrapper',
    transferTo: 'tf-to-wrapper',
};
const MODAL = { addTx: 'modal-add-tx', addTransfer: 'modal-add-transfer', editTx: 'modal-edit-tx' };
const METHOD = { post: 'POST', patch: 'PATCH', delete: 'DELETE' };
const MISSING_BALANCE = { balance: null, projectedBalance: null };
const TRANSFER_SORT_BLOCK = '\uffff';
const SELECT_MIN_WIDTHS = { 'year-select': '90px', 'filter-type': '130px' };
const SHORT_DAY_MONTH = { day: '2-digit', month: '2-digit' };
const BILL_PAYMENT_KEY_PREFIX = 'billpay-';
const BILL_PAYMENT_DESCRIPTION_PREFIX = 'Bill payment:';
const JSON_HEADERS = { 'Content-Type': 'application/json' };
const TOAST_SUCCESS = 'success';
const TOAST_ERROR = 'error';

let accounts = [];
let activeAccount = null;
let accountBalances = new Map(); // account name -> balance info (a Map: names are free text)
let consolidatedNetWorth = null;
let transactions = [];
let categories = [];
let selectedTypeFilter = ACCOUNT_TYPES[0];
let sortColumn = DEFAULT_SORT.column;
let sortDirection = DEFAULT_SORT.direction;
let openModalId = null;
let latestLoad = 0;
let latestBalances = 0;
let latestTransactions = 0;
const searchableSelects = new Map();

const monthSelect = document.getElementById('month-select');
const yearSelect = document.getElementById('year-select');
const accountsContainer = document.getElementById('accounts-container');
const tableBody = document.getElementById('table-body');
const noTxMsg = document.getElementById('no-tx-msg');
const accountsLoading = document.getElementById('accounts-loading');
const txLoading = document.getElementById('tx-loading');

const now = new Date();
const params = new URLSearchParams(window.location.search);
monthSelect.value = String(parseInt(params.get('month')) || (now.getMonth() + 1));
yearSelect.value = String(parseInt(params.get('year')) || now.getFullYear());

function pad2(number) {
    return String(number).padStart(2, '0');
}

function openModal(id) {
    document.getElementById(id).classList.add('open');
    openModalId = id;
}

function closeModal(id) {
    document.getElementById(id).classList.remove('open');
    if (openModalId === id) openModalId = null;
}

function setBusy(busy) {
    [txLoading, accountsLoading].forEach((overlay) => overlay.classList[busy ? 'add' : 'remove']('active'));
}

function accountViewOf(type) {
    return Object.hasOwn(ACCOUNT_TYPE_VIEWS, type) ? ACCOUNT_TYPE_VIEWS[type] : DEFAULT_ACCOUNT_VIEW;
}

function httpError(status) {
    return new Error(`HTTP ${status}`);
}

function renderStatementTitle() {
    const title = document.getElementById('active-account-title');
    if (!activeAccount) {
        title.textContent = text.t('active_account_statement');
        return;
    }
    title.innerHTML = `
        <i class="fa-solid ${accountViewOf(activeAccount.type).icon}"></i>
        ${escapeHtml(text.fill('statement_of', { name: activeAccount.name }))}
    `;
}

function selectAccount(accName) {
    const accObj = accounts.find((a) => a.name === accName);
    if (!accObj) return;

    activeAccount = accObj;
    document.querySelectorAll('.account-card').forEach((card) => {
        card.classList.remove('active');
        if (card.dataset.name === accName) card.classList.add('active');
    });
    renderStatementTitle();
    loadTransactions();
}

function selectAccountTypeFilter(type) {
    selectedTypeFilter = type;
    document.querySelectorAll('#type-pills .pill-btn').forEach((btn) => {
        btn.classList.remove('active');
        if (btn.dataset.filter === type) btn.classList.add('active');
    });
    renderAccountsGrid();
}

function renderSelectOptions(dropdown, list, choose) {
    dropdown.innerHTML = '';
    if (list.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'searchable-select-option no-results';
        empty.textContent = text.t('no_results');
        dropdown.appendChild(empty);
        return;
    }
    list.forEach((option) => {
        const item = document.createElement('div');
        item.className = 'searchable-select-option';
        item.textContent = option;
        item.onclick = () => choose(option);
        dropdown.appendChild(item);
    });
}

// Leaving the field keeps a typed value only when it names an option; otherwise it reverts to the last choice.
function settledSelectValue(typed, options, chosen) {
    const match = options.find((option) => option.toLowerCase() === typed.toLowerCase());
    if (match) return match;
    return typed === '' || !chosen ? '' : chosen;
}

function createSearchableSelect(wrapperId, onSelect) {
    const base = wrapperId.replace(/-wrapper$/, '');
    const wrapper = document.getElementById(wrapperId);
    const searchInput = document.getElementById(`${base}-search`);
    const hiddenInput = document.getElementById(base);
    const dropdown = wrapper.querySelector('.searchable-select-dropdown');
    let options = [];

    const setValue = (value) => {
        searchInput.value = value || '';
        hiddenInput.value = value || '';
    };
    const close = () => {
        dropdown.style.display = 'none';
        wrapper.classList.remove('open');
    };
    const open = () => {
        dropdown.style.display = 'block';
        wrapper.classList.add('open');
    };
    const choose = (option) => {
        setValue(option);
        close();
        if (onSelect) onSelect(option);
    };
    const show = (list) => renderSelectOptions(dropdown, list, choose);
    const settle = () => {
        close();
        setValue(settledSelectValue(searchInput.value, options, hiddenInput.value));
    };

    searchInput.addEventListener('focus', () => {
        searchableSelects.forEach((other, id) => {
            if (id !== wrapperId) other.close();
        });
        open();
        show(options);
    });
    searchInput.addEventListener('input', (event) => {
        const term = event.target.value.toLowerCase();
        show(options.filter((option) => option.toLowerCase().includes(term)));
        open();
    });
    show(options);
    return {
        wrapper,
        close,
        settle,
        setValue,
        setOptions(list) {
            options = [...list];
            show(options);
        },
    };
}

function initSearchableSelect(wrapperId, onSelect) {
    searchableSelects.set(wrapperId, createSearchableSelect(wrapperId, onSelect));
}

function setDateInputValue(id, value) {
    const el = document.getElementById(id);
    if (el._flatpickr) el._flatpickr.setDate(value || '', true);
    else el.value = value || '';
}

function sortByType(list) {
    const priority = (a) => {
        const index = ACCOUNT_TYPES.indexOf(a.type);
        return index === -1 ? ACCOUNT_TYPES.length : index;
    };
    return [...list].sort(
        (a, b) => priority(a) - priority(b) || a.name.localeCompare(b.name, window.PATTY.locale),
    );
}

function fillFilterCategories() {
    const select = document.getElementById('filter-category');
    select.innerHTML = '';
    [{ name: FILTER_ALL, label: text.t('filter_all_categories') }]
        .concat(categories.map((c) => ({ name: c.name, label: c.name })))
        .forEach(({ name, label }) => {
            const option = document.createElement('option');
            option.value = name;
            option.textContent = label;
            select.appendChild(option);
        });
}

function fillSearchableSelects() {
    const accountNames = accounts.map((a) => a.name);
    const categoryNames = categories.map((c) => c.name);
    searchableSelects.get(WRAPPER.addAccount).setOptions(accountNames);
    searchableSelects.get(WRAPPER.addCategory).setOptions(categoryNames);
    searchableSelects.get(WRAPPER.editAccount).setOptions(accountNames);
    searchableSelects.get(WRAPPER.editCategory).setOptions(categoryNames);
    searchableSelects.get(WRAPPER.transferFrom).setOptions(accountNames);
    handleTransferSourceChange();
}

async function fetchCategories() {
    try {
        const res = await fetch(Api.categories);
        if (!res.ok) throw httpError(res.status);
        return await res.json();
    } catch (err) {
        console.error('Error loading categories', err);
        return null;
    }
}

async function fetchInitialData() {
    const isActiveFragment = window.PATTY.current();
    const load = ++latestLoad;
    const isLatest = () => isActiveFragment() && load === latestLoad;
    accountsLoading.classList.add('active');
    try {
        const [accsRes, rawCategories] = await Promise.all([fetch(Api.accounts), fetchCategories()]);
        if (!accsRes.ok) throw httpError(accsRes.status);
        const rawAccounts = await accsRes.json();
        if (!isLatest()) return;
        if (!rawCategories) window.PATTY.toast(text.t('toast_categories_error'), TOAST_ERROR);

        accounts = sortByType(rawAccounts.filter((a) => a.type !== CREDIT_ACCOUNT_TYPE));
        categories = [...(rawCategories || [])].sort((a, b) => a.name.localeCompare(b.name, window.PATTY.locale));
        fillFilterCategories();
        fillSearchableSelects();
        activeAccount = accounts.find((a) => activeAccount && a.name === activeAccount.name) || accounts[0] || null;
        await loadBalances();
    } catch (err) {
        console.error('Error loading initial data', err);
        if (isLatest()) window.PATTY.toast(text.t('toast_load_error'), TOAST_ERROR);
    } finally {
        if (isLatest()) accountsLoading.classList.remove('active');
    }
}

function projectedAsOf() {
    const month = Number(monthSelect.value);
    const year = Number(yearSelect.value);
    return `${year}-${pad2(month)}-${pad2(new Date(year, month, 0).getDate())}`;
}

function showNoAccounts() {
    accountBalances = new Map();
    consolidatedNetWorth = null;
    latestTransactions++;
    txLoading.classList.remove('active');
    activeAccount = null;
    renderStatementTitle();
    transactions = [];
    renderAccountsGrid();
    renderNetWorth();
    renderTransactionsTable();
}

async function loadBalances() {
    const isActiveFragment = window.PATTY.current();
    const load = ++latestBalances;
    const isLatest = () => isActiveFragment() && load === latestBalances;
    if (accounts.length === 0) return showNoAccounts();

    accountsLoading.classList.add('active');
    try {
        const res = await fetch(Api.balances(projectedAsOf()));
        if (!res.ok) throw httpError(res.status);
        const data = await res.json();
        if (!isLatest()) return;

        accountBalances = new Map(((data && data.balances) || []).map((balance) => [balance.name, balance]));
        consolidatedNetWorth = (data && data.consolidatedNetWorth) || null;
        renderAccountsGrid();
        renderNetWorth();
        if (activeAccount) selectAccount(activeAccount.name);
    } catch (err) {
        console.error('Error loading balances', err);
        if (isLatest()) window.PATTY.toast(text.t('toast_balances_error'), TOAST_ERROR);
    } finally {
        if (isLatest()) accountsLoading.classList.remove('active');
    }
}

function renderNetWorth() {
    const el = document.getElementById('net-worth-summary');
    if (!consolidatedNetWorth) {
        el.style.display = 'none';
        return;
    }
    const excludedCount = (consolidatedNetWorth.excluded || []).length;
    const excludedKey = excludedCount === 1 ? 'nw_excluded_one' : 'nw_excluded_other';
    const excludedText = text.fill(excludedKey, { count: window.PATTY.formatNumber(excludedCount) });
    const total = window.PATTY.formatMoney(consolidatedNetWorth.total, consolidatedNetWorth.baseCurrency);
    el.innerHTML = `
        <div class="nw-label">${escapeHtml(text.t('nw_label'))}</div>
        <div class="nw-total">${escapeHtml(total)}</div>
        ${excludedCount > 0
            ? `<div class="nw-excluded"><i class="fa-solid fa-triangle-exclamation"></i> ${escapeHtml(excludedText)}</div>`
            : ''}
    `;
    el.style.display = 'block';
}

function balanceOf(account) {
    return accountBalances.get(account.name) || MISSING_BALANCE;
}

// Hidden when the account is already in the base currency: its own currency stays the primary figure.
function convertedHtml(account) {
    const balInfo = balanceOf(account);
    if (!consolidatedNetWorth || account.currency === consolidatedNetWorth.baseCurrency) return '';
    if (!balInfo.converted || balInfo.converted.value == null) return `<div class="acc-converted-bal na">${escapeHtml(text.t('rate_missing'))}</div>`;
    const converted = window.PATTY.formatMoney(balInfo.converted.value, consolidatedNetWorth.baseCurrency);
    const staleIcon = balInfo.converted.stale
        ? ` <i class="fa-solid fa-triangle-exclamation" title="${escapeHtml(text.t('rate_stale_title'))}"></i>`
        : '';
    return `<div class="acc-converted-bal ${balInfo.converted.stale ? 'stale' : ''}">≈ ${escapeHtml(converted)}${staleIcon}</div>`;
}

function accountCardHtml(account) {
    const balInfo = balanceOf(account);
    const current = window.PATTY.formatMoney(balInfo.balance, account.currency);
    const projected = window.PATTY.formatMoney(balInfo.projectedBalance, account.currency);
    return `
        <div class="acc-info-left">
            <div class="acc-name-title">${escapeHtml(account.name)}</div>
            <div class="acc-sub-type">
                <i class="fa-solid ${accountViewOf(account.type).icon}"></i>
                ${escapeHtml(account.typeLabel)}
            </div>
        </div>
        <div class="acc-info-right">
            <div class="acc-current-bal">${escapeHtml(current)}</div>
            <div class="acc-projected-bal ${balInfo.projectedBalance < 0 ? 'negative' : ''}">
                ${escapeHtml(text.t('projected_prefix'))} <span>${escapeHtml(projected)}</span>
            </div>
            ${convertedHtml(account)}
        </div>
    `;
}

function renderAccountsGrid() {
    accountsContainer.innerHTML = '';
    const visible = selectedTypeFilter === FILTER_ALL ? accounts : accounts.filter((a) => a.type === selectedTypeFilter);
    if (visible.length === 0) {
        accountsContainer.innerHTML = `<div style="text-align:center; color:var(--text-dark); font-size:0.85rem; padding: 2rem 0;">${escapeHtml(text.t('empty_accounts'))}</div>`;
        return;
    }
    if (activeAccount && !visible.some((a) => a.name === activeAccount.name)) selectAccount(visible[0].name);

    visible.forEach((account) => {
        const card = document.createElement('div');
        const isActive = activeAccount && activeAccount.name === account.name;
        card.className = `account-card ${accountViewOf(account.type).cardClass} ${isActive ? 'active' : ''}`;
        card.dataset.name = account.name;
        card.onclick = () => selectAccount(account.name);
        card.innerHTML = accountCardHtml(account);
        accountsContainer.appendChild(card);
    });
}

async function fetchMonthTransactions(accountName) {
    let items = [];
    let cursor = null;
    const month = String(Number(monthSelect.value));
    const year = String(Number(yearSelect.value));
    do {
        const query = new URLSearchParams({ month, year, account: accountName, sort: DEFAULT_SORT.column, dir: DEFAULT_SORT.direction });
        if (cursor) query.set('cursor', cursor);
        const res = await fetch(Api.transactions(query.toString()));
        if (!res.ok) throw httpError(res.status);
        const page = await res.json();
        const isEnvelope = page && !Array.isArray(page) && Array.isArray(page.items);
        items = items.concat(Array.isArray(page) ? page : isEnvelope ? page.items : []);
        cursor = isEnvelope ? page.nextCursor : null;
    } while (cursor);
    return items;
}

async function loadTransactions() {
    if (!activeAccount) return;
    const isActiveFragment = window.PATTY.current();
    const load = ++latestTransactions;
    const isLatest = () => isActiveFragment() && load === latestTransactions;
    txLoading.classList.add('active');
    try {
        const fetched = await fetchMonthTransactions(activeAccount.name);
        if (!isLatest()) return;
        transactions = fetched;
        renderTransactionsTable();
    } catch (err) {
        console.error('Error loading transactions', err);
        if (isLatest()) window.PATTY.toast(text.t('toast_transactions_error'), TOAST_ERROR);
    } finally {
        if (isLatest()) txLoading.classList.remove('active');
    }
}

function toggleSort(col) {
    if (sortColumn === col) {
        sortDirection = sortDirection === SORT_DIRECTION.asc ? SORT_DIRECTION.desc : SORT_DIRECTION.asc;
    } else {
        sortColumn = col;
        sortDirection = SORT_DIRECTION.asc;
    }
    updateSortHeaders();
    renderTransactionsTable();
}

function updateSortHeaders() {
    SORT_COLUMNS.forEach((col) => {
        const icon = document.getElementById(`sort-icon-${col}`);
        if (sortColumn === col) {
            icon.className = `fa-solid fa-sort-${sortDirection === SORT_DIRECTION.asc ? 'up' : 'down'}`;
            icon.style.opacity = '1';
            icon.style.color = 'var(--accent-primary)';
        } else {
            icon.className = 'fa-solid fa-sort';
            icon.style.opacity = '0.3';
            icon.style.color = 'inherit';
        }
    });
}

function categoryLabelOf(tx) {
    return tx.categoryName || text.t('uncategorized');
}

function isOutgoing(tx) {
    return tx.accountName === activeAccount.name;
}

function counterpartOf(tx) {
    return isOutgoing(tx) ? tx.toAccountName : tx.accountName;
}

function matchesFilters(tx, filters) {
    if (filters.text && !tx.description.toLowerCase().includes(filters.text)) return false;
    if (filters.type !== FILTER_ALL && tx.type !== filters.type) return false;
    if (filters.category === FILTER_ALL) return true;
    return tx.type !== TX_TYPE.transfer && tx.categoryName === filters.category;
}

function categorySortKey(tx) {
    if (tx.type !== TX_TYPE.transfer) return categoryLabelOf(tx).toLowerCase();
    const direction = isOutgoing(tx) ? '1' : '0';
    return `${TRANSFER_SORT_BLOCK}${direction}${counterpartOf(tx).toLowerCase()}`;
}

const SORT_KEYS = {
    date: (tx) => tx.date,
    description: (tx) => tx.description.toLowerCase(),
    category: categorySortKey,
    amount: (tx) => tx.amount,
};

function sortKeyOf(tx) {
    return SORT_KEYS[sortColumn](tx);
}

function compareTransactions(a, b) {
    const keyA = sortKeyOf(a);
    const keyB = sortKeyOf(b);
    const direction = sortDirection === SORT_DIRECTION.asc ? 1 : -1;
    if (keyA !== keyB) return keyA < keyB ? -direction : direction;
    return sortColumn === DEFAULT_SORT.column ? 0 : a.date.localeCompare(b.date);
}

function isBillPayment(tx) {
    return tx.type === TX_TYPE.transfer && Boolean(
        tx.billId
        || (tx.idempotencyKey && tx.idempotencyKey.startsWith(BILL_PAYMENT_KEY_PREFIX))
        || (tx.description && tx.description.startsWith(BILL_PAYMENT_DESCRIPTION_PREFIX)),
    );
}

function tagBadgesHtml(tags) {
    if (!tags || tags.length === 0) return '';
    const badges = tags.map((tag) => `<span class="badge-cat" style="font-size:0.7rem; padding:1px 4px; border-radius:4px; color:#c084fc; border-color:rgba(192, 132, 252, 0.2); background:rgba(192, 132, 252, 0.05);"><i class="fa-solid fa-tag" style="font-size:0.6rem;"></i> ${escapeHtml(tag)}</span>`);
    return `<div style="margin-top: 4px; display:flex; gap: 4px; flex-wrap:wrap;">${badges.join('')}</div>`;
}

function categoryCellHtml(tx) {
    if (tx.type !== TX_TYPE.transfer) return `<span class="badge-cat">${escapeHtml(categoryLabelOf(tx))}</span>`;
    const arrow = isOutgoing(tx) ? 'fa-arrow-right-long' : 'fa-arrow-left-long';
    return `<span style="font-weight: 500; color:var(--text-muted);"><i class="fa-solid ${arrow}" style="margin-right:4px;"></i> ${escapeHtml(counterpartOf(tx))}</span>`;
}

// A transfer is a debit on the account it leaves and a credit on the one it enters.
function viewOf(tx) {
    const view = Object.hasOwn(TX_VIEWS, tx.type) ? TX_VIEWS[tx.type] : TX_VIEWS.expense;
    if (tx.type !== TX_TYPE.transfer || isOutgoing(tx)) return view;
    return Object.assign({}, view, { amount: 'income', sign: '+' });
}

const ACTION_BUTTONS = {
    edit: { css: 'btn-edit-icon', trigger: 'data-action="edit-tx"', icon: 'fa-pen-to-square', label: 'action_edit', lockedLabel: 'bill_payment_not_editable' },
    delete: { css: 'btn-delete-icon', trigger: 'data-action="delete-tx"', icon: 'fa-trash-can', label: 'action_delete', lockedLabel: 'bill_payment_not_deletable' },
};

function actionButtonHtml(action, tx) {
    const locked = isBillPayment(tx);
    const label = escapeHtml(text.t(locked ? action.lockedLabel : action.label));
    return `<button class="action-btn ${action.css}" title="${label}" aria-label="${label}" data-id="${escapeHtml(tx.id)}" ${action.trigger} ${locked ? 'disabled' : ''}>
        <i class="fa-solid ${action.icon}"></i>
    </button>`;
}

function transactionRowHtml(tx) {
    const view = viewOf(tx);
    const title = escapeHtml(text.t(view.titleKey));
    const amount = window.PATTY.formatMoney(tx.amount, tx.currency);
    return `
        <td class="col-date">${escapeHtml(window.PATTY.formatDate(tx.date, SHORT_DAY_MONTH))}</td>
        <td class="col-desc">
            <div>${escapeHtml(tx.description)}</div>
            ${tagBadgesHtml(tx.tags)}
        </td>
        <td>${categoryCellHtml(tx)}</td>
        <td style="text-align: center;">
            <span class="badge-type-icon ${view.badge}" title="${title}" aria-label="${title}">
                <i class="fa-solid ${view.icon}"></i>
            </span>
        </td>
        <td class="amount-cell ${view.amount}">${tx.amount == null ? '' : `${view.sign} `}${escapeHtml(amount)}</td>
        <td style="text-align: center;">
            <div class="actions-cell">
                ${actionButtonHtml(ACTION_BUTTONS.edit, tx)}
                ${actionButtonHtml(ACTION_BUTTONS.delete, tx)}
            </div>
        </td>
    `;
}

function renderTransactionsTable() {
    tableBody.innerHTML = '';
    const filters = {
        text: document.getElementById('filter-text').value.toLowerCase(),
        type: document.getElementById('filter-type').value,
        category: document.getElementById('filter-category').value,
    };
    const shown = transactions.filter((tx) => matchesFilters(tx, filters));
    noTxMsg.style.display = shown.length === 0 ? 'block' : 'none';
    document.getElementById('txs-table').style.display = shown.length === 0 ? 'none' : 'table';

    shown.sort(compareTransactions).forEach((tx) => {
        const row = document.createElement('tr');
        row.innerHTML = transactionRowHtml(tx);
        tableBody.appendChild(row);
    });
}

function setTransactionType(prefix, type) {
    document.getElementById(`${prefix}-type`).value = type;
    document.getElementById(`${prefix}-type-control`).querySelectorAll('.segmented-btn').forEach((btn) => {
        btn.classList.remove('active');
        if (btn.classList.contains(type)) btn.classList.add('active');
    });
}

function firstDayOfReferenceMonth() {
    return `${Number(yearSelect.value)}-${pad2(Number(monthSelect.value))}-01`;
}

function openAddTxModal() {
    document.getElementById('form-add-tx').reset();
    setTransactionType('add', TX_TYPE.expense);
    setDateInputValue('add-date', firstDayOfReferenceMonth());
    searchableSelects.get(WRAPPER.addAccount).setValue(activeAccount ? activeAccount.name : '');
    searchableSelects.get(WRAPPER.addCategory).setValue('');
    document.getElementById('add-note').value = '';
    openModal(MODAL.addTx);
}

const refusalMessage = (res, fallbackKey) => window.PATTY.refusal(res, { fallback: text.t(fallbackKey) });

// Sends a write, reports it in the page's own words and, while the page is still on screen, refreshes the balances.
const sendWrite = ({ url, method, body, approve }) => {
    if (approve) return window.PATTY.deleteAfterPreview(url, { method, body }, approve);
    return fetch(url, body === undefined ? { method } : { method, headers: JSON_HEADERS, body: JSON.stringify(body) });
};

async function runWrite({ url, method, body, approve, success, replayed, failureKey, fallbackKey }) {
    const isActiveFragment = window.PATTY.current();
    setBusy(true);
    try {
        const res = await sendWrite({ url, method, body, approve });
        if (res === null) return;
        if (!res.ok) {
            const message = await refusalMessage(res, fallbackKey);
            window.PATTY.toast(text.fill(failureKey, { message }), TOAST_ERROR);
            return;
        }
        const answer = method === METHOD.post ? await res.json().catch(() => ({})) : {};
        window.PATTY.toast(answer && answer.created === false ? replayed : success, TOAST_SUCCESS);
        if (isActiveFragment()) await loadBalances();
    } catch (err) {
        console.error('Write failed', err);
        window.PATTY.toast(text.fill(failureKey, { message: text.t(fallbackKey) }), TOAST_ERROR);
    } finally {
        if (isActiveFragment()) setBusy(false);
    }
}

async function handleAddTxSubmit(e) {
    e.preventDefault();
    const desc = document.getElementById('add-desc').value;
    const amt = parseFloat(document.getElementById('add-amount').value);
    const dt = document.getElementById('add-date').value;
    const type = document.getElementById('add-type').value;
    const accName = document.getElementById('add-account').value;
    const cat = document.getElementById('add-category').value;
    const note = document.getElementById('add-note').value;
    if (!accName) return window.PATTY.toast(text.t('toast_pick_account'), TOAST_ERROR);
    if (!cat) return window.PATTY.toast(text.t('toast_pick_category'), TOAST_ERROR);

    closeModal(MODAL.addTx);
    await runWrite({
        url: type === TX_TYPE.income ? Api.income : Api.expenses,
        method: METHOD.post,
        body: {
            description: desc,
            amount: amt,
            date: dt,
            account: accName,
            category: cat,
            ...(note ? { note } : {}),
        },
        success: text.fill('toast_tx_created', { description: desc }),
        replayed: text.fill('toast_tx_already_recorded', { description: desc }),
        failureKey: 'toast_add_error',
        fallbackKey: 'error_add_fallback',
    });
}

function openAddTransferModal() {
    document.getElementById('form-add-transfer').reset();
    setDateInputValue('tf-date', firstDayOfReferenceMonth());
    searchableSelects.get(WRAPPER.transferFrom).setValue(activeAccount ? activeAccount.name : '');
    searchableSelects.get(WRAPPER.transferTo).setValue('');
    document.getElementById('tf-desc').value = '';
    handleTransferSourceChange();
    openModal(MODAL.addTransfer);
}

function handleTransferSourceChange() {
    const sourceName = document.getElementById('tf-from').value;
    const source = accounts.find((a) => a.name === sourceName);
    if (!source) return;
    const destinations = accounts
        .filter((a) => a.name !== sourceName && a.currency === source.currency)
        .map((a) => a.name);
    searchableSelects.get(WRAPPER.transferTo).setOptions(destinations);
    if (!destinations.includes(document.getElementById('tf-to').value)) searchableSelects.get(WRAPPER.transferTo).setValue('');
}

async function handleAddTransferSubmit(e) {
    e.preventDefault();
    const fromAcc = document.getElementById('tf-from').value;
    const toAcc = document.getElementById('tf-to').value;
    const desc = document.getElementById('tf-desc').value;
    if (!fromAcc) return window.PATTY.toast(text.t('toast_pick_source'), TOAST_ERROR);
    if (!toAcc) return window.PATTY.toast(text.t('toast_pick_destination'), TOAST_ERROR);

    closeModal(MODAL.addTransfer);
    await runWrite({
        url: Api.transfers,
        method: METHOD.post,
        body: {
            from: fromAcc,
            to: toAcc,
            amount: parseFloat(document.getElementById('tf-amount').value),
            date: document.getElementById('tf-date').value,
            description: desc || text.fill('transfer_default_description', { from: fromAcc, to: toAcc }),
        },
        success: text.t('toast_transfer_done'),
        replayed: text.t('toast_transfer_already_recorded'),
        failureKey: 'toast_transfer_error',
        fallbackKey: 'error_transfer_fallback',
    });
}

function showEditFields(isTransfer) {
    const display = isTransfer ? 'none' : 'flex';
    document.getElementById('edit-type-container').style.display = display;
    document.getElementById('edit-account-container').style.display = display;
    document.getElementById('edit-category-container').style.display = display;
    document.getElementById('edit-transfer-note').style.display = isTransfer ? 'block' : 'none';
}

function openEditTxModal(id) {
    document.getElementById('form-edit-tx').reset();
    const tx = transactions.find((candidate) => candidate.id === id);
    if (!tx) return;

    document.getElementById('edit-id').value = tx.id;
    document.getElementById('edit-desc').value = tx.description;
    document.getElementById('edit-amount').value = tx.amount;
    setDateInputValue('edit-date', tx.date);
    document.getElementById('edit-note').value = tx.note || '';

    const isTransfer = tx.type === TX_TYPE.transfer;
    showEditFields(isTransfer);
    if (!isTransfer) {
        setTransactionType('edit', tx.type);
        searchableSelects.get(WRAPPER.editAccount).setValue(tx.accountName || activeAccount.name);
        searchableSelects.get(WRAPPER.editCategory).setValue(tx.categoryName || '');
    }
    openModal(MODAL.editTx);
}

async function handleEditTxSubmit(e) {
    e.preventDefault();
    const txId = document.getElementById('edit-id').value;
    const target = transactions.find((tx) => tx.id === txId);
    const base = {
        description: document.getElementById('edit-desc').value,
        amount: parseFloat(document.getElementById('edit-amount').value),
        date: document.getElementById('edit-date').value,
        note: document.getElementById('edit-note').value,
    };
    const isTransfer = Boolean(target) && target.type === TX_TYPE.transfer;
    const account = document.getElementById('edit-account').value;
    const category = document.getElementById('edit-category').value;
    if (!isTransfer && !account) return window.PATTY.toast(text.t('toast_pick_account'), TOAST_ERROR);
    if (!isTransfer && !category) return window.PATTY.toast(text.t('toast_pick_category'), TOAST_ERROR);
    const body = isTransfer ? base : { ...base, type: document.getElementById('edit-type').value, category, account };

    closeModal(MODAL.editTx);
    await runWrite({
        url: Api.transaction(txId),
        method: METHOD.patch,
        body,
        success: text.t('toast_tx_updated'),
        failureKey: 'toast_edit_error',
        fallbackKey: 'error_edit_fallback',
    });
}

async function deleteTx(id) {
    const tx = transactions.find((candidate) => candidate.id === id);
    const description = tx ? tx.description : '';
    await runWrite({
        url: Api.transaction(id),
        method: METHOD.delete,
        approve: (wouldDelete) => confirm(text.fill('confirm_delete', { description: wouldDelete.description })),
        success: text.fill('toast_tx_deleted', { description }),
        failureKey: 'toast_delete_error',
        fallbackKey: 'error_delete_fallback',
    });
}

// Flatpickr names its months, weekdays and tooltips itself; the page hands it the PATTY language instead.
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
        dateFormat: 'Y-m-d',
        altInput: true,
        altFormat: text.t('date_picker_format'),
        allowInput: true,
        disableMobile: true,
    };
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
            select.dispatchEvent(new Event('change', { bubbles: true }));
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

function handleDocumentClick(event) {
    closeCustomSelects();
    searchableSelects.forEach((select) => {
        if (!select.wrapper.contains(event.target)) select.settle();
    });
}

function handleDocumentKeydown(event) {
    if (event.key === 'Escape' && openModalId) closeModal(openModalId);
}

function handleAppDataChanged(entities) {
    if (entities.some((tag) => ENTITY_TAGS.includes(tag))) fetchInitialData();
}

text.translate();
initCustomSelects();
[WRAPPER.addAccount, WRAPPER.addCategory, WRAPPER.editAccount, WRAPPER.editCategory, WRAPPER.transferTo]
    .forEach((id) => initSearchableSelect(id));
initSearchableSelect(WRAPPER.transferFrom, handleTransferSourceChange);
flatpickr(['add-date', 'tf-date', 'edit-date'].map((id) => document.getElementById(id)), datePickerOptions());
monthSelect.addEventListener('change', loadBalances);
yearSelect.addEventListener('change', loadBalances);
['accounts-workspace', MODAL.addTx, MODAL.addTransfer, MODAL.editTx]
    .forEach((id) => window.PATTY.delegate(document.getElementById(id), ACTIONS));
window.PATTY.listenWhileOnScreen('keydown', handleDocumentKeydown);
window.PATTY.listenWhileOnScreen('click', handleDocumentClick);
fetchInitialData();
});
