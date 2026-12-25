/* global Chart, addMultiCurrency, magnitudeOf, primaryCurrencyOf, valueIn -- the shell's: ui/money.js and Chart.js */
window.PATTY.definePage('overview', function () {
window.overviewPage = {
    confirmPendingTransaction: confirmPendingTransaction,
};

const TRANSLATIONS = {
    en: {
        overview_title: "Overview",
        overview_subtitle: "Monthly financial summary, calendar, and quick shortcuts",
        reference_label: "Reference:",
        january: "January", february: "February", march: "March", april: "April", may: "May", june: "June",
        july: "July", august: "August", september: "September", october: "October", november: "November", december: "December",
        kpi_income_total: "Total Income",
        kpi_expense_total: "Total Expenses",
        kpi_balance: "Resulting Balance",
        kpi_bills: "Card Bills This Month",
        kpi_balance_note: "Monthly net (income minus expenses)",
        kpi_bills_note: "Total open bills in the period",
        label_effective: "Settled:",
        label_pending: "Pending:",
        due_calendar: "Daily Flow & Dues",
        legend_income: "Income",
        legend_expense: "Expenses",
        legend_transfer: "Transfers",
        day_sun: "Sun", day_mon: "Mon", day_tue: "Tue", day_wed: "Wed", day_thu: "Thu", day_fri: "Fri", day_sat: "Sat",
        day_entries_heading: "Entries",
        day_entries_title: "Entries ({date})",
        day_entries_empty: "No entries recorded on this day.",
        widget_accounts: "Bank Accounts",
        widget_cards: "Credit Card Bills",
        widget_pending: "Upcoming Pending",
        expenses_distribution: "Expenses Distribution",
        link_view_all: "View all",
        link_view_details: "View details",
        link_view_categories: "View categories",
        chart_expenses_label: "Expenses by category",
        no_expenses_month: "No expenses recorded this month.",
        accounts_empty: "No bank accounts.",
        cards_empty: "No credit cards registered.",
        pending_empty: "No pending entries.",
        account_type_checking: "Checking",
        account_type_savings: "Savings",
        account_type_wallet: "Cash",
        account_type_investment: "Investment",
        bill_due: "Due: {date}",
        bill_paid: "Paid",
        bill_open: "Open",
        status_effective: "Settled",
        status_pending: "Pending",
        category_none: "Uncategorized",
        category_general: "General",
        category_transfer: "Transfer",
        btn_confirm: "Confirm",
        net_worth_label: "Net worth (home currency)",
        net_worth_excluded: "{n} account(s) excluded (no rate)",
        net_worth_unavailable: "—",
        toast_load_error: "Error loading the financial data.",
        toast_confirm_success: 'Entry "{description}" confirmed successfully!',
        toast_confirm_error: "Error: {message}",
        toast_confirm_network_error: "Network error confirming the entry.",
        error_confirm_fallback: "Could not confirm the entry on the server.",
        error_confirm_unknown: "This entry no longer exists.",
        error_confirm_conflict: "The entry changed at the same time. Try again."
    },
    pt: {
        overview_title: "Visão Geral",
        overview_subtitle: "Consolidado financeiro mensal, calendário e atalhos rápidos",
        reference_label: "Referência:",
        january: "Janeiro", february: "Fevereiro", march: "Março", april: "Abril", may: "Maio", june: "Junho",
        july: "Julho", august: "Agosto", september: "Setembro", october: "Outubro", november: "Novembro", december: "Dezembro",
        kpi_income_total: "Receitas Totais",
        kpi_expense_total: "Despesas Totais",
        kpi_balance: "Saldo Resultante",
        kpi_bills: "Faturas do Mês",
        kpi_balance_note: "Líquido mensal (receitas menos despesas)",
        kpi_bills_note: "Total de faturas em aberto no período",
        label_effective: "Efetivado:",
        label_pending: "Pendente:",
        due_calendar: "Fluxo Diário",
        legend_income: "Receitas",
        legend_expense: "Despesas",
        legend_transfer: "Transferências",
        day_sun: "Dom", day_mon: "Seg", day_tue: "Ter", day_wed: "Qua", day_thu: "Qui", day_fri: "Sex", day_sat: "Sáb",
        day_entries_heading: "Lançamentos",
        day_entries_title: "Lançamentos ({date})",
        day_entries_empty: "Nenhum lançamento registrado neste dia.",
        widget_accounts: "Contas Bancárias",
        widget_cards: "Faturas de Cartão",
        widget_pending: "Próximos Pendentes",
        expenses_distribution: "Distribuição de Despesas",
        link_view_all: "Ver todos",
        link_view_details: "Ver detalhes",
        link_view_categories: "Ver categorias",
        chart_expenses_label: "Despesas por categoria",
        no_expenses_month: "Sem despesas registradas neste mês.",
        accounts_empty: "Nenhuma conta bancária.",
        cards_empty: "Nenhum cartão cadastrado.",
        pending_empty: "Nenhum lançamento pendente.",
        account_type_checking: "Corrente",
        account_type_savings: "Poupança",
        account_type_wallet: "Dinheiro",
        account_type_investment: "Investimento",
        bill_due: "Vencimento: {date}",
        bill_paid: "Paga",
        bill_open: "Em aberto",
        status_effective: "Efetivado",
        status_pending: "Pendente",
        category_none: "Sem Categoria",
        category_general: "Geral",
        category_transfer: "Transferência",
        btn_confirm: "Efetivar",
        net_worth_label: "Patrimônio Líquido (moeda base)",
        net_worth_excluded: "{n} conta(s) excluída(s) (sem cotação)",
        net_worth_unavailable: "—",
        toast_load_error: "Erro ao carregar os dados financeiros.",
        toast_confirm_success: 'Lançamento "{description}" efetivado com sucesso!',
        toast_confirm_error: "Erro: {message}",
        toast_confirm_network_error: "Erro de rede ao efetivar o lançamento.",
        error_confirm_fallback: "Falha ao confirmar o lançamento no servidor.",
        error_confirm_unknown: "Este lançamento não existe mais.",
        error_confirm_conflict: "O lançamento foi alterado ao mesmo tempo. Tente novamente."
    },
    es: {
        overview_title: "Vista General",
        overview_subtitle: "Resumen financiero mensual, calendario y accesos rápidos",
        reference_label: "Referencia:",
        january: "Enero", february: "Febrero", march: "Marzo", april: "Abril", may: "Mayo", june: "Junio",
        july: "Julio", august: "Agosto", september: "Septiembre", october: "Octubre", november: "Noviembre", december: "Diciembre",
        kpi_income_total: "Ingresos Totales",
        kpi_expense_total: "Gastos Totales",
        kpi_balance: "Saldo Resultante",
        kpi_bills: "Facturas del Mes",
        kpi_balance_note: "Neto mensual (ingresos menos gastos)",
        kpi_bills_note: "Total de facturas abiertas en el período",
        label_effective: "Efectuado:",
        label_pending: "Pendiente:",
        due_calendar: "Flujo Diario",
        legend_income: "Ingresos",
        legend_expense: "Gastos",
        legend_transfer: "Transferencias",
        day_sun: "Dom", day_mon: "Lun", day_tue: "Mar", day_wed: "Mié", day_thu: "Jue", day_fri: "Vie", day_sat: "Sáb",
        day_entries_heading: "Movimientos",
        day_entries_title: "Movimientos ({date})",
        day_entries_empty: "No hay movimientos registrados este día.",
        widget_accounts: "Cuentas Bancarias",
        widget_cards: "Facturas de Tarjeta",
        widget_pending: "Próximos Pendientes",
        expenses_distribution: "Distribución de Gastos",
        link_view_all: "Ver todos",
        link_view_details: "Ver detalles",
        link_view_categories: "Ver categorías",
        chart_expenses_label: "Gastos por categoría",
        no_expenses_month: "No hay gastos registrados este mes.",
        accounts_empty: "Ninguna cuenta bancaria.",
        cards_empty: "Ninguna tarjeta registrada.",
        pending_empty: "Ningún movimiento pendiente.",
        account_type_checking: "Corriente",
        account_type_savings: "Ahorros",
        account_type_wallet: "Efectivo",
        account_type_investment: "Inversión",
        bill_due: "Vencimiento: {date}",
        bill_paid: "Pagada",
        bill_open: "Abierta",
        status_effective: "Efectuado",
        status_pending: "Pendiente",
        category_none: "Sin Categoría",
        category_general: "General",
        category_transfer: "Transferencia",
        btn_confirm: "Confirmar",
        net_worth_label: "Patrimonio Neto (moneda base)",
        net_worth_excluded: "{n} cuenta(s) excluida(s) (sin cotización)",
        net_worth_unavailable: "—",
        toast_load_error: "Error al cargar los datos financieros.",
        toast_confirm_success: '¡Movimiento "{description}" confirmado con éxito!',
        toast_confirm_error: "Error: {message}",
        toast_confirm_network_error: "Error de red al confirmar el movimiento.",
        error_confirm_fallback: "No se pudo confirmar el movimiento en el servidor.",
        error_confirm_unknown: "Este movimiento ya no existe.",
        error_confirm_conflict: "El movimiento cambió al mismo tiempo. Inténtalo de nuevo."
    }
};

const text = window.PATTY.i18n(TRANSLATIONS);
const { escapeHtml } = window.PATTY;

// The sentinel keeps an uncategorized transaction apart from a real category named like its label.
const UNCATEGORIZED_KEY = '\u0000uncategorized';
const ACCOUNT_TYPE_KEYS = {
    checking: 'account_type_checking',
    savings: 'account_type_savings',
    wallet: 'account_type_wallet',
    investment: 'account_type_investment',
};
const SHORT_DAY_MONTH = { day: '2-digit', month: '2-digit' };
// currency_rate and userSettings change the net-worth badge (stored rates, the base currency); asset_price and
// investment_event change the holdings behind the balances it is computed from.
const ENTITY_TAGS = [
    'transaction', 'account', 'category', 'recurring', 'currency_rate', 'userSettings', 'creditCard', 'bill',
    'asset_price', 'investment_event',
];

let selectedMonth = 7;
let selectedYear = 2026;
let allTransactions = [];
let accounts = [];
let creditCards = [];
let consolidatedNetWorth = null; // { baseCurrency, total, excluded } from the balances fetch
let expensePieChartInstance = null;
let latestLoad = 0;

// Money is per currency, never blended: every accumulator is keyed by currency and formatMultiCurrency renders
// each amount side by side.
function formatCurrency(value, currency) {
    return window.PATTY.formatMoney(value, currency || window.PATTY.baseCurrency);
}

// Same as formatCurrency without the symbol, for the calendar day cells; keeps the currency's own decimals
// (e.g. BTC's 8) instead of a flat 2.
function formatCurrencyNoSymbol(value, currency) {
    const meta = (window.__appCurrencies && window.__appCurrencies[currency || window.PATTY.baseCurrency]) || null;
    const decimals = meta ? meta.decimals : 2;
    return window.PATTY.formatNumber(value, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

function formatMultiCurrency(map, delimiter) {
    return window.formatMultiCurrencyWith(map, formatCurrency, delimiter);
}

function categoryLabel(categoryName, fallbackKey) {
    return categoryName || text.t(fallbackKey || 'category_none');
}

// escapeHtml alone is not enough inside onclick="fn('...')": the browser decodes the attribute before the JS
// parser reads it, so an escaped quote becomes a real quote again. Escaping backslash and quote for the JS layer
// first, then HTML-escaping the result, survives that double decode.
function escapeJsAttr(str) {
    if (!str) return '';
    return escapeHtml(String(str).replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
}

function pad2(number) {
    return String(number).padStart(2, '0');
}

function getLastDay(year, month) {
    return new Date(year, month, 0).getDate();
}

async function fetchMonthTransactions(year, month) {
    const allItems = [];
    let cursor = null;

    while (true) {
        const queryParams = new URLSearchParams({
            month: String(month),
            year: String(year),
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

const monthSelect = document.getElementById('month-select');
const yearSelect = document.getElementById('year-select');

const params = new URLSearchParams(window.location.search);
const queryMonth = parseInt(params.get('month'));
const queryYear = parseInt(params.get('year'));

const now = new Date();
selectedMonth = !isNaN(queryMonth) ? queryMonth : (now.getMonth() + 1);
selectedYear = !isNaN(queryYear) ? queryYear : now.getFullYear();

if (monthSelect) monthSelect.value = selectedMonth;
if (yearSelect) yearSelect.value = selectedYear;

function handleFilterChange() {
    selectedMonth = parseInt(monthSelect.value);
    selectedYear = parseInt(yearSelect.value);

    const newUrl = `${window.location.pathname}?month=${selectedMonth}&year=${selectedYear}`;
    window.history.pushState({ path: newUrl }, '', newUrl);

    loadDashboardData();
}

// Main data loading orchestrator. Reloads can overlap (a filter change, a live update): only the latest
// load that is still on screen writes into the page.
async function loadDashboardData() {
    const isActiveFragment = window.PATTY.current();
    const loadId = ++latestLoad;
    const isCurrent = () => isActiveFragment() && loadId === latestLoad;
    const loadingOverlay = document.getElementById('dashboard-loading');
    if (loadingOverlay) loadingOverlay.classList.add('active');

    try {
        const projectedAsOfStr = `${selectedYear}-${pad2(selectedMonth)}-${getLastDay(selectedYear, selectedMonth)}`;

        const [accountsData, balancesData, cardsData] = await Promise.all([
            fetch('/api/accounts').then(r => r.json()),
            fetch(`/api/accounts/balances?projectedAsOf=${projectedAsOfStr}`).then(r => r.json()).catch(err => {
                console.error("Failed to load balances", err);
                return { balances: [], consolidatedNetWorth: null };
            }),
            fetch('/api/credit-cards').then(r => r.json())
        ]);
        if (!isCurrent()) return;

        accounts = accountsData.map(acc => {
            const balInfo = (balancesData.balances || []).find(b => b.name === acc.name) || { balance: acc.initialBalance || 0 };
            return {
                ...acc,
                balance: typeof balInfo.balance !== 'undefined' ? balInfo.balance : acc.initialBalance
            };
        });
        consolidatedNetWorth = balancesData.consolidatedNetWorth || null;

        creditCards = cardsData;

        const monthTransactions = await fetchMonthTransactions(selectedYear, selectedMonth);
        if (!isCurrent()) return;
        allTransactions = monthTransactions;

        // Bills of the next cycle: the one open and accumulating during selectedMonth.
        let nextMonth = selectedMonth + 1;
        let nextYear = selectedYear;
        if (nextMonth === 13) {
            nextMonth = 1;
            nextYear += 1;
        }

        const billPromises = creditCards.map(async card => {
            try {
                const res = await fetch(`/api/bills?card=${encodeURIComponent(card.name)}&month=${nextMonth}&year=${nextYear}`);
                if (res.ok) {
                    return { cardName: card.name, data: await res.json() };
                }
            } catch (e) {
                console.error(e);
            }
            // Fallback for not created/404 bills
            return {
                cardName: card.name,
                data: {
                    bill: { month: nextMonth, year: nextYear, status: 'open' },
                    transactions: [],
                    total: 0
                }
            };
        });
        const cardBills = await Promise.all(billPromises);
        if (!isCurrent()) return;

        renderKPIs(cardBills);
        renderCalendar();
        renderAccountsWidget();
        renderNetWorth();
        renderCardsWidget(cardBills);
        renderPendingWidget();
        renderCategoryChart();

    } catch (err) {
        console.error("Error loading dashboard data:", err);
        if (isCurrent()) window.PATTY.toast(text.t('toast_load_error'), "error");
    } finally {
        if (isCurrent() && loadingOverlay) loadingOverlay.classList.remove('active');
    }
}

function renderKPIs(cardBills) {
    const totalIncome = {};
    const effIncome = {};
    const pendIncome = {};

    const totalExpense = {};
    const effExpense = {};
    const pendExpense = {};

    allTransactions.forEach(t => {
        // Ignore all transfers (including bill payments)
        if (t.type === 'transfer') return;

        const amount = parseFloat(t.amount) || 0;
        const currency = t.currency || window.PATTY.baseCurrency;
        const isEffective = t.status === 'effective';

        if (t.type === 'income') {
            addMultiCurrency(totalIncome, currency, amount);
            addMultiCurrency(isEffective ? effIncome : pendIncome, currency, amount);
        } else if (t.type === 'expense') {
            addMultiCurrency(totalExpense, currency, amount);
            addMultiCurrency(isEffective ? effExpense : pendExpense, currency, amount);
        }
    });

    // Sum credit card bills in open/pending status for this month, per the card's own
    // (fixed-at-creation) currency.
    const totalBills = {};
    cardBills.forEach(cb => {
        if (cb.data && typeof cb.data.total !== 'undefined') {
            const cardInfo = creditCards.find(c => c.name === cb.cardName);
            addMultiCurrency(totalBills, (cardInfo && cardInfo.currency) || window.PATTY.baseCurrency, parseFloat(cb.data.total) || 0);
        }
    });

    document.getElementById('kpi-income-val').textContent = formatMultiCurrency(totalIncome);
    document.getElementById('kpi-income-eff').textContent = formatMultiCurrency(effIncome);
    document.getElementById('kpi-income-pend').textContent = formatMultiCurrency(pendIncome);

    document.getElementById('kpi-expense-val').textContent = formatMultiCurrency(totalExpense);
    document.getElementById('kpi-expense-eff').textContent = formatMultiCurrency(effExpense);
    document.getElementById('kpi-expense-pend').textContent = formatMultiCurrency(pendExpense);

    const netBalance = {};
    new Set([...Object.keys(totalIncome), ...Object.keys(totalExpense)]).forEach(c => {
        netBalance[c] = valueIn(totalIncome, c) - valueIn(totalExpense, c);
    });
    const balElement = document.getElementById('kpi-balance-val');
    balElement.textContent = formatMultiCurrency(netBalance);
    const netBalanceCurrency = primaryCurrencyOf(netBalance);
    if (valueIn(netBalance, netBalanceCurrency) >= 0) {
        balElement.style.color = 'var(--income-color)';
    } else {
        balElement.style.color = 'var(--expense-color)';
    }

    document.getElementById('kpi-cards-val').textContent = formatMultiCurrency(totalBills);
}

function renderCalendar() {
    const container = document.getElementById('calendar-days');
    container.innerHTML = '';

    const firstDayDate = new Date(selectedYear, selectedMonth - 1, 1);
    const firstDayIndex = firstDayDate.getDay(); // 0 = Sun, 1 = Mon ...
    const numDays = getLastDay(selectedYear, selectedMonth);

    const today = new Date();
    const isCurrentMonth = today.getFullYear() === selectedYear && (today.getMonth() + 1) === selectedMonth;
    const todayDay = today.getDate();

    for (let i = 0; i < firstDayIndex; i++) {
        const emptyCell = document.createElement('div');
        emptyCell.className = 'calendar-day empty';
        container.appendChild(emptyCell);
    }

    for (let d = 1; d <= numDays; d++) {
        const dayStr = `${selectedYear}-${pad2(selectedMonth)}-${pad2(d)}`;

        // Calculate inflows, outflows and transfers for this day — per currency, then
        // reduced to that day's own primary currency for this compact cell (the day's full
        // per-transaction breakdown, in each transaction's own currency, is one click away
        // via updateDayDetails).
        const dayIncomeByCurrency = {};
        const dayExpenseByCurrency = {};
        const dayTransferByCurrency = {};

        allTransactions.forEach(t => {
            if (t.date === dayStr) {
                const amount = parseFloat(t.amount) || 0;
                const currency = t.currency || window.PATTY.baseCurrency;
                if (t.type === 'income') addMultiCurrency(dayIncomeByCurrency, currency, amount);
                else if (t.type === 'expense') addMultiCurrency(dayExpenseByCurrency, currency, amount);
                else if (t.type === 'transfer') addMultiCurrency(dayTransferByCurrency, currency, amount);
            }
        });

        // Each flow picks its OWN primary currency independently — sharing one currency
        // across all three would silently zero out (and hide) a real flow whenever it
        // happened to be in a different currency than whichever flow dominated the day.
        const incomeCurrency = primaryCurrencyOf(dayIncomeByCurrency);
        const expenseCurrency = primaryCurrencyOf(dayExpenseByCurrency);
        const transferCurrency = primaryCurrencyOf(dayTransferByCurrency);
        const dayIncome = valueIn(dayIncomeByCurrency, incomeCurrency);
        const dayExpense = valueIn(dayExpenseByCurrency, expenseCurrency);
        const dayTransfer = valueIn(dayTransferByCurrency, transferCurrency);

        const dayCell = document.createElement('div');
        dayCell.className = 'calendar-day';
        if (isCurrentMonth && d === todayDay) {
            dayCell.classList.add('today');
        }

        let transflowHtml = '';
        if (dayTransfer > 0) {
            transflowHtml = `<div class="day-flow transflow" style="padding: 0px 3px; flex-grow: 1; margin-left: 6px;">⇄ ${formatCurrencyNoSymbol(dayTransfer, transferCurrency)}</div>`;
        }

        let flowsHtml = '';
        const hasAnyFlow = magnitudeOf(dayIncomeByCurrency) > 0 || magnitudeOf(dayExpenseByCurrency) > 0 || magnitudeOf(dayTransferByCurrency) > 0;
        if (hasAnyFlow) {
            if (dayIncome > 0) {
                flowsHtml += `<div class="day-flow inflow">+${formatCurrencyNoSymbol(dayIncome, incomeCurrency)}</div>`;
            } else {
                flowsHtml += `<div class="day-flow" style="visibility: hidden;">&nbsp;</div>`;
            }
            if (dayExpense > 0) {
                flowsHtml += `<div class="day-flow outflow">-${formatCurrencyNoSymbol(dayExpense, expenseCurrency)}</div>`;
            } else {
                flowsHtml += `<div class="day-flow" style="visibility: hidden;">&nbsp;</div>`;
            }
        }

        dayCell.innerHTML = `
            <div class="day-header">
                <span class="day-num">${d}</span>
                ${transflowHtml}
            </div>
            <div class="day-flows">
                ${flowsHtml}
            </div>
        `;

        dayCell.addEventListener('click', () => updateDayDetails(d, dayStr));
        container.appendChild(dayCell);
    }

    const defaultDay = isCurrentMonth ? todayDay : 1;
    updateDayDetails(defaultDay, `${selectedYear}-${pad2(selectedMonth)}-${pad2(defaultDay)}`);
}

function updateDayDetails(dayNum, dateStr) {
    const titleEl = document.getElementById('calendar-details-title');
    const contentEl = document.getElementById('calendar-details-content');

    const dayLabel = window.PATTY.formatDate(dateStr, SHORT_DAY_MONTH);
    titleEl.innerHTML = `<i class="fa-solid fa-calendar-day"></i> ${escapeHtml(text.fill('day_entries_title', { date: dayLabel }))}`;
    contentEl.innerHTML = '';

    const allDays = document.querySelectorAll('.calendar-day');
    allDays.forEach(cell => {
        cell.classList.remove('selected-day');
        const numSpan = cell.querySelector('.day-num');
        if (numSpan && parseInt(numSpan.textContent) === dayNum && !cell.classList.contains('empty')) {
            cell.classList.add('selected-day');
        }
    });

    const matches = allTransactions.filter(t => t.date === dateStr);

    if (matches.length === 0) {
        contentEl.innerHTML = `
            <div style="margin: auto; text-align: center; color: var(--text-muted); padding: 3rem 0;">
                <i class="fa-regular fa-calendar-minus" style="font-size: 2.2rem; margin-bottom: 0.75rem; color: var(--text-dark);"></i>
                <div style="font-size: 0.82rem; font-style: italic;">${escapeHtml(text.t('day_entries_empty'))}</div>
            </div>
        `;
        return;
    }

    matches.forEach(t => {
        const isIncome = t.type === 'income';
        const isTransfer = t.type === 'transfer';

        const item = document.createElement('div');
        item.style.cssText = `
            display: flex;
            justify-content: space-between;
            align-items: center;
            background: rgba(255, 255, 255, 0.02);
            border: 1px solid var(--panel-border);
            border-radius: 14px;
            padding: 0.75rem 1rem;
            transition: var(--transition-smooth);
        `;

        let amountColor = 'var(--text-main)';
        let prefix = '';
        if (isIncome) {
            amountColor = 'var(--income-color)';
            prefix = '+';
        } else if (t.type === 'expense') {
            amountColor = 'var(--expense-color)';
            prefix = '-';
        }

        item.innerHTML = `
            <div style="display: flex; flex-direction: column; gap: 2px; max-width: 60%; text-align: left;">
                <span style="font-size: 0.85rem; font-weight: 600; color: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" title="${escapeHtml(t.description)}">${escapeHtml(t.description)}</span>
                <span style="font-size: 0.7rem; color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
                    <i class="fa-solid fa-building-columns" style="font-size: 0.65rem;"></i> ${escapeHtml(t.accountName)} |
                    <i class="fa-solid fa-tag" style="font-size: 0.65rem;"></i> ${escapeHtml(categoryLabel(t.categoryName, isTransfer ? 'category_transfer' : 'category_general'))}
                </span>
            </div>
            <div style="text-align: right; display: flex; flex-direction: column; gap: 4px; align-items: flex-end;">
                <span style="font-size: 0.88rem; font-weight: 700; color: ${amountColor}">${prefix} ${formatCurrency(t.amount, t.currency)}</span>
                <span class="badge-status ${t.status === 'effective' ? 'status-eff' : 'status-pend'}" style="font-size: 0.6rem; padding: 1px 4px;">
                    ${escapeHtml(text.t(t.status === 'effective' ? 'status_effective' : 'status_pending'))}
                </span>
            </div>
        `;
        contentEl.appendChild(item);
    });
}

function renderAccountsWidget() {
    const body = document.getElementById('widget-accounts-body');
    body.innerHTML = '';

    const sortedAccounts = [...accounts]
        .filter(acc => acc.type !== 'credit')
        .sort((a,b) => {
            if (a.type === 'checking' && b.type !== 'checking') return -1;
            if (a.type !== 'checking' && b.type === 'checking') return 1;
            return (b.balance || 0) - (a.balance || 0);
        });

    const displayList = sortedAccounts.slice(0, 4);

    if (displayList.length === 0) {
        body.innerHTML = `<div style="margin:auto; font-size:0.85rem; color:var(--text-muted); font-style:italic;">${escapeHtml(text.t('accounts_empty'))}</div>`;
        return;
    }

    displayList.forEach(acc => {
        const typeLabel = ACCOUNT_TYPE_KEYS[acc.type] ? text.t(ACCOUNT_TYPE_KEYS[acc.type]) : acc.type;

        const item = document.createElement('div');
        item.className = 'list-item';
        item.innerHTML = `
            <div class="list-item-meta">
                <span class="list-item-title">${escapeHtml(acc.name)}</span>
                <span class="list-item-subtitle">${escapeHtml(typeLabel)}</span>
            </div>
            <span class="list-item-value" style="color: ${(acc.balance || 0) >= 0 ? 'var(--income-color)' : 'var(--expense-color)'}">
                ${formatCurrency(acc.balance, acc.currency)}
            </span>
        `;
        body.appendChild(item);
    });
}

function renderNetWorth() {
    const el = document.getElementById('net-worth-summary');
    if (!el) return;

    if (!consolidatedNetWorth) {
        el.innerHTML = `
            <div class="nw-label">${escapeHtml(text.t('net_worth_label'))}</div>
            <div class="nw-total na">${escapeHtml(text.t('net_worth_unavailable'))}</div>
        `;
        el.style.display = 'block';
        return;
    }

    const totalText = window.PATTY.formatMoney(consolidatedNetWorth.total, consolidatedNetWorth.baseCurrency);
    const excludedCount = consolidatedNetWorth.excluded.length;
    const excludedText = text.fill('net_worth_excluded', { n: window.PATTY.formatNumber(excludedCount) });
    el.innerHTML = `
        <div class="nw-label">${escapeHtml(text.t('net_worth_label'))}</div>
        <div class="nw-total">${escapeHtml(totalText)}</div>
        ${excludedCount > 0
            ? `<div class="nw-excluded"><i class="fa-solid fa-triangle-exclamation"></i> ${escapeHtml(excludedText)}</div>`
            : ''}
    `;
    el.style.display = 'block';
}

function renderCardsWidget(cardBills) {
    const body = document.getElementById('widget-cards-body');
    body.innerHTML = '';

    if (cardBills.length === 0) {
        body.innerHTML = `<div style="margin:auto; font-size:0.85rem; color:var(--text-muted); font-style:italic;">${escapeHtml(text.t('cards_empty'))}</div>`;
        return;
    }

    cardBills.slice(0, 4).forEach(cb => {
        const cardInfo = creditCards.find(c => c.name === cb.cardName) || {};
        const bill = cb.data ? cb.data.bill : { status: 'open' };
        const amount = cb.data ? (parseFloat(cb.data.total) || 0) : 0;

        const dueText = bill.dueDate
            ? text.fill('bill_due', { date: window.PATTY.formatDate(bill.dueDate, SHORT_DAY_MONTH) })
            : '';

        const item = document.createElement('div');
        item.className = 'list-item';
        item.innerHTML = `
            <div class="list-item-meta">
                <span class="list-item-title">${escapeHtml(cb.cardName)}</span>
                <span class="list-item-subtitle">${escapeHtml(dueText)}</span>
            </div>
            <div style="text-align:right;">
                <div class="list-item-value">${formatCurrency(amount, cardInfo.currency)}</div>
                <span class="badge-status ${bill.status === 'paid' ? 'status-eff' : 'status-pend'}" style="font-size:0.6rem; padding:1px 4px;">
                    ${escapeHtml(text.t(bill.status === 'paid' ? 'bill_paid' : 'bill_open'))}
                </span>
            </div>
        `;
        body.appendChild(item);
    });
}

function renderPendingWidget() {
    const container = document.getElementById('pending-items-container');
    container.innerHTML = '';

    const pendings = allTransactions.filter(t => t.status === 'pending')
                                    .sort((a,b) => a.date.localeCompare(b.date));

    const displayList = pendings.slice(0, 4);

    if (displayList.length === 0) {
        container.innerHTML = `<div style="margin:auto; text-align:center; font-size:0.85rem; color:var(--text-muted); font-style:italic; padding-top:4rem;">${escapeHtml(text.t('pending_empty'))}</div>`;
        return;
    }

    displayList.forEach(t => {
        const isIncome = t.type === 'income';
        const isTransfer = t.type === 'transfer';

        const item = document.createElement('div');
        item.className = 'pending-item';

        const dtFmt = window.PATTY.formatDate(t.date, SHORT_DAY_MONTH);

        item.innerHTML = `
            <div class="pending-meta">
                <span class="pending-desc">${escapeHtml(t.description)}</span>
                <span class="pending-date-cat">
                    <i class="fa-solid fa-calendar" style="font-size:0.65rem;"></i> ${escapeHtml(dtFmt)} |
                    <i class="fa-solid fa-tag" style="font-size:0.65rem;"></i> ${escapeHtml(categoryLabel(t.categoryName, isTransfer ? 'category_transfer' : 'category_general'))}
                </span>
            </div>
            <div class="pending-action-area">
                <span class="pending-value ${isIncome ? 'income' : ''}">
                    ${isIncome ? '+' : isTransfer ? '' : '-'} ${formatCurrency(t.amount, t.currency)}
                </span>
                <button class="btn-action-confirm" onclick="overviewPage.confirmPendingTransaction('${escapeJsAttr(t.id)}', '${escapeJsAttr(t.description)}')">
                    ${escapeHtml(text.t('btn_confirm'))}
                </button>
            </div>
        `;
        container.appendChild(item);
    });
}

const CODE = window.PATTY.errorCode;
const REFUSALS = {
    [CODE.unknownTransaction]: () => text.t('error_confirm_unknown'),
    [CODE.conflict]: () => text.t('error_confirm_conflict')
};

const refusalMessage = (res) =>
    window.PATTY.refusal(res, { words: REFUSALS, fallback: text.t('error_confirm_fallback') });

async function confirmPendingTransaction(id, description) {
    const isActiveFragment = window.PATTY.current();
    const widgetLoading = document.getElementById('pending-widget-loading');
    if (widgetLoading) widgetLoading.classList.add('active');

    try {
        const res = await fetch(`/api/transactions/${encodeURIComponent(id)}/confirm`, {
            method: 'POST'
        });

        if (!res.ok) {
            window.PATTY.toast(text.fill('toast_confirm_error', { message: await refusalMessage(res) }), 'error');
            return;
        }

        window.PATTY.toast(text.fill('toast_confirm_success', { description }), 'success');
        if (isActiveFragment()) await loadDashboardData();
    } catch (err) {
        console.error("Error confirming transaction:", err);
        window.PATTY.toast(text.t('toast_confirm_network_error'), 'error');
    } finally {
        if (isActiveFragment() && widgetLoading) widgetLoading.classList.remove('active');
    }
}

function renderCategoryChart() {
    const expenseSums = {}; // category key -> {currency: amount}
    const totalExpenses = {};

    allTransactions.forEach(t => {
        if (t.type === 'expense') {
            const amount = parseFloat(t.amount) || 0;
            const currency = t.currency || window.PATTY.baseCurrency;
            const catKey = t.categoryName || UNCATEGORIZED_KEY;
            if (!expenseSums[catKey]) expenseSums[catKey] = {};
            addMultiCurrency(expenseSums[catKey], currency, amount);
            addMultiCurrency(totalExpenses, currency, amount);
        }
    });

    // Chart.js needs a single numeric series, so it shows ONE real currency (never a
    // blended/converted total) — the KPI cards above already show every currency correctly.
    const chartCurrency = primaryCurrencyOf(totalExpenses);

    const dataList = Object.entries(expenseSums)
                            .map(([key, sums]) => ({ name: key === UNCATEGORIZED_KEY ? text.t('category_none') : key, val: valueIn(sums, chartCurrency) }))
                            .filter(item => item.val > 0)
                            .sort((a,b) => b.val - a.val);

    if (expensePieChartInstance) {
        expensePieChartInstance.destroy();
    }

    const canvas = document.getElementById('expensePieChart');
    const ctx = canvas.getContext('2d');

    if (dataList.length === 0) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.font = "12px sans-serif";
        ctx.fillStyle = "#9ca3af";
        ctx.textAlign = "center";
        ctx.fillText(text.t("no_expenses_month"), canvas.width / 2, canvas.height / 2);
        return;
    }

    const labels = dataList.map(item => item.name);
    const values = dataList.map(item => item.val);
    const palette = ['#8b5cf6', '#ec4899', '#3b82f6', '#f97316', '#f59e0b', '#ef4444', '#06b6d4', '#a855f7', '#f43f5e'];

    expensePieChartInstance = new Chart(ctx, {
        type: 'doughnut',
        data: {
            labels: labels,
            datasets: [{
                data: values,
                backgroundColor: palette.slice(0, Math.max(values.length, palette.length)),
                borderWidth: 1,
                borderColor: '#111322'
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false }, // Hide legend for premium look
                tooltip: {
                    callbacks: {
                        label: function(ctx) {
                            return `${ctx.label}: ${formatCurrency(ctx.raw, chartCurrency)}`;
                        }
                    }
                }
            },
            cutout: '70%'
        }
    });
}

function handleAppDataChanged(entities) {
    if (entities.some((tag) => ENTITY_TAGS.includes(tag))) loadDashboardData();
}

text.translate();
initCustomSelects();
if (monthSelect) monthSelect.addEventListener('change', handleFilterChange);
if (yearSelect) yearSelect.addEventListener('change', handleFilterChange);
loadDashboardData();
window.onAppDataChanged = handleAppDataChanged;
});
