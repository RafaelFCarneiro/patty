/* global flatpickr -- the shell's Flatpickr */
window.PATTY.definePage('cards', function () {
const ACTIONS = {
    click: {
        'edit-card': () => openEditCardModal(),
        'add-card': () => openAddCardModal(),
        'select-bill': (tab) => selectBillType(tab.dataset.type),
        'pay-bill': () => openPayModal(),
        'revert-payment': () => revertBillPayment(),
        'sort': (link) => toggleSort(link.dataset.column),
        'add-charge': () => openAddTxModal(),
        'confirm-tx': (button) => {
            const { id, description, date, amount } = button.dataset;
            return confirmTx(id, description, date, amountOf(amount));
        },
        'move-tx': (button) => {
            const { id, description, date, amount } = button.dataset;
            return openReassignModal(id, description, date, amountOf(amount));
        },
        'delete-tx': (button) => deleteTx(button.dataset.id, button.dataset.description),
        'new-purchase': () => startNewPurchase(),
        'close-modal': (button) => closeModal(button.dataset.modal),
    },
    input: {
        'search-charges': (input) => handleTxSearch(input.value),
        'preview-card': () => updateCardPreview(),
        'preview-card-edit': () => updateCardEditPreview(),
    },
    change: { 'preview-card': () => updateCardPreview() },
    focusin: { 'search-charges': (input) => highlightSearch(input) },
    focusout: { 'search-charges': (input) => restoreSearch(input) },
    submit: {
        'create-charge': (_form, event) => handleAddTxSubmit(event),
        'create-card': (_form, event) => handleAddCardSubmit(event),
        'save-card': (_form, event) => handleEditCardSubmit(event),
        'save-bill-link': (_form, event) => handleReassignSubmit(event),
        'revert': (_form, event) => handleRevertSubmit(event),
        'pay': (_form, event) => handlePaySubmit(event),
        'confirm': (_form, event) => handleConfirmSubmit(event),
    },
};
// State
        var creditCards = [];
        var activeCard = null; // Card Object
        var selectedBillType = 'current'; // 'past' | 'current' | 'future'
        var currentBill = null; // Bill response object
        var accounts = [];
        var categories = [];

        // Sorting state
        var sortColumn = 'date';
        var sortDirection = 'desc';
        var searchTerm = '';

        // Elements
        var monthSelect = document.getElementById('month-select');
        var yearSelect = document.getElementById('year-select');
        var cardsContainer = document.getElementById('cards-container');
        var txListContainer = document.getElementById('bill-txs-list');
        var noTxMsg = document.getElementById('no-tx-msg');
        var billStatusBadge = document.getElementById('bill-status-badge');
        var billCloseDate = document.getElementById('bill-close-date');
        var billDueDate = document.getElementById('bill-due-date');
        var billTotalVal = document.getElementById('bill-total-val');
        var btnPayBill = document.getElementById('btn-pay-bill');
        var btnRevertPay = document.getElementById('btn-revert-pay');
        var billLoading = document.getElementById('bill-loading');
        var txLoading = document.getElementById('tx-loading');

        // Initial setup
        var now = new Date();
        var params = new URLSearchParams(window.location.search);
        var defaultMonth = parseInt(params.get('month')) || (now.getMonth() + 1);
        var defaultYear = parseInt(params.get('year')) || now.getFullYear();
        monthSelect.value = String(defaultMonth);
        yearSelect.value = String(defaultYear);

        // Modals management
        function openModal(id) {
            document.getElementById(id).classList.add('open');
        }

        function closeModal(id) {
            document.getElementById(id).classList.remove('open');
        }

        // Close modal on ESC key
        window.PATTY.listenWhileOnScreen('keydown', (e) => {
            if (e.key === 'Escape') {
                const activeModal = document.querySelector('.modal-overlay.open');
                if (activeModal) {
                    closeModal(activeModal.id);
                }
            }
        });

        // Setup Month/Year tabs dates
        function getBillCycleInfo(billType, refMonth, refYear) {
            let m = parseInt(refMonth);
            let y = parseInt(refYear);

            if (billType === 'past') {
                m = m - 1;
                if (m === 0) { m = 12; y = y - 1; }
            } else if (billType === 'future') {
                m = m + 1;
                if (m === 13) { m = 1; y = y + 1; }
            }

            return { month: m, year: y };
        }

        function updateTabLabels() {
            const m = parseInt(monthSelect.value);
            const y = parseInt(yearSelect.value);

            const pastCycle = getBillCycleInfo('past', m, y);
            const futureCycle = getBillCycleInfo('future', m, y);

            const shortMonth = (month) => monthName(month, 'short');
            const tabLabel = (key, month) => text.fill(key, { month: shortMonth(month) });

            document.getElementById('tab-past').textContent = tabLabel('bill_tab_past_month', pastCycle.month);
            document.getElementById('tab-current').textContent = tabLabel('bill_tab_current_month', m);
            document.getElementById('tab-future').textContent = tabLabel('bill_tab_future_month', futureCycle.month);
        }

        function selectBillType(type) {
            document.querySelectorAll('.bill-tab').forEach(tab => tab.classList.remove('active'));
            if (type === 'past') document.getElementById('tab-past').classList.add('active');
            if (type === 'current') document.getElementById('tab-current').classList.add('active');
            if (type === 'future') document.getElementById('tab-future').classList.add('active');
            
            selectedBillType = type;
            loadBillDetails();
        }

        // Card selection
        async function selectCard(cardId) {
            const cardObj = creditCards.find(c => c.id === cardId);
            if (!cardObj) return;
            
            activeCard = cardObj;
            
            // Update edit button visibility
            const editBtn = document.getElementById('btn-edit-card');
            if (editBtn) {
                editBtn.style.display = 'inline-flex';
            }
            
            // UI select mockup class update
            document.querySelectorAll('.credit-card-mockup').forEach(cardEl => {
                cardEl.classList.remove('active');
                const isCustom = cardEl.classList.contains('custom-card-style');
                if (isCustom) {
                    cardEl.style.boxShadow = '';
                    cardEl.style.borderColor = '';
                }
                if (cardEl.dataset.id === cardId) {
                    cardEl.classList.add('active');
                    if (isCustom) {
                        const styleInfo = getCardStyle(cardObj.name);
                        cardEl.style.boxShadow = `0 0 25px ${styleInfo.glowColor}`;
                        cardEl.style.borderColor = `hsla(${styleInfo.hue}, 80%, 65%, 0.7)`;
                    }
                }
            });

            await determineDefaultBillType();
        }

        async function determineDefaultBillType() {
            if (!activeCard) return;
            const isActiveFragment = window.PATTY.current();

            let defaultBillType = 'current';
            
            billLoading.classList.add('active');
            txLoading.classList.add('active');

            const refMonth = parseInt(monthSelect.value);
            const refYear = parseInt(yearSelect.value);
            const targetCycle = getBillCycleInfo('current', refMonth, refYear);

            const params = new URLSearchParams({
                card: activeCard.name,
                month: targetCycle.month,
                year: targetCycle.year
            });

            try {
                const res = await fetch(`/api/bills?${params.toString()}`);
                if (res.ok) {
                    const billObj = await res.json();
                    if (billObj && billObj.bill && (billObj.bill.status === 'closed' || billObj.bill.status === 'paid')) {
                        defaultBillType = 'future';
                    }
                }
            } catch (err) {
                console.error("Error checking default bill status", err);
            }
            if (!isActiveFragment()) return;

            document.querySelectorAll('.bill-tab').forEach(tab => tab.classList.remove('active'));
            if (defaultBillType === 'past') document.getElementById('tab-past').classList.add('active');
            if (defaultBillType === 'current') document.getElementById('tab-current').classList.add('active');
            if (defaultBillType === 'future') document.getElementById('tab-future').classList.add('active');
            
            selectedBillType = defaultBillType;
            await loadBillDetails();
        }

        // Fetch cards, accounts and categories
        async function fetchInitialData() {
            const isActiveFragment = window.PATTY.current();
            try {
                const [cardsRes, accsRes, catsRes] = await Promise.all([
                    fetch('/api/credit-cards'),
                    fetch('/api/accounts'),
                    fetch('/api/categories')
                ]);

                const loaded = [
                    cardsRes.ok ? await cardsRes.json() : creditCards,
                    accsRes.ok ? await accsRes.json() : accounts,
                    catsRes.ok ? await catsRes.json() : categories
                ];
                if (!isActiveFragment()) return;
                [creditCards, accounts, categories] = loaded;

                fillCategorySelect();

                renderCardsCarousel();
                updateTabLabels();

                // Select first card by default
                if (creditCards.length > 0) {
                    selectCard(creditCards[0].id);
                }
            } catch (err) {
                console.error("Error loading initial data", err);
                if (isActiveFragment()) window.PATTY.toast(text.t('toast_load_error'), 'error');
            }
        }

        // Sorts the loaded categories and fills the Add Transaction dropdown
        function fillCategorySelect() {
            categories.sort((a, b) => a.name.localeCompare(b.name));
            const catSelect = document.getElementById('add-category');
            catSelect.innerHTML = '';
            categories.forEach(c => {
                const opt = document.createElement('option');
                opt.value = c.name;
                opt.textContent = c.name;
                catSelect.appendChild(opt);
            });
        }

        // Hash function for stable card characteristics
        function getCardHash(str) {
            let hash = 0;
            for (let i = 0; i < str.length; i++) {
                hash = str.charCodeAt(i) + ((hash << 5) - hash);
            }
            return Math.abs(hash);
        }

        // Get card styling (preset class or dynamic HSL gradient)
        function getCardStyle(name) {
            const lower = name.toLowerCase();
            
            // Preset keyword check
            if (lower.includes('infinite')) {
                return { isPreset: true, className: 'personnalite-infinite', style: '', textClass: '' };
            }
            if (lower.includes('ultravioleta') || lower.includes('nubank')) {
                return { isPreset: true, className: 'ultravioleta-black', style: '', textClass: '' };
            }
            if (lower.includes('black') && (lower.includes('itau') || lower.includes('personnalite'))) {
                return { isPreset: true, className: 'personnalite-black', style: '', textClass: '' };
            }
            
            // Dynamic generated gradient for other cards!
            const hash = getCardHash(name);
            const hue1 = hash % 360;
            const hue2 = (hue1 + 35) % 360; // 35 degrees difference for analog harmony
            const saturation = 45 + (hash % 15); // 45-60%
            const lightness1 = 12 + (hash % 6);  // 12-18%
            const lightness2 = 25 + (hash % 10); // 25-35%
            
            const gradient = `linear-gradient(135deg, hsl(${hue1}, ${saturation}%, ${lightness1}%) 0%, hsl(${hue1}, ${saturation}%, ${lightness2}%) 60%, hsl(${hue2}, ${saturation + 10}%, ${lightness2 + 10}%) 100%)`;
            const border = `1px solid hsla(${hue1}, ${saturation}%, 50%, 0.25)`;
            const glowColor = `hsla(${hue1}, ${saturation}%, 50%, 0.35)`;
            
            return {
                isPreset: false,
                className: 'custom-card-style',
                style: `background: ${gradient}; border: ${border};`,
                glowColor: glowColor,
                hue: hue1
            };
        }

        // Render Card Carousel with Premium mockups
        function renderCardsCarousel() {
            cardsContainer.innerHTML = '';
            
            creditCards.forEach(c => {
                const styleInfo = getCardStyle(c.name);
                let mockupType = 'VISA';
                if (c.name.toLowerCase().includes('mastercard') || c.name.toLowerCase().includes('black') || c.name.toLowerCase().includes('ultravioleta')) {
                    mockupType = 'Mastercard';
                } else if (c.name.toLowerCase().includes('elo')) {
                    mockupType = 'Elo';
                } else if (c.name.toLowerCase().includes('amex') || c.name.toLowerCase().includes('express')) {
                    mockupType = 'American Express';
                }

                // Stable mock digits based on ID/Name
                const hashVal = getCardHash(c.id || c.name);
                const lastDigitsVal = String(hashVal % 10000).padStart(4, '0');
                const lastDigits = `•••• ${lastDigitsVal}`;

                const div = document.createElement('div');
                div.className = `credit-card-mockup ${styleInfo.className} ${activeCard && activeCard.id === c.id ? 'active' : ''}`;
                div.dataset.id = c.id;
                div.onclick = () => selectCard(c.id);

                if (!styleInfo.isPreset) {
                    div.setAttribute('style', styleInfo.style);
                    if (activeCard && activeCard.id === c.id) {
                        div.style.boxShadow = `0 0 25px ${styleInfo.glowColor}`;
                        div.style.borderColor = `hsla(${styleInfo.hue}, 80%, 65%, 0.7)`;
                    }
                }

                const fmtLimit = window.PATTY.formatMoney(c.limit, c.currency);

                div.innerHTML = `
                    <div class="card-header-mock">
                        <div class="card-name-mock">${window.PATTY.escapeHtml(c.name)}</div>
                        <div style="font-size:0.75rem; font-weight:700; opacity:0.8; letter-spacing:0.05em;">${mockupType}</div>
                    </div>
                    <div class="card-number-mock">${lastDigits}</div>
                    <div class="card-chip"></div>
                    <div class="card-footer-mock">
                        <div>
                            <div class="card-holder-mock" data-i18n="card_label">${text.t('card_label')}</div>
                            <div class="card-holder-name">${window.PATTY.escapeHtml(String(c.name).toUpperCase())}</div>
                        </div>
                        <div class="card-limit-mock">
                            <div class="card-limit-label" data-i18n="label_limit">${text.t('label_limit')}</div>
                            <div class="card-limit-value">${fmtLimit}</div>
                        </div>
                    </div>
                `;
                cardsContainer.appendChild(div);
            });
        }

        // Load specific bill details
        var billRequest = 0;
        async function loadBillDetails() {
            if (!activeCard) return true;

            // An answer applies only while it is the latest request for the card, month, year and bill type on screen.
            const request = ++billRequest;
            const isActiveFragment = window.PATTY.current();
            const card = activeCard;
            const cycleKey = () => `${monthSelect.value}-${yearSelect.value}-${selectedBillType}`;
            const requested = cycleKey();
            const isLatest = () => isActiveFragment() && request === billRequest && card === activeCard && requested === cycleKey();

            billLoading.classList.add('active');
            txLoading.classList.add('active');

            const refMonth = parseInt(monthSelect.value);
            const refYear = parseInt(yearSelect.value);
            
            const targetCycle = getBillCycleInfo(selectedBillType, refMonth, refYear);

            const params = new URLSearchParams({
                card: activeCard.name,
                month: targetCycle.month,
                year: targetCycle.year
            });

            try {
                const res = await fetch(`/api/bills?${params.toString()}`);
                
                let loaded;
                if (res.ok) {
                    loaded = await res.json();
                } else if (res.status === 404) {
                    // Fallback for not yet created/empty bill
                    const closeDay = activeCard.closingDay || 1;
                    const dueDay = activeCard.dueDay || 8;
                    const padMonth = String(targetCycle.month).padStart(2, '0');
                    
                    loaded = {
                        bill: {
                            id: null,
                            month: targetCycle.month,
                            year: targetCycle.year,
                            closeDate: `${targetCycle.year}-${padMonth}-${String(closeDay).padStart(2, '0')}`,
                            dueDate: `${targetCycle.year}-${padMonth}-${String(dueDay).padStart(2, '0')}`,
                            status: 'open'
                        },
                        cardName: activeCard.name,
                        transactions: [],
                        total: 0
                    };
                } else {
                    throw new Error(text.t('bill_connection_error'));
                }

                if (!isLatest()) return false;
                currentBill = loaded;
                renderBillSummary();
                renderTransactionsTable();
                return true;
            } catch (err) {
                console.error("Error loading bill details", err);
                if (isLatest()) window.PATTY.toast(text.t('toast_bill_error'), 'error');
                return false;
            } finally {
                if (isActiveFragment() && request === billRequest) {
                    billLoading.classList.remove('active');
                    txLoading.classList.remove('active');
                }
            }
        }

        // Render left summary panel
        function renderBillSummary() {
            if (!currentBill) return;

            const b = currentBill.bill || {};
            const status = b.status || 'open';
            const statusLabel = text.t(`status_${status}`);

            // Set badge status text & class
            billStatusBadge.className = `bill-status-badge ${status}`;
            billStatusBadge.innerHTML = `
                <i class="fa-solid ${status === 'paid' ? 'fa-circle-check' : (status === 'closed' ? 'fa-lock' : 'fa-lock-open')}"></i>
                <span>${statusLabel}</span>
            `;

            // Dates
            const fmtDate = (dStr) => {
                if (!dStr) return '-';
                const parts = dStr.split('-');
                return `${parts[2]}/${parts[1]}/${parts[0]}`;
            };
            billCloseDate.textContent = fmtDate(b.closeDate);
            billDueDate.textContent = fmtDate(b.dueDate);

            // Total Amount
            document.getElementById('bill-total-label').textContent = text.fill('bill_total_label', { currency: activeCard.currency });

            const fmtAmount = window.formatMoney(currentBill.total || 0, activeCard.currency);

            billTotalVal.textContent = fmtAmount;

            renderBillPayments(b);
            if (status === 'paid') clearUnfinishedPayment(payAttemptKey());

            // Handle actions visibility
            btnRevertPay.style.display = (b.payments || []).length > 0 || status === 'paid' ? 'flex' : 'none';
            btnPayBill.style.display = status === 'paid' ? 'none' : 'flex';
            refreshPayButton();
        }

        function renderBillPayments(b) {
            const paidAmount = b.paidAmount || 0;
            const hasPayment = paidAmount > 0;
            const format = (value) => window.formatMoney(value, activeCard.currency);
            document.getElementById('bill-paid-row').style.display = hasPayment ? 'flex' : 'none';
            document.getElementById('bill-remaining-row').style.display = hasPayment ? 'flex' : 'none';
            document.getElementById('bill-paid-val').textContent = hasPayment
                ? text.t('bill_paid_of').replace('{paid}', format(paidAmount)).replace('{total}', format(currentBill.total || 0))
                : '';
            document.getElementById('bill-remaining-val').textContent = hasPayment ? format(b.remaining || 0) : '';
        }

        // Toggle Table sorting
        function toggleSort(column) {
            if (sortColumn === column) {
                sortDirection = sortDirection === 'asc' ? 'desc' : 'asc';
            } else {
                sortColumn = column;
                sortDirection = 'asc';
            }
            updateSortHeaders();
            renderTransactionsTable();
        }
        function highlightSearch(input) {
            input.style.borderColor = 'var(--accent-primary)';
            input.style.background = 'rgba(255, 255, 255, 0.07)';
            input.style.boxShadow = '0 0 0 3px rgba(139, 92, 246, 0.15)';
        }
        function restoreSearch(input) {
            input.style.borderColor = 'rgba(255, 255, 255, 0.08)';
            input.style.background = 'rgba(255, 255, 255, 0.04)';
            input.style.boxShadow = 'none';
        }
        function handleTxSearch(value) {
            searchTerm = value.trim().toLowerCase();
            renderTransactionsTable();
        }
        var SORT_LABEL_KEYS = { date: 'col_date', description: 'col_desc', category: 'col_category', amount: 'col_value' };
        function updateSortHeaders() {
            const columns = ['date', 'description', 'category', 'amount'];
            columns.forEach(col => {
                const link = document.getElementById(`sort-link-${col}`);
                if (!link) return;
                
                if (sortColumn === col) {
                    link.className = 'sort-link active';
                    const label = text.t(SORT_LABEL_KEYS[col]);
                    link.innerHTML = `${label} ${sortDirection === 'asc' ? '▲' : '▼'}`;
                } else {
                    link.className = 'sort-link';
                    const label = text.t(SORT_LABEL_KEYS[col]);
                    link.innerHTML = label;
                }
            });
        }

        // Render transactions list
        // Render a single transaction item in the list
        // Toggle expand/collapse drawer for transaction notes
        function toggleTxExpand(event, el) {
            if (event.target.closest('button') || event.target.closest('.action-btn') || event.target.closest('a')) {
                return;
            }
            el.classList.toggle('expanded');
        }

        function chargeData(tx) {
            const escaped = (value) => window.PATTY.escapeHtml(String(value));
            return `data-id="${escaped(tx.id)}" data-description="${window.PATTY.escapeHtml(tx.description)}" data-date="${escaped(tx.date)}" data-amount="${escaped(tx.amount)}"`;
        }

        // An amount back from its attribute; a charge that came without one still has none.
        function amountOf(written) {
            if (written === 'null') return null;
            return written === 'undefined' ? undefined : Number(written);
        }

        // Render a single transaction item in the list
        function renderTxItem(tx, container, showDateInline) {
            const amtFormatted = window.formatMoney(tx.amount, tx.currency);

            const isIncome = tx.type === 'transfer' || tx.type === 'income';
            const amountClass = isIncome ? 'income' : 'expense';
            const amountPrefix = isIncome ? '+' : '-';

            // Get Category Colors & Icons
            const categoryMap = {
                'Bares e Restaurantes': { icon: 'fa-utensils', color: '#8b5cf6', bg: 'rgba(139, 92, 246, 0.1)', text: '#c084fc' },
                'Transporte': { icon: 'fa-car', color: '#3b82f6', bg: 'rgba(59, 130, 246, 0.1)', text: '#93c5fd' },
                'Compras': { icon: 'fa-bag-shopping', color: '#ec4899', bg: 'rgba(236, 72, 153, 0.1)', text: '#f9a8d4' },
                'Supermercado': { icon: 'fa-cart-shopping', color: '#f59e0b', bg: 'rgba(245, 158, 11, 0.1)', text: '#fcd34d' },
                'Educação': { icon: 'fa-graduation-cap', color: '#f97316', bg: 'rgba(249, 115, 22, 0.1)', text: '#fdba74' },
                'Moradia': { icon: 'fa-house', color: '#f43f5e', bg: 'rgba(244, 63, 94, 0.1)', text: '#fda4af' },
                'Lazer': { icon: 'fa-gamepad', color: '#84cc16', bg: 'rgba(132, 204, 22, 0.1)', text: '#bef264' },
                'Assinaturas': { icon: 'fa-rotate', color: '#06b6d4', bg: 'rgba(6, 182, 212, 0.1)', text: '#67e8f9' },
                'TV / Internet / Telefone': { icon: 'fa-wifi', color: '#10b981', bg: 'rgba(16, 185, 129, 0.1)', text: '#6ee7b7' },
                'Cuidados Pessoais': { icon: 'fa-heart', color: '#ec4899', bg: 'rgba(236, 72, 153, 0.1)', text: '#f9a8d4' },
                'Saúde': { icon: 'fa-stethoscope', color: '#ef4444', bg: 'rgba(239, 68, 68, 0.1)', text: '#fca5a5' },
                'Empréstimos p/ Terc': { icon: 'fa-hand-holding-dollar', color: '#64748b', bg: 'rgba(100, 116, 139, 0.1)', text: '#cbd5e1' }
            };

            let catName = tx.categoryName || text.t('cat_uncategorized');
            let colColors = categoryMap[catName] || { icon: 'fa-receipt', color: '#a855f7', bg: 'rgba(168, 85, 247, 0.1)', text: '#d8b4fe' };

            // Special overrides for payments
            if (isIncome) {
                catName = text.t('cat_payment');
                colColors = { icon: 'fa-credit-card', color: '#10b981', bg: 'rgba(16, 185, 129, 0.1)', text: '#6ee7b7' };
            }

            const isPaid = currentBill.bill && currentBill.bill.status === 'paid';
            const actionButtons = isPaid 
                ? `<span style="font-size:0.75rem; color:var(--text-dark); font-style:italic; min-width: 80px; text-align: center;">${text.t('bill_paid_notice')}</span>`
                : `
                    <div class="tx-item-actions">
                        ${tx.status === 'pending' ? `
                        <button class="action-btn btn-confirm-icon" title="${text.t('action_confirm')}" data-action="confirm-tx" ${chargeData(tx)}>
                            <i class="fa-solid fa-check"></i>
                        </button>
                        ` : ''}
                        <button class="action-btn btn-change-icon" title="${text.t('tx_move_bill')}" data-action="move-tx" ${chargeData(tx)}>
                            <i class="fa-solid fa-calendar-days"></i>
                        </button>
                        <button class="action-btn btn-delete-icon" title="${text.t('action_delete')}" data-action="delete-tx" data-id="${window.PATTY.escapeHtml(String(tx.id))}" data-description="${window.PATTY.escapeHtml(tx.description)}">
                            <i class="fa-solid fa-trash-can"></i>
                        </button>
                    </div>
                `;

            const txItem = document.createElement('div');
            if (tx.note) {
                txItem.className = 'tx-list-item has-note';
                txItem.addEventListener('click', (event) => toggleTxExpand(event, txItem));
            } else {
                txItem.className = 'tx-list-item';
            }

            // Compile tags HTML
            const tagsHtml = tx.tags && tx.tags.length > 0 
                ? `<div style="display:flex; gap: 4px; flex-wrap:wrap; margin-top: 2px;">
                    ${tx.tags.map(tag => `<span class="badge-cat" style="font-size:0.65rem; padding:0.5px 3px; border-radius:3px; color:#c084fc; border-color:rgba(192, 132, 252, 0.2); background:rgba(192, 132, 252, 0.05);"><i class="fa-solid fa-tag" style="font-size:0.55rem;"></i> ${window.PATTY.escapeHtml(tag)}</span>`).join('')}
                   </div>` 
                : '';

            // Formatting inline date if shown flat
            let inlineDateHtml = '';
            if (showDateInline) {
                const dateObj = new Date(tx.date + 'T12:00:00');
                const day = String(dateObj.getDate()).padStart(2, '0');
                const month = String(dateObj.getMonth() + 1).padStart(2, '0');
                inlineDateHtml = `<span style="font-size: 0.75rem; color: var(--text-muted); font-weight: 500;">• ${day}/${month}</span>`;
            }

            txItem.innerHTML = `
                <div class="tx-item-row-content">
                    <div class="tx-item-left">
                        <div class="tx-item-icon" style="background: ${colColors.bg}; border-color: rgba(255, 255, 255, 0.05); color: ${colColors.color};">
                            <i class="fa-solid ${colColors.icon}"></i>
                        </div>
                        <div class="tx-item-details">
                            <span class="tx-item-desc">${window.PATTY.escapeHtml(tx.description)}</span>
                            <div class="tx-item-meta">
                                ${tagsHtml}
                            </div>
                        </div>
                    </div>
                    <!-- Category badge in the middle to prevent tag/category confusion -->
                    <div class="tx-item-category-middle" style="width: 155px; flex-shrink: 0; text-align: left; display: flex; align-items: center; gap: 6px;">
                        <span class="badge-cat" style="background: ${colColors.bg}; border-color: ${colColors.bg}; color: ${colColors.text}; font-size: 0.7rem; font-weight: 500; padding: 1px 6px;">
                            ${window.PATTY.escapeHtml(catName)}
                        </span>
                        ${inlineDateHtml}
                    </div>
                    <div class="tx-item-right">
                        <span class="tx-item-amount ${amountClass}">${amountPrefix} ${amtFormatted}</span>
                        ${actionButtons}
                        ${tx.note ? `<i class="fa-solid fa-chevron-down tx-expand-chevron" style="font-size: 0.75rem; color: var(--text-muted); transition: transform 0.2s ease; margin-left: 0.25rem;"></i>` : ''}
                    </div>
                </div>
                ${tx.note ? `
                <div class="tx-item-drawer">
                    <div class="tx-item-drawer-inner">
                        <i class="fa-solid fa-comment-dots" style="color: var(--accent-primary); margin-right: 8px; margin-top: 2px;"></i>
                        <span>${window.PATTY.escapeHtml(tx.note)}</span>
                    </div>
                </div>
                ` : ''}
            `;
            container.appendChild(txItem);
        }

        function renderTransactionsTable() {
            updateSortHeaders();
            txListContainer.innerHTML = '';
            
            const txs = currentBill ? currentBill.transactions || [] : [];

            // Apply search filter
            let filteredTxs = [...txs];
            if (searchTerm) {
                filteredTxs = filteredTxs.filter(tx => {
                    const descMatch = tx.description.toLowerCase().includes(searchTerm);
                    // Special override for payment category name
                    const isIncome = tx.type === 'transfer' || tx.type === 'income';
                    const catName = (isIncome ? text.t('cat_payment') : (tx.categoryName || text.t('cat_uncategorized'))).toLowerCase();
                    const catMatch = catName.includes(searchTerm);
                    const noteMatch = tx.note ? tx.note.toLowerCase().includes(searchTerm) : false;
                    const tagsMatch = tx.tags ? tx.tags.some(tag => tag.toLowerCase().includes(searchTerm)) : false;
                    return descMatch || catMatch || noteMatch || tagsMatch;
                });
            }

            if (filteredTxs.length === 0) {
                noTxMsg.style.display = 'block';
                noTxMsg.innerHTML = searchTerm 
                    ? `<i class="fa-solid fa-magnifying-glass"></i> ${window.PATTY.escapeHtml(text.fill('no_search_results', { term: searchTerm }))}`
                    : `<i class="fa-regular fa-folder-open"></i> ${text.t('no_bill_transactions')}`;
                document.getElementById('bill-txs-list').style.display = 'none';
                return;
            }

            noTxMsg.style.display = 'none';
            document.getElementById('bill-txs-list').style.display = 'flex';

            // Sorting logic
            const sortedTxs = [...filteredTxs];
            sortedTxs.sort((a, b) => {
                let valA, valB;

                if (sortColumn === 'date') {
                    valA = a.date;
                    valB = b.date;
                } else if (sortColumn === 'description') {
                    valA = a.description.toLowerCase();
                    valB = b.description.toLowerCase();
                } else if (sortColumn === 'category') {
                    valA = (a.categoryName || text.t('cat_uncategorized')).toLowerCase();
                    valB = (b.categoryName || text.t('cat_uncategorized')).toLowerCase();
                } else if (sortColumn === 'amount') {
                    valA = a.amount;
                    valB = b.amount;
                }

                if (valA < valB) return sortDirection === 'asc' ? -1 : 1;
                if (valA > valB) return sortDirection === 'asc' ? 1 : -1;

                if (sortColumn !== 'date') {
                    return a.date.localeCompare(b.date);
                }
                return 0;
            });

            if (sortColumn === 'date') {
                // Grouping by Date
                const groups = {};
                sortedTxs.forEach(t => {
                    const dateKey = t.date;
                    if (!groups[dateKey]) {
                        groups[dateKey] = {
                            dateStr: dateKey,
                            txs: [],
                            total: 0
                        };
                    }
                    groups[dateKey].txs.push(t);
                    // Deduct payments from the totalizer, add purchases
                    const isIncome = t.type === 'transfer' || t.type === 'income';
                    if (isIncome) {
                        groups[dateKey].total -= t.amount;
                    } else {
                        groups[dateKey].total += t.amount;
                    }
                });

                // Sort day groups by date (respecting sortDirection)
                const sortedGroupKeys = Object.keys(groups).sort((a, b) => {
                    return sortDirection === 'asc' ? a.localeCompare(b) : b.localeCompare(a);
                });

                sortedGroupKeys.forEach(dateKey => {
                    const group = groups[dateKey];
                    
                    // Formats for group header
                    const dateObj = new Date(dateKey + 'T12:00:00');
                    const formattedDate = dateObj.toLocaleDateString(window.PATTY.locale, { weekday: 'long', day: 'numeric', month: 'long' });
                    const capitalizedDate = formattedDate.charAt(0).toUpperCase() + formattedDate.slice(1);
                    
                    const count = group.txs.length;
                    const groupTotalStr = window.formatMoney(group.total, activeCard?.currency ?? window.DEFAULT_CURRENCY);

                    // Create day group element
                    const dayGroupDiv = document.createElement('div');
                    dayGroupDiv.className = 'day-group';
                    
                    dayGroupDiv.innerHTML = `
                        <div class="day-group-header">
                            <span class="day-group-date"><i class="fa-solid fa-calendar-day"></i> ${capitalizedDate}</span>
                            <span class="day-group-summary">${text.fill(count === 1 ? 'tx_count_one' : 'tx_count_many', { count })} • <span class="day-group-sum-val">${groupTotalStr}</span></span>
                        </div>
                        <div class="day-group-items" id="items-${dateKey}"></div>
                    `;
                    txListContainer.appendChild(dayGroupDiv);

                    const itemsContainer = document.getElementById(`items-${dateKey}`);

                    // Render transactions for this day group
                    group.txs.forEach(t => {
                        renderTxItem(t, itemsContainer, false);
                    });
                });
            } else {
                // Flat list rendering for global sorting (without day groups)
                const flatGroupDiv = document.createElement('div');
                flatGroupDiv.className = 'day-group-items';
                txListContainer.appendChild(flatGroupDiv);

                sortedTxs.forEach(t => {
                    renderTxItem(t, flatGroupDiv, true);
                });
            }
        }

        // One token per purchase attempt. A form opened fresh mints one; an attempt whose reply never came back is kept
        // per card (token and submitted values) and reopened with the same token, so resending it cannot duplicate it.
        var purchaseToken = '';
        // The card the form was opened for: a live refresh may make another card the active one before it is submitted.
        var purchaseTarget = null;
        var PURCHASE_ATTEMPTS_KEY = 'patty.cards.purchaseAttempts';
        var PURCHASE_FIELDS = {
            description: 'add-desc',
            amount: 'add-amount',
            date: 'add-date',
            category: 'add-category',
            billCycle: 'add-bill-cycle',
            note: 'add-note',
            tags: 'add-tags'
        };
        var purchaseSession = (window.pattyCardsPurchase = window.pattyCardsPurchase || { attempts: {}, storageFailed: false, inFlight: {} });

        function readPurchaseAttempts() {
            if (purchaseSession.storageFailed) return purchaseSession.attempts;
            try {
                return JSON.parse(sessionStorage.getItem(PURCHASE_ATTEMPTS_KEY) || '{}') || {};
            } catch {
                purchaseSession.storageFailed = true;
                return purchaseSession.attempts;
            }
        }

        function writePurchaseAttempts(attempts) {
            purchaseSession.attempts = attempts;
            try {
                sessionStorage.setItem(PURCHASE_ATTEMPTS_KEY, JSON.stringify(attempts));
            } catch {
                purchaseSession.storageFailed = true;
            }
        }

        function saveUnfinishedPurchase(cardId, attempt) {
            writePurchaseAttempts({ ...readPurchaseAttempts(), [cardId]: attempt });
        }

        // Only the attempt's own token clears it: a late reply never clears a newer attempt of the card.
        function clearUnfinishedPurchase(cardId, token) {
            const { [cardId]: settled, ...others } = readPurchaseAttempts();
            if (settled && settled.token !== token) return;
            writePurchaseAttempts(others);
        }

        // While an attempt is kept the form is read-only: a changed value would be another purchase, not a resend.
        function showRetainedPurchase(visible, billCycle) {
            Object.values(PURCHASE_FIELDS).forEach((id) => {
                document.getElementById(id).disabled = visible;
            });
            const display = visible ? '' : 'none';
            const note = document.getElementById('add-tx-retained');
            if (visible) note.textContent = text.fill('purchase_attempt_kept', { bill: billLabelOf(billCycle) });
            note.style.display = display;
            document.getElementById('btn-new-purchase').style.display = display;
        }

        // "August 2026" for a pinned cycle "8_2026".
        function billLabelOf(billCycle) {
            const [month, year] = String(billCycle).split('_').map(Number);
            return `${monthLabel(month)} ${year}`;
        }

        function restorePurchaseValues(values) {
            Object.keys(PURCHASE_FIELDS).forEach((name) => {
                document.getElementById(PURCHASE_FIELDS[name]).value = values[name] ?? '';
            });
        }

        // A kept attempt's cycle (a "month_year" value) joins the options when the month on screen has moved away from it.
        function billCycleOptions(refMonth, refYear, keptCycle) {
            const around = [
                getBillCycleInfo('past', refMonth, refYear),
                { month: refMonth, year: refYear },
                getBillCycleInfo('future', refMonth, refYear)
            ];
            const [keptMonth, keptYear] = String(keptCycle || '').split('_').map(Number);
            const missing = keptMonth && keptYear && !around.some((cy) => cy.month === keptMonth && cy.year === keptYear);
            return missing ? [{ month: keptMonth, year: keptYear }, ...around] : around;
        }

        function populateBillCycles(refMonth, refYear, keptCycle) {
            const cycleSelect = document.getElementById('add-bill-cycle');
            cycleSelect.innerHTML = `<option value="auto" data-i18n="bill_cycle_auto">${text.t('bill_cycle_auto')}</option>`;
            billCycleOptions(refMonth, refYear, keptCycle).forEach(cy => {
                const opt = document.createElement('option');
                opt.value = `${cy.month}_${cy.year}`;
                opt.textContent = `${monthLabel(cy.month)} ${cy.year}`;
                if (cy.month === refMonth && cy.year === refYear) {
                    opt.selected = true; // Default target
                }
                cycleSelect.appendChild(opt);
            });
        }

        // A fresh form: empty values, the default date and bill, a new token.
        function resetPurchaseForm(refMonth, refYear, keptCycle) {
            purchaseToken = newAttemptToken();
            document.getElementById('form-add-tx').reset();
            document.getElementById('add-date').value = `${refYear}-${String(refMonth).padStart(2, '0')}-01`;
            populateBillCycles(refMonth, refYear, keptCycle);
            showRetainedPurchase(false);
        }

        // Open modal to Add transaction
        function openAddTxModal() {
            if (!activeCard) return;
            purchaseTarget = { id: activeCard.id, name: activeCard.name, currency: activeCard.currency };
            const refMonth = parseInt(monthSelect.value);
            const refYear = parseInt(yearSelect.value);
            const kept = readPurchaseAttempts()[purchaseTarget.id];
            resetPurchaseForm(refMonth, refYear, kept && kept.values.billCycle);
            if (kept) {
                purchaseToken = kept.token;
                restorePurchaseValues(kept.values);
                showRetainedPurchase(true, kept.values.billCycle);
            }
            applyCurrencyPrecision(['add-amount'], purchaseTarget.currency ?? window.DEFAULT_CURRENCY);
            openModal('modal-add-tx');
        }

        // The explicit way out of a kept attempt: forget it and start an empty form with a new token.
        function startNewPurchase() {
            if (!purchaseTarget) return;
            clearUnfinishedPurchase(purchaseTarget.id, purchaseToken);
            resetPurchaseForm(parseInt(monthSelect.value), parseInt(yearSelect.value));
            applyCurrencyPrecision(['add-amount'], purchaseTarget.currency ?? window.DEFAULT_CURRENCY);
        }

        const CODE = window.PATTY.errorCode;
        const JSON_HEADERS = { 'Content-Type': 'application/json' };
        const namesOf = (candidates) =>
            Array.isArray(candidates) ? candidates.filter((name) => typeof name === 'string').join(', ') : '';
        const wordsOf = (key, values) => (error) => text.fill(key, values(error));
        const lookupWords = (key) => wordsOf(key, (error) => ({ query: error.query, candidates: namesOf(error.candidates) }));
        const noValues = () => ({});

        const REFUSALS = {
            [CODE.duplicateName]: wordsOf('error_duplicate_card', (error) => ({ name: error.name })),
            [CODE.unknownCard]: lookupWords('error_unknown_card'),
            [CODE.ambiguousCard]: lookupWords('error_ambiguous_card'),
            [CODE.unknownAccount]: lookupWords('error_unknown_account'),
            [CODE.ambiguousAccount]: lookupWords('error_ambiguous_account'),
            [CODE.unknownCategory]: lookupWords('error_unknown_category'),
            [CODE.ambiguousCategory]: lookupWords('error_ambiguous_category'),
            [CODE.categoryKindMismatch]: wordsOf('error_category_kind_mismatch', (error) => ({ category: error.categoryName })),
            [CODE.unknownBill]: wordsOf('error_unknown_bill', (error) => ({ card: error.card, month: error.month, year: error.year })),
            [CODE.unknownTransaction]: wordsOf('error_unknown_transaction', noValues),
            [CODE.conflict]: wordsOf('error_conflict', noValues)
        };

        // Only a reply that says nothing was recorded settles a purchase attempt: a success, or a refusal that the same
        // request would meet again. No reply, a server error, a conflict or any other code leaves it unknown, and so
        // does a validation that carries a hint: it is fixed by another operation (a paid bill needs its payment
        // reverted), so it depends on state and a resend may have been recorded before it.
        const SETTLING_PURCHASE_CODES = new Set([CODE.duplicateName, CODE.categoryKindMismatch]);
        const SETTLING_CODE_PREFIXES = ['unknown_', 'ambiguous_'];
        const isStateDependentValidation = (error) => error.code === CODE.validation && Object.hasOwn(error, 'hint');
        const FIRST_SERVER_ERROR = 500;
        const UNSETTLING_CLIENT_STATUSES = new Set([409, 429]);
        const settlesByCode = (error) =>
            error.code === CODE.validation
                ? !isStateDependentValidation(error)
                : SETTLING_PURCHASE_CODES.has(error.code) ||
                  (typeof error.code === 'string' && SETTLING_CODE_PREFIXES.some((prefix) => error.code.startsWith(prefix)));
        // The status decides first, whatever the body says: a server error, a conflict and a throttle leave it unknown.
        const settlesPurchase = (status, error) =>
            Number.isInteger(status) &&
            status < FIRST_SERVER_ERROR &&
            !UNSETTLING_CLIENT_STATUSES.has(status) &&
            settlesByCode(error);

        const refusalText = (res, fallbackKey) =>
            window.PATTY.refusal(res, { words: REFUSALS, fallback: text.t(fallbackKey) });

        function readPurchaseValues() {
            return Object.fromEntries(
                Object.keys(PURCHASE_FIELDS).map((name) => [name, document.getElementById(PURCHASE_FIELDS[name]).value])
            );
        }

        var BILL_CYCLE_AUTO = 'auto';
        var LAST_MONTH = 12;

        // The cycle the server gives a purchase on that date (a purchase from the closing day on is in the next
        // month's bill): fixed at the first send, so a changed closing day cannot move a resend to another bill.
        function pinBillCycle(values, closingDay) {
            if (values.billCycle !== BILL_CYCLE_AUTO || !Number.isInteger(closingDay)) return values;
            const [year, month, day] = values.date.split('-').map(Number);
            const next = month === LAST_MONTH ? { month: 1, year: year + 1 } : { month: month + 1, year };
            const cycle = day >= closingDay ? next : { month, year };
            return { ...values, billCycle: `${cycle.month}_${cycle.year}` };
        }

        // The request of an attempt, built from its saved values and token only.
        function purchasePayload(values, token, cardName) {
            const tags = values.tags.split(',').map(t => t.trim()).filter(t => t.length > 0);
            const payload = {
                description: values.description,
                amount: parseFloat(values.amount),
                type: 'expense',
                date: values.date,
                card: cardName,
                category: values.category,
                discriminator: token
            };
            if (values.note.trim()) payload.note = values.note;
            if (tags.length > 0) payload.tags = tags;
            if (values.billCycle !== BILL_CYCLE_AUTO) {
                const [month, year] = values.billCycle.split('_');
                payload.billMonth = parseInt(month);
                payload.billYear = parseInt(year);
            }
            return payload;
        }

        // The card as loaded now: the server keys a purchase by card id, so a send uses the name and closing day the
        // card has now (a live refresh may have changed them since the form opened). A card that is gone is null: it
        // has no name to send, and another card may have taken it.
        function currentCard(target) {
            return creditCards.find((card) => card.id === target.id) || null;
        }

        function dropVanishedCardPurchase(target) {
            clearUnfinishedPurchase(target.id, purchaseToken);
            closeModal('modal-add-tx');
            window.PATTY.toast(text.t('toast_purchase_card_gone'), 'error');
        }

        // Reads the refusal once: its code decides whether the attempt is over, and its words become the message.
        async function refuseAttempt(res, cardId, token) {
            const body = await Promise.resolve(res.json()).catch(() => ({}));
            const error = (body && body.error) || {};
            if (settlesPurchase(res.status, error)) clearUnfinishedPurchase(cardId, token);
            return refusalText({ json: () => Promise.resolve(body) }, 'purchase_create_fallback');
        }

        // Add Transaction submit
        async function handleAddTxSubmit(e) {
            e.preventDefault();
            const target = purchaseTarget;
            if (!target) return;

            const cardId = target.id;
            const token = purchaseToken;
            const card = currentCard(target);
            if (card === null) return dropVanishedCardPurchase(target);
            if (purchaseSession.inFlight[cardId]) return;
            const kept = readPurchaseAttempts()[cardId];
            const resend = kept && kept.token === token;
            const values = resend ? kept.values : pinBillCycle(readPurchaseValues(), card.closingDay);
            const payload = purchasePayload(values, token, card.name);
            const desc = values.description;

            saveUnfinishedPurchase(cardId, { token, values });
            purchaseSession.inFlight[cardId] = true;
            closeModal('modal-add-tx');
            txLoading.classList.add('active');
            billLoading.classList.add('active');

            const isActiveFragment = window.PATTY.current();
            try {
                const res = await fetch('/api/credit-cards/purchases', {
                    method: 'POST',
                    headers: JSON_HEADERS,
                    body: JSON.stringify(payload)
                });

                if (res.ok) clearUnfinishedPurchase(cardId, token);
                else throw new Error(await refuseAttempt(res, cardId, token));

                const answer = await res.json().catch(() => ({}));
                const toastKey = answer && answer.created === false ? 'toast_purchase_replayed' : 'toast_purchase_added';
                window.PATTY.toast(text.fill(toastKey, { description: desc }), 'success');
                if (isActiveFragment()) await loadBillDetails();
            } catch (err) {
                console.error("Add transaction error", err);
                window.PATTY.toast(text.fill('toast_purchase_error', { message: err.message }), 'error');
            } finally {
                delete purchaseSession.inFlight[cardId];
                if (isActiveFragment()) {
                    txLoading.classList.remove('active');
                    billLoading.classList.remove('active');
                }
            }
        }

        // Amount inputs accept the currency's own precision (a BTC limit of 0.05, a USDC one of
        // 1.000001), not a fiat cent.
        function applyCurrencyPrecision(inputIds, code) {
            const decimals = ((window.__appCurrencies || {})[code] || {}).decimals ?? 2;
            const step = (10 ** -decimals).toFixed(decimals);
            inputIds.forEach(id => {
                const input = document.getElementById(id);
                input.step = step;
                input.min = step;
            });
        }

        // Fills a currency <select> from the shell's currency metadata (sorted by code, with its
        // symbol) and preselects `selected`; a code the metadata lacks is still offered so a card
        // never shows a currency other than its own.
        function fillCurrencyOptions(selectId, selected) {
            const meta = window.__appCurrencies || {};
            const codes = Array.from(new Set([...Object.keys(meta), selected])).sort();
            const select = document.getElementById(selectId);
            select.innerHTML = codes.map(code => {
                const label = meta[code] ? `${code} (${meta[code].symbol})` : code;
                return `<option value="${window.PATTY.escapeHtml(code)}">${window.PATTY.escapeHtml(label)}</option>`;
            }).join('');
            select.value = selected;
            applyCurrencyPrecision(
                selectId === 'card-add-currency' ? ['card-add-limit'] : ['card-edit-limit'],
                selected,
            );
        }

        // Open modal to Add credit card
        function openAddCardModal() {
            // Reset form
            document.getElementById('form-add-card').reset();
            
            // Populate payment account select
            const payAccSelect = document.getElementById('card-add-payment-account');
            payAccSelect.innerHTML = `<option value="" data-i18n="select_placeholder">${text.t('select_placeholder')}</option>`;
            payAccSelect.style.color = 'var(--text-muted)';
            const filteredAccounts = accounts.filter(acc => acc.type === 'checking' || acc.type === 'savings');
            filteredAccounts.forEach(acc => {
                const opt = document.createElement('option');
                opt.value = acc.name;
                opt.textContent = acc.name;
                opt.style.color = 'var(--text-main)'; // Reset color inside options
                payAccSelect.appendChild(opt);
            });
            
            // Change color dynamically when selected
            payAccSelect.onchange = () => {
                if (payAccSelect.value === '') {
                    payAccSelect.style.color = 'var(--text-muted)';
                } else {
                    payAccSelect.style.color = 'var(--text-main)';
                }
            };
            
            // Default select values
            fillCurrencyOptions('card-add-currency', window.DEFAULT_CURRENCY);
            document.getElementById('card-add-closing-day').value = 5;
            document.getElementById('card-add-due-day').value = 15;
            
            // Trigger preview render
            updateCardPreview();
            
            openModal('modal-add-card');
        }

        // Update Card design Live Preview
        function updateCardPreview() {
            const nameInput = document.getElementById('card-add-name');
            const limitInput = document.getElementById('card-add-limit');
            
            const name = nameInput.value || text.t('label_card_name');
            const limitVal = parseFloat(limitInput.value);
            const currency = document.getElementById('card-add-currency').value || window.DEFAULT_CURRENCY;
            applyCurrencyPrecision(['card-add-limit'], currency);
            
            // Determine card brand logo
            let brand = 'VISA';
            const lowerName = name.toLowerCase();
            if (lowerName.includes('mastercard') || lowerName.includes('black') || lowerName.includes('ultravioleta')) {
                brand = 'Mastercard';
            } else if (lowerName.includes('elo')) {
                brand = 'Elo';
            } else if (lowerName.includes('amex') || lowerName.includes('express')) {
                brand = 'American Express';
            }
            
            // Stable card number mock digits from name hash
            const hash = getCardHash(name);
            const lastDigitsVal = String(hash % 10000).padStart(4, '0');
            
            // Get style info
            const styleInfo = getCardStyle(name);
            const previewEl = document.getElementById('card-preview-element');
            if (!previewEl) return;
            
            // Reset classes and styles
            previewEl.className = `credit-card-mockup ${styleInfo.className} active`; // Always active/glowing in preview!
            previewEl.style.cssText = 'pointer-events: none; width: 320px; height: 190px; margin: 0;';
            
            if (!styleInfo.isPreset) {
                previewEl.setAttribute('style', `pointer-events: none; width: 320px; height: 190px; margin: 0; ${styleInfo.style}`);
                previewEl.style.boxShadow = `0 0 25px ${styleInfo.glowColor}`;
                previewEl.style.borderColor = `hsla(${styleInfo.hue}, 80%, 65%, 0.7)`;
            } else {
                // Preset styling glows
                if (styleInfo.className === 'personnalite-black') {
                    previewEl.style.borderColor = '#d4af37';
                    previewEl.style.boxShadow = '0 0 25px rgba(212, 175, 55, 0.35)';
                } else if (styleInfo.className === 'personnalite-infinite') {
                    previewEl.style.borderColor = '#00c8ff';
                    previewEl.style.boxShadow = '0 0 25px rgba(0, 200, 255, 0.35)';
                } else if (styleInfo.className === 'ultravioleta-black') {
                    previewEl.style.borderColor = '#a855f7';
                    previewEl.style.boxShadow = '0 0 25px rgba(168, 85, 247, 0.35)';
                }
            }
            
            const fmtLimit = window.PATTY.formatMoney(limitVal, currency);
            
            previewEl.innerHTML = `
                <div class="card-header-mock">
                    <div class="card-name-mock">${window.PATTY.escapeHtml(name)}</div>
                    <div style="font-size:0.75rem; font-weight:700; opacity:0.8; letter-spacing:0.05em;">${brand}</div>
                </div>
                <div class="card-number-mock">•••• ${lastDigitsVal}</div>
                <div class="card-chip"></div>
                <div class="card-footer-mock">
                    <div>
                        <div class="card-holder-mock" data-i18n="card_label">${text.t('card_label')}</div>
                        <div class="card-holder-name">${window.PATTY.escapeHtml(String(name).toUpperCase())}</div>
                    </div>
                    <div class="card-limit-mock">
                        <div class="card-limit-label" data-i18n="label_limit">${text.t('label_limit')}</div>
                        <div class="card-limit-value">${fmtLimit}</div>
                    </div>
                </div>
            `;
        }

        // Add Credit Card submit
        async function handleAddCardSubmit(e) {
            e.preventDefault();
            
            const name = document.getElementById('card-add-name').value;
            const limit = parseFloat(document.getElementById('card-add-limit').value);
            const closing = parseInt(document.getElementById('card-add-closing-day').value);
            const due = parseInt(document.getElementById('card-add-due-day').value);
            const currency = document.getElementById('card-add-currency').value;
            const payAcc = document.getElementById('card-add-payment-account').value;
            
            const payload = {
                name: name,
                closingDay: closing,
                dueDay: due,
                currency: currency
            };

            if (Number.isFinite(limit)) {
                payload.limit = limit;
            }
            if (payAcc) {
                payload.paymentAccount = payAcc;
            }
            
            closeModal('modal-add-card');
            billLoading.classList.add('active');
            
            const isActiveFragment = window.PATTY.current();
            try {
                const res = await fetch('/api/credit-cards', {
                    method: 'POST',
                    headers: JSON_HEADERS,
                    body: JSON.stringify(payload)
                });
                
                if (!res.ok) throw new Error(await refusalText(res, 'card_create_fallback'));
                
                window.PATTY.toast(text.fill('toast_card_created', { name }), 'success');
                
                // Reload cards and select the new one!
                const freshCardsRes = await fetch('/api/credit-cards');
                const freshCards = freshCardsRes.ok ? await freshCardsRes.json() : null;
                if (freshCards && isActiveFragment()) {
                    creditCards = freshCards;
                    renderCardsCarousel();
                    // Find the newly created card and select it
                    const newCardObj = creditCards.find(c => c.name === name);
                    if (newCardObj) {
                        selectCard(newCardObj.id);
                    }
                }
            } catch (err) {
                console.error("Create credit card error", err);
                window.PATTY.toast(text.fill('toast_card_create_error', { message: err.message }), 'error');
            } finally {
                if (isActiveFragment()) {
                    billLoading.classList.remove('active');
                }
            }
        }

        // Open modal to Edit credit card
        function openEditCardModal() {
            if (!activeCard) return;

            // Populate form fields with selected card details
            document.getElementById('card-edit-name').value = activeCard.name;
            document.getElementById('card-edit-limit').value = activeCard.limit ?? '';
            document.getElementById('card-edit-closing-day').value = activeCard.closingDay;
            document.getElementById('card-edit-due-day').value = activeCard.dueDay;
            fillCurrencyOptions('card-edit-currency', activeCard.currency);

            // Populate payment account select
            const payAccSelect = document.getElementById('card-edit-payment-account');
            payAccSelect.innerHTML = `<option value="" data-i18n="select_placeholder">${text.t('select_placeholder')}</option>`;
            payAccSelect.style.color = 'var(--text-muted)';
            
            // Filter accounts of same currency
            const filteredAccounts = accounts.filter(acc => (acc.type === 'checking' || acc.type === 'savings') && acc.currency === activeCard.currency);
            filteredAccounts.forEach(acc => {
                const opt = document.createElement('option');
                opt.value = acc.name;
                opt.textContent = acc.name;
                opt.style.color = 'var(--text-main)'; // Reset color inside options
                if (activeCard.paymentAccountId === acc.id || activeCard.paymentAccountName === acc.name) {
                    opt.selected = true;
                    payAccSelect.style.color = 'var(--text-main)';
                }
                payAccSelect.appendChild(opt);
            });

            // Change color dynamically when selected
            payAccSelect.onchange = () => {
                if (payAccSelect.value === '') {
                    payAccSelect.style.color = 'var(--text-muted)';
                } else {
                    payAccSelect.style.color = 'var(--text-main)';
                }
            };

            // Trigger preview render
            updateCardEditPreview();

            openModal('modal-edit-card');
        }

        // Update Card design Live Preview (Edit Modal)
        function updateCardEditPreview() {
            const nameInput = document.getElementById('card-edit-name');
            const limitInput = document.getElementById('card-edit-limit');
            
            const name = nameInput.value || text.t('label_card_name');
            const limitVal = parseFloat(limitInput.value);
            const currency = document.getElementById('card-edit-currency').value || window.DEFAULT_CURRENCY;
            
            // Determine card brand logo
            let brand = 'VISA';
            const lowerName = name.toLowerCase();
            if (lowerName.includes('mastercard') || lowerName.includes('black') || lowerName.includes('ultravioleta')) {
                brand = 'Mastercard';
            } else if (lowerName.includes('elo')) {
                brand = 'Elo';
            } else if (lowerName.includes('amex') || lowerName.includes('express')) {
                brand = 'American Express';
            }
            
            // Stable card number mock digits from name hash
            const hash = getCardHash(name);
            const lastDigitsVal = String(hash % 10000).padStart(4, '0');
            
            // Get style info
            const styleInfo = getCardStyle(name);
            const previewEl = document.getElementById('card-edit-preview-element');
            if (!previewEl) return;
            
            // Reset classes and styles
            previewEl.className = `credit-card-mockup ${styleInfo.className} active`; // Always active/glowing in preview!
            previewEl.style.cssText = 'pointer-events: none; width: 320px; height: 190px; margin: 0;';
            
            if (!styleInfo.isPreset) {
                previewEl.setAttribute('style', `pointer-events: none; width: 320px; height: 190px; margin: 0; ${styleInfo.style}`);
                previewEl.style.boxShadow = `0 0 25px ${styleInfo.glowColor}`;
                previewEl.style.borderColor = `hsla(${styleInfo.hue}, 80%, 65%, 0.7)`;
            } else {
                // Preset styling glows
                if (styleInfo.className === 'personnalite-black') {
                    previewEl.style.borderColor = '#d4af37';
                    previewEl.style.boxShadow = '0 0 25px rgba(212, 175, 55, 0.35)';
                } else if (styleInfo.className === 'personnalite-infinite') {
                    previewEl.style.borderColor = '#00c8ff';
                    previewEl.style.boxShadow = '0 0 25px rgba(0, 200, 255, 0.35)';
                } else if (styleInfo.className === 'ultravioleta-black') {
                    previewEl.style.borderColor = '#a855f7';
                    previewEl.style.boxShadow = '0 0 25px rgba(168, 85, 247, 0.35)';
                }
            }
            
            const fmtLimit = window.PATTY.formatMoney(limitVal, currency);
            
            previewEl.innerHTML = `
                <div class="card-header-mock">
                    <div class="card-name-mock">${window.PATTY.escapeHtml(name)}</div>
                    <div style="font-size:0.75rem; font-weight:700; opacity:0.8; letter-spacing:0.05em;">${brand}</div>
                </div>
                <div class="card-number-mock">•••• ${lastDigitsVal}</div>
                <div class="card-chip"></div>
                <div class="card-footer-mock">
                    <div>
                        <div class="card-holder-mock" data-i18n="card_label">${text.t('card_label')}</div>
                        <div class="card-holder-name">${window.PATTY.escapeHtml(String(name).toUpperCase())}</div>
                    </div>
                    <div class="card-limit-mock">
                        <div class="card-limit-label" data-i18n="label_limit">${text.t('label_limit')}</div>
                        <div class="card-limit-value">${fmtLimit}</div>
                    </div>
                </div>
            `;
        }

        // Edit Credit Card submit
        async function handleEditCardSubmit(e) {
            e.preventDefault();
            if (!activeCard) return;

            const name = document.getElementById('card-edit-name').value;
            const limit = parseFloat(document.getElementById('card-edit-limit').value);
            const closing = parseInt(document.getElementById('card-edit-closing-day').value);
            const due = parseInt(document.getElementById('card-edit-due-day').value);
            const payAcc = document.getElementById('card-edit-payment-account').value;

            const payload = {
                closingDay: closing,
                dueDay: due
            };

            if (Number.isFinite(limit)) {
                payload.limit = limit;
            } else if (activeCard.limit != null) {
                window.PATTY.toast(text.t('toast_limit_cannot_clear'), 'error');
                return;
            }
            if (name !== activeCard.name) {
                payload.newName = name;
            }
            if (payAcc) {
                payload.paymentAccount = payAcc;
            }

            closeModal('modal-edit-card');
            billLoading.classList.add('active');

            const isActiveFragment = window.PATTY.current();
            try {
                const res = await fetch(`/api/credit-cards/${encodeURIComponent(activeCard.name)}`, {
                    method: 'PATCH',
                    headers: JSON_HEADERS,
                    body: JSON.stringify(payload)
                });

                if (!res.ok) throw new Error(await refusalText(res, 'card_update_fallback'));

                window.PATTY.toast(text.fill('toast_card_updated', { name }), 'success');

                // Reload cards and reselect the updated one
                await loadCreditCards();

                const updatedCard = isActiveFragment() && (creditCards.find(c => c.name === name) || creditCards[0]);
                if (updatedCard) {
                    await selectCard(updatedCard.id);
                } else if (isActiveFragment()) {
                    if (isActiveFragment()) await loadBillDetails();
                }
            } catch (err) {
                console.error("Failed to edit card:", err);
                window.PATTY.toast(text.fill('toast_card_update_error', { message: err.message }), 'error');
            } finally {
                if (isActiveFragment()) {
                    billLoading.classList.remove('active');
                }
            }
        }

        // Load credit cards list
        async function loadCreditCards() {
            const isActiveFragment = window.PATTY.current();
            const res = await fetch('/api/credit-cards');
            const loaded = res.ok ? await res.json() : null;
            if (!loaded || !isActiveFragment()) return;
            creditCards = loaded;
            renderCardsCarousel();
        }

        // Reassign Bill Modal
        function openReassignModal(id, desc, date, amount) {
            document.getElementById('reassign-tx-id').value = id;
            document.getElementById('reassign-tx-desc').textContent = desc;
            
            const fmtAmt = window.formatMoney(amount, activeCard.currency, { locale: 'pt-BR' });
            const dateObj = new Date(date + 'T12:00:00');
            const dateStr = dateObj.toLocaleDateString('pt-BR');
            document.getElementById('reassign-tx-details').textContent = `${dateStr} • ${fmtAmt}`;

            const refMonth = parseInt(monthSelect.value);
            const refYear = parseInt(yearSelect.value);
            
            const cycleSelect = document.getElementById('reassign-cycle');
            cycleSelect.innerHTML = '';
            
            const optionsCycles = [
                getBillCycleInfo('past', refMonth, refYear),
                { month: refMonth, year: refYear },
                getBillCycleInfo('future', refMonth, refYear)
            ];

            optionsCycles.forEach(cy => {
                const opt = document.createElement('option');
                opt.value = `${cy.month}_${cy.year}`;
                opt.textContent = `${monthLabel(cy.month)} ${cy.year}`;
                
                // Pre-select current target bill of current transaction if known
                if (currentBill.bill && cy.month === currentBill.bill.month && cy.year === currentBill.bill.year) {
                    opt.selected = true;
                }
                cycleSelect.appendChild(opt);
            });

            openModal('modal-reassign');
        }

        // Reassign Submit
        async function handleReassignSubmit(e) {
            e.preventDefault();
            const txId = document.getElementById('reassign-tx-id').value;
            const cycle = document.getElementById('reassign-cycle').value;
            const parts = cycle.split('_');
            const month = parseInt(parts[0]);
            const year = parseInt(parts[1]);

            closeModal('modal-reassign');
            txLoading.classList.add('active');
            billLoading.classList.add('active');

            const isActiveFragment = window.PATTY.current();
            try {
                const res = await fetch(`/api/credit-cards/transactions/${txId}`, {
                    method: 'PATCH',
                    headers: JSON_HEADERS,
                    body: JSON.stringify({
                        billMonth: month,
                        billYear: year
                    })
                });

                if (!res.ok) throw new Error(await refusalText(res, 'reassign_fallback'));

                window.PATTY.toast(text.t('toast_reassigned'), 'success');
                if (isActiveFragment()) await loadBillDetails();
            } catch (err) {
                console.error("Reassignment error", err);
                window.PATTY.toast(text.fill('toast_reassign_error', { message: err.message }), 'error');
            } finally {
                if (isActiveFragment()) {
                    txLoading.classList.remove('active');
                    billLoading.classList.remove('active');
                }
            }
        }

        // Confirm Transaction
        async function confirmTx(id, description, date, amount) {
            document.getElementById('confirm-tx-id').value = id;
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
            
            applyCurrencyPrecision(['confirm-tx-amount'], activeCard?.currency ?? window.DEFAULT_CURRENCY);
            document.getElementById('confirm-tx-amount').value = amount || '';
            
            openModal('modal-confirm-tx');
        }

        async function handleConfirmSubmit(e) {
            e.preventDefault();
            const id = document.getElementById('confirm-tx-id').value;
            const description = document.getElementById('confirm-tx-desc').textContent;
            const date = document.getElementById('confirm-tx-date').value;
            const amount = parseFloat(document.getElementById('confirm-tx-amount').value);

            closeModal('modal-confirm-tx');
            txLoading.classList.add('active');
            billLoading.classList.add('active');

            const isActiveFragment = window.PATTY.current();
            try {
                const res = await fetch(`/api/transactions/${id}/confirm`, {
                    method: 'POST',
                    headers: JSON_HEADERS,
                    body: JSON.stringify({ date, amount })
                });

                if (!res.ok) throw new Error(await refusalText(res, 'confirm_fallback'));

                window.PATTY.toast(text.fill('toast_charge_confirmed', { description }), 'success');
                if (isActiveFragment()) await loadBillDetails();
            } catch (err) {
                console.error("Confirmation error:", err);
                window.PATTY.toast(text.fill('toast_confirm_error', { message: err.message }), 'error');
            } finally {
                if (isActiveFragment()) {
                    txLoading.classList.remove('active');
                    billLoading.classList.remove('active');
                }
            }
        }

        async function deleteTx(id, description) {
            txLoading.classList.add('active');
            billLoading.classList.add('active');

            const isActiveFragment = window.PATTY.current();
            try {
                const res = await window.PATTY.deleteAfterPreview(
                    `/api/credit-cards/transactions/${id}`,
                    { method: 'DELETE' },
                    (wouldDelete) => confirm(text.fill('confirm_delete_charge', { description: wouldDelete.description }))
                );
                if (res === null) return;

                if (!res.ok) throw new Error(await refusalText(res, 'delete_fallback'));

                window.PATTY.toast(text.fill('toast_charge_deleted', { description }), 'success');
                if (isActiveFragment()) await loadBillDetails();
            } catch (err) {
                console.error("Deletion error:", err);
                window.PATTY.toast(text.fill('toast_delete_error', { message: err.message }), 'error');
            } finally {
                if (isActiveFragment()) {
                    txLoading.classList.remove('active');
                    billLoading.classList.remove('active');
                }
            }
        }

        // Pay Bill Modal: a bill with an unfinished payment concludes it before a new one is offered.
        function openPayModal() {
            if (!currentBill || !activeCard) return;
            const pending = unfinishedPayment();
            return pending ? concludePending(pending) : openPayForm();
        }

        function openPayForm() {
            document.getElementById('pay-card-name').textContent = activeCard.name;
            
            const b = currentBill.bill || {};
            document.getElementById('pay-bill-cycle').textContent = text.fill('pay_cycle_label', { month: monthLabel(b.month), year: b.year });

            const remaining = b.remaining === undefined ? currentBill.total || 0 : b.remaining;
            document.getElementById('pay-bill-total').textContent = window.formatMoney(remaining, activeCard.currency);
            payTarget = { key: payAttemptKey(), token: newAttemptToken(), card: activeCard.name, month: b.month, year: b.year };
            document.getElementById('btn-pay-submit').disabled = false;
            const amountInput = document.getElementById('pay-amount');
            const settlesWithoutPayment = remaining <= 0;
            amountInput.disabled = settlesWithoutPayment;
            amountInput.required = !settlesWithoutPayment;
            amountInput.value = settlesWithoutPayment ? '' : String(remaining);
            amountInput.max = settlesWithoutPayment ? '' : String(remaining);

            // Populate account select
            const accSelect = document.getElementById('pay-account');
            accSelect.innerHTML = '';
            
            // Only checking accounts or wallets matching the card's own currency
            const validAccounts = accounts.filter(a => a.type !== 'credit' && a.currency === activeCard.currency);
            
            validAccounts.forEach(a => {
                const opt = document.createElement('option');
                opt.value = a.name;
                opt.textContent = `${a.name}`;
                
                // Pre-select the payment account id match if matching
                if (activeCard.paymentAccountId === a.id) {
                    opt.selected = true;
                }
                accSelect.appendChild(opt);
            });

            const today = new Date();
            const yyyy = today.getFullYear();
            const mm = String(today.getMonth() + 1).padStart(2, '0');
            const dd = String(today.getDate()).padStart(2, '0');
            const todayStr = `${yyyy}-${mm}-${dd}`;
            const dateInput = document.getElementById('pay-date');
            const fillDate = todayStr;
            if (dateInput._flatpickr) {
                dateInput._flatpickr.setDate(fillDate, true);
                dateInput._flatpickr.set('maxDate', todayStr);
            } else {
                dateInput.value = fillDate;
                dateInput.max = todayStr;
            }

            openModal('modal-pay-bill');
        }

        // Each deliberate payment is bound to its bill by a snapshot taken when the form opens (payTarget): key
        // (card id, year, month), token, card name, month, year. Submit and resend use it, never the bill on screen.
        var payTarget = null;
        // Survives the fragment being run again when the page is navigated back to: the unsaved attempts held in
        // memory (storage unavailable), whether storage failed, and which bills have a request in flight.
        var paySession = (window.pattyCardsPay = window.pattyCardsPay || { attempts: {}, storageFailed: false, inFlight: {} });
        var payInFlight = paySession.inFlight;
        // The page on screen refreshes its Pay button when a request of an earlier load settles.
        paySession.refresh = () => refreshPayButton();
        var PAY_OUTCOME = { done: 'done', refused: 'refused', unsettled: 'unsettled' };

        // The month's name in the page language; anything but an integer 1-12 reads as empty text, never an exception or another year's month.
        function monthName(month, style) {
            if (!Number.isInteger(month) || month < 1 || month > 12) return '';
            const name = new Intl.DateTimeFormat(window.PATTY.locale, { month: style }).format(new Date(2000, month - 1, 1));
            return name.charAt(0).toUpperCase() + name.slice(1);
        }

        function monthLabel(month) {
            return monthName(month, 'long');
        }
        var PAY_ATTEMPTS_KEY = 'patty.cards.payAttempts';
        function newAttemptToken() {
            return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
        }

        function readPayAttempts() {
            if (paySession.storageFailed) return paySession.attempts;
            try {
                return JSON.parse(sessionStorage.getItem(PAY_ATTEMPTS_KEY) || '{}') || {};
            } catch {
                paySession.storageFailed = true;
                return paySession.attempts;
            }
        }

        function writePayAttempts(attempts) {
            paySession.attempts = attempts;
            try {
                sessionStorage.setItem(PAY_ATTEMPTS_KEY, JSON.stringify(attempts));
            } catch {
                paySession.storageFailed = true;
            }
        }

        function payAttemptKey() {
            const b = (currentBill && currentBill.bill) || {};
            return `${activeCard.id}:${b.year}-${b.month}`;
        }

        function unfinishedPayment() {
            return readPayAttempts()[payAttemptKey()] || null;
        }

        function saveUnfinishedPayment(key, attempt) {
            writePayAttempts({ ...readPayAttempts(), [key]: attempt });
        }

        // With a token, only that attempt's entry goes: a late answer never clears a newer attempt of the bill.
        function clearUnfinishedPayment(key, token) {
            const { [key]: settled, ...others } = readPayAttempts();
            if (token !== undefined && settled && settled.token !== token) return;
            writePayAttempts(others);
        }

        function refreshPayButton() {
            if (!currentBill || !activeCard) return;
            btnPayBill.disabled = currentBill.total === 0 || !!payInFlight[payAttemptKey()];
        }

        // A non-positive remainder is settled without an amount (the API records no transfer for it).
        function payBillBody(fields) {
            const body = {
                card: fields.card,
                month: fields.month,
                year: fields.year,
                account: fields.account,
                paymentDate: fields.date
            };
            if (fields.amount === undefined) return body;
            return { ...body, amount: fields.amount, discriminator: fields.token };
        }

        // done: recorded. refused (4xx): the server rejected it, nothing was recorded.
        // unsettled (network error, 5xx): unknown, the attempt stays so it is resent as it is.
        async function sendPayment(attempt) {
            payInFlight[attempt.key] = true;
            refreshPayButton();
            try {
                const res = await fetch('/api/bills/pay', {
                    method: 'POST',
                    headers: JSON_HEADERS,
                    body: JSON.stringify(payBillBody(attempt))
                });
                if (res.ok) return { outcome: PAY_OUTCOME.done };
                const message = await refusalText(res, 'pay_error_fallback');
                const refused = res.status >= 400 && res.status < 500;
                return { outcome: refused ? PAY_OUTCOME.refused : PAY_OUTCOME.unsettled, message };
            } catch (err) {
                console.error("Pay bill error", err);
                return { outcome: PAY_OUTCOME.unsettled, message: err.message };
            } finally {
                delete payInFlight[attempt.key];
                paySession.refresh();
            }
        }

        // Reports the result; true when the attempt is settled (recorded or refused) and its entry is gone.
        function concludeAttempt(attempt, result) {
            if (result.outcome === PAY_OUTCOME.unsettled) {
                window.PATTY.toast(`${text.t('pay_pending_kept')} (${result.message})`, 'error');
                return false;
            }
            clearUnfinishedPayment(attempt.key, attempt.token);
            if (result.outcome === PAY_OUTCOME.done) {
                window.PATTY.toast(text.fill('toast_payment_recorded', { card: attempt.card }), 'success');
            } else {
                window.PATTY.toast(text.fill('pay_error_toast', { message: result.message }), 'error');
            }
            return true;
        }

        async function concludePending(attempt) {
            if (payInFlight[attempt.key]) return window.PATTY.toast(text.t('pay_in_progress'), 'info');
            window.PATTY.toast(text.t('pay_concluding'), 'info');
            billLoading.classList.add('active');
            // The outcome is always recorded and reported; only the page and its state are left alone once the
            // dashboard was reloaded under the request.
            const isActiveFragment = window.PATTY.current();
            try {
                if (!concludeAttempt(attempt, await sendPayment(attempt))) return;
                if (isActiveFragment()) await loadBillDetails();
            } finally {
                if (isActiveFragment()) billLoading.classList.remove('active');
            }
            if (!isActiveFragment()) return;
            const shown = currentBill && activeCard && currentBill.bill;
            if (shown && payAttemptKey() === attempt.key && shown.status !== 'paid') openPayForm();
        }

        // Pay Bill Submit
        async function handlePaySubmit(e) {
            e.preventDefault();
            const target = payTarget;
            if (!target || payInFlight[target.key]) return;
            payTarget = null;
            document.getElementById('btn-pay-submit').disabled = true;

            const amountInput = document.getElementById('pay-amount');
            const attempt = {
                ...target,
                account: document.getElementById('pay-account').value,
                date: document.getElementById('pay-date').value,
                amount: amountInput.disabled ? undefined : Number(amountInput.value)
            };
            saveUnfinishedPayment(attempt.key, attempt);

            closeModal('modal-pay-bill');
            billLoading.classList.add('active');
            const isActiveFragment = window.PATTY.current();
            try {
                if (concludeAttempt(attempt, await sendPayment(attempt)) && isActiveFragment()) await loadBillDetails();
            } finally {
                if (isActiveFragment()) billLoading.classList.remove('active');
            }
        }

        function revertBillPayment() {
            if (!currentBill || !activeCard) return;
            const payments = (currentBill.bill || {}).payments || [];
            if (payments.length <= 1) return submitRevert(payments[0] && payments[0].id);

            const select = document.getElementById('revert-payment');
            select.innerHTML = '';
            [...payments].reverse().forEach(p => {
                const opt = document.createElement('option');
                opt.value = p.id;
                opt.textContent = `${p.date} · ${window.formatMoney(p.amount, activeCard.currency)} · ${p.account || '—'}`;
                select.appendChild(opt);
            });
            openModal('modal-revert-payment');
        }

        function handleRevertSubmit(e) {
            e.preventDefault();
            closeModal('modal-revert-payment');
            return submitRevert(document.getElementById('revert-payment').value);
        }

        async function submitRevert(paymentId) {
            const b = currentBill.bill || {};
            const revert = { card: activeCard.name, month: b.month, year: b.year, ...(paymentId ? { paymentId } : {}) };
            const currency = activeCard.currency;
            const hasPayment = paymentId !== undefined;
            const reopen = { card: activeCard.name, month: b.month, year: b.year };
            if (!hasPayment && !confirm(text.fill('revert_reopen_confirm_text', reopen))) return;

            billLoading.classList.add('active');
            const isActiveFragment = window.PATTY.current();

            try {
                const res = await window.PATTY.deleteAfterPreview(
                    '/api/bills/revert',
                    { method: 'POST', body: revert },
                    (wouldDelete) => confirm(text.fill('revert_confirm_text', {
                        card: wouldDelete.card,
                        month: wouldDelete.month,
                        year: wouldDelete.year,
                        amount: window.PATTY.formatMoney(wouldDelete.payment.amount, currency),
                        date: window.PATTY.formatDate(wouldDelete.payment.date)
                    }))
                );
                if (res === null) return;

                if (!res.ok) throw new Error(await refusalText(res, 'revert_error_fallback'));

                window.PATTY.toast(text.t('revert_success'), 'success');
                if (isActiveFragment()) await loadBillDetails();
            } catch (err) {
                console.error("Revert payment error", err);
                window.PATTY.toast(text.fill('revert_error_toast', { message: err.message }), 'error');
            } finally {
                if (isActiveFragment()) billLoading.classList.remove('active');
            }
        }

        // Event listeners for month/year change
        monthSelect.addEventListener('change', async () => {
            updateTabLabels();
            await determineDefaultBillType();
        });
        yearSelect.addEventListener('change', async () => {
            updateTabLabels();
            await determineDefaultBillType();
        });

        // Bootstrap App
        
// Translation engine and dictionaries
const TRANSLATIONS = {
    en: {
        // Sidebar Menu
        tooltip_overview: "Overview",
        tooltip_pending: "Pending",
        tooltip_comparative: "Comparative",
        tooltip_projections: "Projections",
        tooltip_accounts: "Bank Accounts",
        tooltip_cards: "Credit Cards",
        menu_categories: "Categories",
        menu_dashboards: "Dashboards",
        
        // Month names
        january: "January", february: "February", march: "March", april: "April", may: "May", june: "June",
        july: "July", august: "August", september: "September", october: "October", november: "November", december: "December",
        
        // General UI terms
        reference_label: "Reference:",
        day_sun: "Sun", day_mon: "Mon", day_tue: "Tue", day_wed: "Wed", day_thu: "Thu", day_fri: "Fri", day_sat: "Sat",
        paid: "Paid", unpaid: "Unpaid", active: "Active", inactive: "Inactive",
        
        // Overview Dashboard
        overview_title: "Overview",
        overview_subtitle: "Monthly financial summary, calendar, and quick shortcuts",
        accounts_balance: "Accounts Balance",
        expenses_month: "Expenses this Month",
        card_bills: "Credit Card Bills",
        incomes_month: "Incomes this Month",
        final_projection: "Final Projection:",
        recent_transactions: "Recent Transactions",
        due_calendar: "Daily Flow & Dues",
        expenses_distribution: "Expenses Distribution",
        quick_shortcuts: "Quick Shortcuts",
        new_transaction: "New Transaction",
        new_transfer: "New Transfer",
        new_category: "New Category",
        new_card: "New Card",
        new_account: "New Account",
        no_expenses_month: "No expenses recorded this month.",
        no_recent_transactions: "No recent transactions found.",
        no_dues_period: "No transactions due in this period.",
        income: "Income",
        expense: "Expense",
        paid_reconciled: "Paid / Reconciled",
        
        // Projections / Heatmap Dashboard
        projections_title: "Recurring & Installment Projections",
        projections_subtitle: "Advanced visual mapping and projection of active recurrences and installments for the next months",
        projection_label: "Projection:",
        months_3: "3 Months",
        months_6: "6 Months",
        months_9: "9 Months",
        months_12: "12 Months",
        heatmap_income_title: "Recurrent / Installment Incomes",
        heatmap_expense_title: "Recurrent / Installment Expenses",
        total: "Total",
        no_recurrent_incomes: "No active recurrent or installment incomes in the selected semester.",
        no_recurrent_expenses: "No active recurrent or installment expenses in the selected semester.",
        modal_details_title: "Projection Breakdown",
        modal_details_subtitle: "Details of projected transactions for the category and month",
        col_date: "Date",
        col_desc: "Description",
        col_value: "Value",
        col_status: "Status",
        btn_close: "Close",
        
        // Comparative Dashboard
        comparative_title: "Comparative Dashboard",
        comparative_subtitle: "Analysis and comparison of monthly incomes vs expenses, and category limits",
        month_summary_title: "Month Summary",
        cat_spending_title: "Spending by Category",
        card_limits_title: "Category Budgets & Limits",
        col_category: "Category",
        col_limit: "Budget Limit",
        col_spent: "Spent",
        col_status_limit: "Status",
        col_percentage: "Percentage",
        within_limit: "Within Limit",
        exceeded: "Exceeded",
        reception: "Incomes",
        deduction: "Expenses",
        net_balance: "Net Balance",
        performance: "Financial Health",
        no_spending_month: "No category spend recorded this month.",
        
        // Accounts Dashboard
        accounts_title: "Bank Accounts",
        accounts_subtitle: "Manage accounts, checking balances, and reviewing statements",
        active_account_statement: "Account Statement",
        btn_new_transaction: "New Transaction",
        btn_new_transfer: "New Transfer",
        search_description_placeholder: "Type to search...",
        filter_type_label: "Type",
        filter_type_all: "All",
        filter_type_income: "Incomes",
        filter_type_expense: "Expenses",
        col_actions: "Actions",
        action_confirm: "Confirm",
        action_edit: "Edit",
        action_delete: "Delete",
        no_transactions_account: "No transactions recorded for this account in the selected month.",
        confirm_delete_title: "Are you sure you want to permanently delete this transaction?",
        modal_new_tx_title: "New Transaction",
        modal_new_transfer_title: "New Transfer",
        label_account: "Account",
        label_description: "Description",
        label_value: "Value",
        label_date: "Date",
        label_category: "Category / Subcategory",
        label_type: "Type",
        label_status: "Status",
        status_pending: "Pending",
        status_confirmed: "Paid / Confirmed",
        label_origin: "Origin Account",
        label_destination: "Destination Account",
        modal_confirm_tx_title: "Confirm Transaction",
        label_confirm_date: "Confirmation Date",
        btn_edit_card: "Edit Card",
        btn_create_card: "Create Card",
        modal_add_card_title: "New Credit Card",
        modal_edit_card_title: "Edit Credit Card",
        label_card_name: "Card Name",
        label_closing_day: "Closing Day",
        label_due_day: "Due Day",
        label_currency: "Currency",
        label_payment_account: "Default Paying Account",
        design_preview: "Design Preview",
        card_label: "Card",
        
        // Pending Dashboard
        pending_title: "Pending Transactions",
        pending_subtitle: "Monitoring and quick confirmation of pending or future transactions",
        pending_kpi_total: "Total Pending",
        pending_kpi_incomes: "Pending Incomes",
        pending_kpi_expenses: "Pending Expenses",
        pending_chart_incomes: "Pending Incomes Trend",
        pending_chart_expenses: "Pending Expenses Trend",
        btn_confirm: "Confirm",
        btn_edit: "Edit",
        btn_delete: "Delete",
        no_pending_transactions: "No pending transactions found for this period.",
        toast_success_confirm: "Transaction confirmed successfully!",
        
        // Categories Dashboard
        categories_title: "Category Management",
        categories_subtitle: "Visualize, search, and manage categories and subcategories in a clean tree list",
        btn_new_category: "New Category",
        search_category_placeholder: "Search categories...",
        col_type: "Type",
        col_actions_cat: "Actions",
        subcategories_label: "Subcategories",
        no_subcategories: "No subcategories registered.",
        modal_new_cat_title: "New Category",
        modal_new_subcat_title: "New Subcategory",
        label_name: "Name",
        label_color: "Color",
        label_parent_category: "Parent Category (Read-Only)",
        toast_success_cat: "Category created successfully!",
        toast_success_subcat: "Subcategory created successfully!",
        
        // Cards Dashboard
        cards_title: "Credit Cards",
        cards_subtitle: "Manage credit cards, credit limits, and statement history",
        card_bill_details: "Card Bill Details",
        btn_pay_bill: "Pay Bill",
        btn_revert_payment: "Revert Payment",
        bill_paid_label: "Payment",
        bill_paid_of: "Paid {paid} of {total}",
        bill_remaining_label: "Remaining",
        pay_remaining_label: "Remaining to Pay",
        pay_amount_label: "Amount to Pay Now",
        revert_modal_title: "Revert Payment",
        revert_payment_label: "Payment to revert",
        revert_confirm: "Revert",
        toast_payment_recorded: "Payment on the {card} bill recorded!",
        pay_cycle_label: "Bill cycle: {month} / {year}",
        error_duplicate_card: 'A card named "{name}" already exists.',
        error_unknown_card: 'The card "{query}" does not exist.',
        error_ambiguous_card: 'Several cards match "{query}": {candidates}.',
        error_unknown_account: 'The account "{query}" does not exist.',
        error_ambiguous_account: 'Several accounts match "{query}": {candidates}.',
        error_unknown_category: 'The category "{query}" does not exist.',
        error_ambiguous_category: 'Several categories match "{query}": {candidates}.',
        error_unknown_bill: 'There is no bill for {card} in {month}/{year}.',
        error_unknown_transaction: "This transaction no longer exists.",
        error_conflict: "The data changed at the same time. Try again.",
        error_category_kind_mismatch: "The category \"{category}\" does not fit this charge. Pick another category.",
        toast_purchase_replayed: "Purchase \"{description}\" was already recorded; nothing was added.",
        purchase_attempt_kept: "The last attempt may already be recorded; submitting again will not duplicate it, and it stays on the {bill} bill.",
        btn_new_purchase: "New purchase",
        toast_limit_cannot_clear: "A card limit cannot be removed once it is set. Enter a new limit.",
        pay_error_fallback: "Payment error",
        pay_error_toast: "Error paying the bill: {message}",
        revert_confirm_text: "Undo the payment of {amount} on {date} on the {card} bill ({month}/{year})?",
        revert_reopen_confirm_text: "The {card} bill ({month}/{year}) has no payment to undo. Mark it as not paid again?",
        revert_error_fallback: "Error reverting",
        revert_error_toast: "Error reverting: {message}",
        revert_success: "Bill payment reverted!",
        pay_concluding: "Concluding the pending payment…",
        pay_pending_kept: "The pending payment could not be confirmed and was kept — check the connection and open Pay again",
        pay_in_progress: "A payment on this bill is still being sent",
        bill_status: "Bill Status:",
        status_open: "Open",
        status_closed: "Closed",
        status_paid: "Paid",
        no_card_transactions: "No transactions recorded for this card bill in the selected cycle.",
        
        // Cards Dashboard: bill, forms and messages
        cards_select_prompt: "Select a Credit Card",
        cycle_and_bill: "Cycle & Bill",
        bill_tab_past: "Past",
        bill_tab_current: "Current",
        bill_tab_future: "Future",
        bill_tab_past_month: "Past ({month})",
        bill_tab_current_month: "Current ({month})",
        bill_tab_future_month: "Future ({month})",
        bill_total_label: "Bill Total ({currency})",
        linked_transactions: "Linked Transactions",
        sort_by: "Sort:",
        new_charge: "New Transaction",
        tx_search_placeholder: "Search by description, category, tags or notes...",
        no_bill_transactions: "No transactions found for this bill.",
        no_search_results: "No results found for \"{term}\".",
        tx_count_one: "{count} transaction",
        tx_count_many: "{count} transactions",
        ph_charge_description: "E.g. Groceries",
        label_target_bill: "Target Bill",
        bill_cycle_auto: "Automatic (based on date)",
        label_charge_notes: "Notes / Transaction Remarks",
        ph_charge_notes: "Write notes about this transaction...",
        label_tags_csv: "Tags (comma-separated)",
        ph_charge_tags: "e.g. travel, market, leisure",
        btn_add: "Add",
        ph_card_name: "E.g. Nu Ultraviolet",
        ph_closing_day: "e.g. 5",
        ph_due_day: "e.g. 15",
        label_limit: "Limit",
        reassign_title: "Move Transaction to Another Bill",
        reassign_link_label: "Link to the bill of",
        btn_save_change: "Save Change",
        tx_move_bill: "Move Bill",
        bill_paid_notice: "Bill Paid",
        cat_payment: "Payment",
        cat_uncategorized: "Uncategorized",
        select_placeholder: "Select...",
        pay_card_bill_label: "Card / Bill",
        pay_account_label: "Debit from Checking Account",
        pay_date_label: "Payment Date",
        pay_confirm: "Confirm Payment",
        toast_load_error: "Error loading card and account data.",
        toast_bill_error: "Error loading the bill details.",
        bill_connection_error: "Server connection error",
        toast_purchase_added: "Purchase \"{description}\" added successfully!",
        toast_purchase_error: "Error adding: {message}",
        toast_purchase_card_gone: "This card no longer exists; the purchase was not sent.",
        purchase_create_fallback: "Failed to create transaction",
        toast_card_created: "Card \"{name}\" created successfully!",
        toast_card_create_error: "Error creating card: {message}",
        card_create_fallback: "Failed to create credit card",
        toast_card_updated: "Card \"{name}\" updated successfully!",
        toast_card_update_error: "Error editing card: {message}",
        card_update_fallback: "Failed to edit credit card",
        toast_reassigned: "Transaction bill reassigned successfully!",
        toast_reassign_error: "Error reassigning: {message}",
        reassign_fallback: "Failed to change bill",
        toast_charge_confirmed: "Transaction \"{description}\" confirmed successfully!",
        toast_confirm_error: "Error confirming: {message}",
        confirm_fallback: "Error confirming transaction",
        confirm_delete_charge: "Do you want to permanently delete the transaction \"{description}\"?",
        toast_charge_deleted: "Transaction \"{description}\" deleted successfully!",
        toast_delete_error: "Error deleting: {message}",
        delete_fallback: "Error deleting transaction",
        bill_total_title: "Bill Total",
        
        // Dashboards Manager Dashboard
        dashboards_title: "Dashboards Monitor",
        dashboards_subtitle: "List, view source, and upload patty dashboards",
        col_dashboard: "Dashboard",
        col_last_update: "Last Updated",
        btn_view_source: "View Source",
        btn_download: "Download",
        upload_new_dashboard: "Upload New Dashboard",
        placeholder_dashboard_name: "Dashboard Name (e.g. pending)",
        upload_instructions: "Select or drop HTML file here to upload",
        btn_upload: "Upload",
        modal_source_title: "HTML Source Code",
        
        // Tags Management
        menu_tags: "Tags",
        tags_title: "Tag Management",
        tags_subtitle: "Manage tags to label and organize your transactions",
        panel_title_tags: "Active Tags",
        btn_new_tag: "New Tag",
        label_tag_name: "Tag Name",
        placeholder_tag_name: "E.g. work, travel, refund",
        empty_tags_message: "No tags registered.",
        btn_save: "Save",
        btn_cancel: "Cancel",
        toast_success_tag_created: 'Tag "{name}" created successfully!',
        toast_success_tag_deleted: 'Tag "{name}" deleted successfully!',
        confirm_delete_tag: 'Are you sure you want to delete tag "{name}"?\n(This action will remove the tag from all linked transactions)'
    },
    pt: {
        // Sidebar Menu
        tooltip_overview: "Visão Geral",
        tooltip_pending: "Pendentes",
        tooltip_comparative: "Comparativo",
        tooltip_projections: "Projeções",
        tooltip_accounts: "Contas Bancárias",
        tooltip_cards: "Cartões de Crédito",
        menu_categories: "Categorias",
        menu_dashboards: "Dashboards",
        
        // Month names
        january: "Janeiro", february: "Fevereiro", march: "Março", april: "Abril", may: "Maio", june: "Junho",
        july: "Julho", august: "Agosto", september: "Setembro", october: "Outubro", november: "Novembro", december: "Dezembro",
        
        // General UI terms
        reference_label: "Referência:",
        day_sun: "Dom", day_mon: "Seg", day_tue: "Ter", day_wed: "Qua", day_thu: "Qui", day_fri: "Sex", day_sat: "Sáb",
        paid: "Pago", unpaid: "Não Pago", active: "Ativo", inactive: "Inativo",
        
        // Overview Dashboard
        overview_title: "Visão Geral",
        overview_subtitle: "Consolidado financeiro mensal, calendário e atalhos rápidos",
        accounts_balance: "Saldo em Contas",
        expenses_month: "Despesas do Mês",
        card_bills: "Faturas de Cartão",
        incomes_month: "Receitas do Mês",
        final_projection: "Projeção Final:",
        recent_transactions: "Lançamentos Recentes",
        due_calendar: "Fluxo Diário",
        expenses_distribution: "Distribuição de Despesas",
        quick_shortcuts: "Atalhos Rápidos",
        new_transaction: "Novo Lançamento",
        new_transfer: "Nova Transferência",
        new_category: "Nova Categoria",
        new_card: "Novo Cartão",
        new_account: "Nova Conta",
        no_expenses_month: "Sem despesas registradas neste mês.",
        no_recent_transactions: "Nenhuma transação recente encontrada.",
        no_dues_period: "Sem vencimentos neste período.",
        income: "Receita",
        expense: "Despesa",
        paid_reconciled: "Pago / Conciliado",
        
        // Projections / Heatmap Dashboard
        projections_title: "Projeção de Recorrências e Parcelas",
        projections_subtitle: "Mapeamento visual avançado e projeção de recorrências e parcelas ativas para os próximos meses",
        projection_label: "Projeção:",
        months_3: "3 Meses",
        months_6: "6 Meses",
        months_9: "9 Meses",
        months_12: "12 Meses",
        heatmap_income_title: "Receitas Recorrentes / Parceladas",
        heatmap_expense_title: "Despesas Recorrentes / Parceladas",
        total: "Total",
        no_recurrent_incomes: "Nenhuma receita recorrente/parcelada ativa no semestre.",
        no_recurrent_expenses: "Nenhuma despesa recorrente/parcelada ativa no semestre.",
        modal_details_title: "Detalhamento de Projeções",
        modal_details_subtitle: "Detalhes das transações projetadas para a categoria e mês",
        col_date: "Data",
        col_desc: "Descrição",
        col_value: "Valor",
        col_status: "Status",
        btn_close: "Fechar",
        
        // Comparative Dashboard
        comparative_title: "Dashboard Comparativo",
        comparative_subtitle: "Análise e comparação mensal de receitas vs despesas e limites por categoria",
        month_summary_title: "Resumo do Mês",
        cat_spending_title: "Gastos por Categoria",
        card_limits_title: "Orçamentos e Limites de Categorias",
        col_category: "Categoria",
        col_limit: "Limite de Orçamento",
        col_spent: "Gasto",
        col_status_limit: "Status",
        col_percentage: "Porcentagem",
        within_limit: "Dentro do Limite",
        exceeded: "Excedido",
        reception: "Receitas",
        deduction: "Despesas",
        net_balance: "Saldo Líquido",
        performance: "Saúde Financeira",
        no_spending_month: "Sem despesas registradas por categoria neste mês.",
        
        // Accounts Dashboard
        accounts_title: "Minhas Contas",
        accounts_subtitle: "Gerencie contas, consulte saldos e revise extratos",
        active_account_statement: "Extrato de Conta",
        btn_new_transaction: "Novo Lançamento",
        btn_new_transfer: "Nova Transferência",
        search_description_placeholder: "Digite para filtrar...",
        filter_type_label: "Tipo",
        filter_type_all: "Todos",
        filter_type_income: "Receitas",
        filter_type_expense: "Despesas",
        col_actions: "Ações",
        action_confirm: "Confirmar",
        action_edit: "Editar",
        action_delete: "Excluir",
        no_transactions_account: "Nenhum lançamento nesta conta para o mês selecionado.",
        confirm_delete_title: "Deseja excluir definitivamente a transação?",
        modal_new_tx_title: "Novo Lançamento",
        modal_new_transfer_title: "Nova Transferência",
        label_account: "Conta",
        label_description: "Descrição",
        label_value: "Valor",
        label_date: "Data",
        label_category: "Categoria / Subcategoria",
        label_type: "Tipo",
        label_status: "Status",
        status_pending: "Pendente",
        status_confirmed: "Pago / Confirmado",
        label_origin: "Conta Origem",
        label_destination: "Conta Destino",
        modal_confirm_tx_title: "Confirmar Lançamento",
        label_confirm_date: "Data da Confirmação",
        btn_edit_card: "Editar Cartão",
        btn_create_card: "Criar Cartão",
        modal_add_card_title: "Novo Cartão de Crédito",
        modal_edit_card_title: "Editar Cartão de Crédito",
        label_card_name: "Nome do Cartão",
        label_closing_day: "Fechamento",
        label_due_day: "Vencimento",
        label_currency: "Moeda",
        label_payment_account: "Conta Padrão",
        design_preview: "Pré-visualização do Design",
        card_label: "Cartão",
        
        // Pending Dashboard
        pending_title: "Transações Pendentes",
        pending_subtitle: "Monitoramento e confirmação rápida de lançamentos pendentes ou futuros",
        pending_kpi_total: "Total Pendente",
        pending_kpi_incomes: "Receitas Pendentes",
        pending_kpi_expenses: "Despesas Pendentes",
        pending_chart_incomes: "Tendência de Receitas Pendentes",
        pending_chart_expenses: "Tendência de Despesas Pendentes",
        btn_confirm: "Confirmar",
        btn_edit: "Editar",
        btn_delete: "Excluir",
        no_pending_transactions: "Nenhuma transação pendente encontrada para este período.",
        toast_success_confirm: "Transação confirmada com sucesso!",
        
        // Categories Dashboard
        categories_title: "Gerenciamento de Categorias",
        categories_subtitle: "Visualize, pesquise e gerencie categorias e subcategorias em árvore",
        btn_new_category: "Nova Categoria",
        search_category_placeholder: "Pesquisar categorias...",
        col_type: "Tipo",
        col_actions_cat: "Ações",
        subcategories_label: "Subcategorias",
        no_subcategories: "Nenhuma subcategoria cadastrada.",
        modal_new_cat_title: "Nova Categoria",
        modal_new_subcat_title: "Nova Subcategoria",
        label_name: "Nome",
        label_color: "Cor",
        label_parent_category: "Categoria Pai (Somente Leitura)",
        toast_success_cat: "Categoria criada com sucesso!",
        toast_success_subcat: "Subcategoria criada com sucesso!",
        
        // Cards Dashboard
        cards_title: "Cartões de Crédito",
        cards_subtitle: "Gerencie cartões de crédito, limites e histórico de faturas",
        card_bill_details: "Detalhamento de Fatura",
        btn_pay_bill: "Pagar Fatura",
        btn_revert_payment: "Estornar Pagamento",
        bill_paid_label: "Pagamento",
        bill_paid_of: "Pago {paid} de {total}",
        bill_remaining_label: "Restante",
        pay_remaining_label: "Restante a Pagar",
        pay_amount_label: "Valor a Pagar Agora",
        revert_modal_title: "Reverter Pagamento",
        revert_payment_label: "Pagamento a reverter",
        revert_confirm: "Reverter",
        toast_payment_recorded: "Pagamento da fatura de {card} registrado!",
        pay_cycle_label: "Ciclo de Fatura: {month} / {year}",
        error_duplicate_card: 'Já existe um cartão chamado "{name}".',
        error_unknown_card: 'O cartão "{query}" não existe.',
        error_ambiguous_card: 'Vários cartões correspondem a "{query}": {candidates}.',
        error_unknown_account: 'A conta "{query}" não existe.',
        error_ambiguous_account: 'Várias contas correspondem a "{query}": {candidates}.',
        error_unknown_category: 'A categoria "{query}" não existe.',
        error_ambiguous_category: 'Várias categorias correspondem a "{query}": {candidates}.',
        error_unknown_bill: 'Não há fatura de {card} em {month}/{year}.',
        error_unknown_transaction: "Esta transação não existe mais.",
        error_conflict: "Os dados foram alterados ao mesmo tempo. Tente novamente.",
        error_category_kind_mismatch: "A categoria \"{category}\" não serve para este lançamento. Escolha outra categoria.",
        toast_purchase_replayed: "A compra \"{description}\" já estava registrada; nada foi adicionado.",
        purchase_attempt_kept: "A última tentativa pode já ter sido registrada; enviar de novo não a duplicará, e ela continua na fatura de {bill}.",
        btn_new_purchase: "Nova compra",
        toast_limit_cannot_clear: "O limite de um cartão não pode ser removido depois de definido. Informe um novo limite.",
        pay_error_fallback: "Erro no pagamento",
        pay_error_toast: "Erro ao pagar fatura: {message}",
        revert_confirm_text: "Desfazer o pagamento de {amount} em {date} da fatura de {card} ({month}/{year})?",
        revert_reopen_confirm_text: "A fatura de {card} ({month}/{year}) não tem pagamento para desfazer. Marcá-la de novo como não paga?",
        revert_error_fallback: "Erro ao reverter",
        revert_error_toast: "Erro ao reverter: {message}",
        revert_success: "Pagamento da fatura revertido com sucesso!",
        pay_concluding: "Concluindo o pagamento pendente…",
        pay_pending_kept: "O pagamento pendente não pôde ser confirmado e foi mantido — verifique a conexão e abra Pagar de novo",
        pay_in_progress: "Um pagamento desta fatura ainda está sendo enviado",
        bill_status: "Status da Fatura:",
        status_open: "Aberta",
        status_closed: "Fechada",
        status_paid: "Paga",
        no_card_transactions: "Nenhuma transação registrada nesta fatura para o ciclo selecionado.",
        
        // Cards Dashboard: bill, forms and messages
        cards_select_prompt: "Selecione um Cartão de Crédito",
        cycle_and_bill: "Ciclo & Fatura",
        bill_tab_past: "Passada",
        bill_tab_current: "Atual",
        bill_tab_future: "Futura",
        bill_tab_past_month: "Passada ({month})",
        bill_tab_current_month: "Atual ({month})",
        bill_tab_future_month: "Futura ({month})",
        bill_total_label: "Total da Fatura ({currency})",
        linked_transactions: "Lançamentos Vinculados",
        sort_by: "Ordenar:",
        new_charge: "Novo Lançamento",
        tx_search_placeholder: "Buscar por descrição, categoria, tags ou observações...",
        no_bill_transactions: "Nenhum lançamento encontrado para esta fatura.",
        no_search_results: "Nenhum resultado encontrado para \"{term}\".",
        tx_count_one: "{count} lançamento",
        tx_count_many: "{count} lançamentos",
        ph_charge_description: "Ex: Supermercado",
        label_target_bill: "Fatura de Destino",
        bill_cycle_auto: "Automática (Baseada na data)",
        label_charge_notes: "Observação / Notas da Transação",
        ph_charge_notes: "Escreva observações sobre este lançamento...",
        label_tags_csv: "Tags (separadas por vírgula)",
        ph_charge_tags: "ex: viagem, mercado, lazer",
        btn_add: "Adicionar",
        ph_card_name: "Ex: Nu Ultravioleta",
        ph_closing_day: "ex: 5",
        ph_due_day: "ex: 15",
        label_limit: "Limite",
        reassign_title: "Mudar Fatura do Lançamento",
        reassign_link_label: "Vincular a Fatura de",
        btn_save_change: "Salvar Alteração",
        tx_move_bill: "Mover Fatura",
        bill_paid_notice: "Fatura Paga",
        cat_payment: "Pagamento",
        cat_uncategorized: "Sem Categoria",
        select_placeholder: "Selecionar...",
        pay_card_bill_label: "Cartão / Fatura",
        pay_account_label: "Débito na Conta Corrente",
        pay_date_label: "Data do Pagamento",
        pay_confirm: "Confirmar Pagamento",
        toast_load_error: "Erro ao carregar dados dos cartões e contas.",
        toast_bill_error: "Erro ao carregar os detalhes da fatura.",
        bill_connection_error: "Erro de conexão com o servidor",
        toast_purchase_added: "Compra \"{description}\" adicionada com sucesso!",
        toast_purchase_error: "Erro ao adicionar: {message}",
        toast_purchase_card_gone: "Este cartão não existe mais; a compra não foi enviada.",
        purchase_create_fallback: "Falha ao criar transação",
        toast_card_created: "Cartão \"{name}\" criado com sucesso!",
        toast_card_create_error: "Erro ao criar cartão: {message}",
        card_create_fallback: "Falha ao criar cartão de crédito",
        toast_card_updated: "Cartão \"{name}\" atualizado com sucesso!",
        toast_card_update_error: "Erro ao editar cartão: {message}",
        card_update_fallback: "Falha ao editar cartão de crédito",
        toast_reassigned: "Fatura do lançamento reatribuída com sucesso!",
        toast_reassign_error: "Erro ao reatribuir: {message}",
        reassign_fallback: "Falha ao mudar fatura",
        toast_charge_confirmed: "Transação \"{description}\" confirmada com sucesso!",
        toast_confirm_error: "Erro ao confirmar: {message}",
        confirm_fallback: "Erro ao confirmar transação",
        confirm_delete_charge: "Deseja excluir definitivamente o lançamento \"{description}\"?",
        toast_charge_deleted: "Lançamento \"{description}\" excluído com sucesso!",
        toast_delete_error: "Erro ao excluir: {message}",
        delete_fallback: "Erro ao excluir transação",
        bill_total_title: "Total da Fatura",
        
        // Dashboards Manager Dashboard
        dashboards_title: "Monitor de Dashboards",
        dashboards_subtitle: "Liste, visualize o código fonte e envie dashboards para o servidor do patty",
        col_dashboard: "Dashboard",
        col_last_update: "Última Atualização",
        btn_view_source: "Ver Código",
        btn_download: "Baixar HTML",
        upload_new_dashboard: "Enviar Novo Dashboard",
        placeholder_dashboard_name: "Nome do Dashboard (ex: pending)",
        upload_instructions: "Selecione ou solte o arquivo HTML aqui para upload",
        btn_upload: "Fazer Upload",
        modal_source_title: "Código Fonte HTML",
        
        // Tags Management
        menu_tags: "Tags",
        tags_title: "Gerenciar Tags",
        tags_subtitle: "Gerencie as tags utilizadas para rotular e categorizar suas transações",
        panel_title_tags: "Tags Ativas",
        btn_new_tag: "Nova Tag",
        label_tag_name: "Nome da Tag",
        placeholder_tag_name: "Ex: trabalho, viagem, reembolso",
        empty_tags_message: "Nenhuma tag cadastrada.",
        btn_save: "Salvar",
        btn_cancel: "Cancelar",
        toast_success_tag_created: 'Tag "{name}" criada com sucesso!',
        toast_success_tag_deleted: 'Tag "{name}" excluída com sucesso!',
        confirm_delete_tag: 'Deseja realmente excluir a tag "{name}"?\n(Esta ação removerá a tag de todas as transações vinculadas)'
    },
    es: {
        // Sidebar Menu
        tooltip_overview: "Vista General",
        tooltip_pending: "Pendientes",
        tooltip_comparative: "Comparativo",
        tooltip_projections: "Proyecciones",
        tooltip_accounts: "Cuentas Bancárias",
        tooltip_cards: "Tarjetas de Crédito",
        menu_categories: "Categorías",
        menu_dashboards: "Dashboards",
        
        // Month names
        january: "Enero", february: "Febrero", march: "Marzo", april: "Abril", may: "Mayo", june: "Junio",
        july: "Julio", august: "Agosto", september: "Septiembre", october: "Octubre", november: "Noviembre", december: "Diciembre",
        
        // General UI terms
        reference_label: "Referencia:",
        day_sun: "Dom", day_mon: "Lun", day_tue: "Mar", day_wed: "Mié", day_thu: "Jue", day_fri: "Vie", day_sat: "Sáb",
        paid: "Pagado", unpaid: "No Pagado", active: "Activo", inactive: "Inactivo",
        
        // Overview Dashboard
        overview_title: "Vista General",
        overview_subtitle: "Resumen financiero mensual, calendario y accesos rápidos",
        accounts_balance: "Saldo en Cuentas",
        expenses_month: "Gastos del Mes",
        card_bills: "Facturas de Tarjeta",
        incomes_month: "Ingresos del Mes",
        final_projection: "Proyección Final:",
        recent_transactions: "Transacciones Recientes",
        due_calendar: "Calendario de Pagos",
        expenses_distribution: "Distribución de Gastos",
        quick_shortcuts: "Accesos Rápidos",
        new_transaction: "Nueva Transacción",
        new_transfer: "Nueva Transferencia",
        new_category: "Nueva Categoría",
        new_card: "Nueva Tarjeta",
        new_account: "Nueva Cuenta",
        no_expenses_month: "No hay gastos registrados este mes.",
        no_recent_transactions: "No se encontraron transacciones recientes.",
        no_dues_period: "Sin vencimientos en este período.",
        income: "Ingreso",
        expense: "Gasto",
        paid_reconciled: "Pagado / Conciliado",
        
        // Projections / Heatmap Dashboard
        projections_title: "Proyección de Recurrencias y Cuotas",
        projections_subtitle: "Mapeo visual avanzado y proyección de recurrencias y cuotas activas para los próximos meses",
        projection_label: "Proyección:",
        months_3: "3 Meses",
        months_6: "6 Meses",
        months_9: "9 Meses",
        months_12: "12 Meses",
        heatmap_income_title: "Ingresos Recurrentes / Cuotas",
        heatmap_expense_title: "Gastos Recurrentes / Cuotas",
        total: "Total",
        no_recurrent_incomes: "Ningún ingreso recurrente o en cuotas activo en el semestre seleccionado.",
        no_recurrent_expenses: "Ningún gasto recurrente o en cuotas activo en el semestre seleccionado.",
        modal_details_title: "Detalle de Proyecciones",
        modal_details_subtitle: "Detalles de transacciones proyectadas para la categoría y mes",
        col_date: "Fecha",
        col_desc: "Descripción",
        col_value: "Valor",
        col_status: "Estado",
        btn_close: "Cerrar",
        
        // Comparative Dashboard
        comparative_title: "Dashboard Comparativo",
        comparative_subtitle: "Análisis y comparación mensual de ingresos vs gastos y límites por categoría",
        month_summary_title: "Resumen del Mes",
        cat_spending_title: "Gastos por Categoría",
        card_limits_title: "Presupuestos y Límites de Categorías",
        col_category: "Categoría",
        col_limit: "Límite de Presupuesto",
        col_spent: "Gastado",
        col_status_limit: "Estado",
        col_percentage: "Porcentaje",
        within_limit: "Dentro del Límite",
        exceeded: "Excedido",
        reception: "Ingresos",
        deduction: "Gastos",
        net_balance: "Saldo Neto",
        performance: "Salud Financiera",
        no_spending_month: "No hay gastos registrados por categoría este mes.",
        
        // Accounts Dashboard
        accounts_title: "Cuentas Bancarias",
        accounts_subtitle: "Administre cuentas, consulte saldos y revise extractos",
        active_account_statement: "Extracto de Cuenta",
        btn_new_transaction: "Nueva Transacción",
        btn_new_transfer: "Nueva Transferencia",
        search_description_placeholder: "Escriba para filtrar...",
        filter_type_label: "Tipo",
        filter_type_all: "Todos",
        filter_type_income: "Ingresos",
        filter_type_expense: "Gastos",
        col_actions: "Acciones",
        action_confirm: "Confirmar",
        action_edit: "Editar",
        action_delete: "Eliminar",
        no_transactions_account: "No hay transacciones registradas en esta cuenta en el mes seleccionado.",
        confirm_delete_title: "¿Está seguro de eliminar definitivamente esta transacción?",
        modal_new_tx_title: "Nueva Transacción",
        modal_new_transfer_title: "Nueva Transferencia",
        label_account: "Cuenta",
        label_description: "Descripción",
        label_value: "Valor",
        label_date: "Fecha",
        label_category: "Categoría / Subcategoría",
        label_type: "Tipo",
        label_status: "Estado",
        status_pending: "Pendiente",
        status_confirmed: "Pagado / Confirmado",
        label_origin: "Cuenta Origen",
        label_destination: "Cuenta Destino",
        modal_confirm_tx_title: "Confirmar Transacción",
        label_confirm_date: "Fecha de Confirmación",
        btn_edit_card: "Editar Tarjeta",
        btn_create_card: "Crear Tarjeta",
        modal_add_card_title: "Nueva Tarjeta de Crédito",
        modal_edit_card_title: "Editar Tarjeta de Crédito",
        label_card_name: "Nombre de la Tarjeta",
        label_closing_day: "Corte",
        label_due_day: "Vencimiento",
        label_currency: "Moneda",
        label_payment_account: "Cuenta Principal",
        design_preview: "Vista Previa de Diseño",
        card_label: "Tarjeta",
        
        // Pending Dashboard
        pending_title: "Transacciones Pendientes",
        pending_subtitle: "Monitoreo y confirmación rápida de transacciones pendientes o futuras",
        pending_kpi_total: "Total Pendiente",
        pending_kpi_incomes: "Ingresos Pendientes",
        pending_kpi_expenses: "Gastos Pendientes",
        pending_chart_incomes: "Tendencia de Ingresos Pendientes",
        pending_chart_expenses: "Tendencia de Gastos Pendientes",
        btn_confirm: "Confirmar",
        btn_edit: "Editar",
        btn_delete: "Eliminar",
        no_pending_transactions: "No se encontraron transacciones pendientes en este período.",
        toast_success_confirm: "¡Transacción confirmada con éxito!",
        
        // Categories Dashboard
        categories_title: "Gestión de Categorías",
        categories_subtitle: "Visualice, busque y gestione categorías y subcategorías en árbol",
        btn_new_category: "Nueva Categoría",
        search_category_placeholder: "Buscar categorías...",
        col_type: "Tipo",
        col_actions_cat: "Acciones",
        subcategories_label: "Subcategorías",
        no_subcategories: "Ninguna subcategoría registrada.",
        modal_new_cat_title: "Nueva Categoría",
        modal_new_subcat_title: "Nueva Subcategoría",
        label_name: "Nombre",
        label_color: "Color",
        label_parent_category: "Categoría Padre (Solo Lectura)",
        toast_success_cat: "¡Categoría creada con éxito!",
        toast_success_subcat: "¡Subcategoría creada con éxito!",
        
        // Cards Dashboard
        cards_title: "Tarjetas de Crédito",
        cards_subtitle: "Gestione tarjetas de crédito, límites y facturas",
        card_bill_details: "Detalle de Factura",
        btn_pay_bill: "Pagar Factura",
        btn_revert_payment: "Revertir Pago",
        bill_paid_label: "Pago",
        bill_paid_of: "Pagado {paid} de {total}",
        bill_remaining_label: "Restante",
        pay_remaining_label: "Restante por Pagar",
        pay_amount_label: "Monto a Pagar Ahora",
        revert_modal_title: "Revertir Pago",
        revert_payment_label: "Pago a revertir",
        revert_confirm: "Revertir",
        toast_payment_recorded: "Pago de la factura de {card} registrado.",
        pay_cycle_label: "Ciclo de factura: {month} / {year}",
        error_duplicate_card: 'Ya existe una tarjeta llamada "{name}".',
        error_unknown_card: 'La tarjeta "{query}" no existe.',
        error_ambiguous_card: 'Varias tarjetas coinciden con "{query}": {candidates}.',
        error_unknown_account: 'La cuenta "{query}" no existe.',
        error_ambiguous_account: 'Varias cuentas coinciden con "{query}": {candidates}.',
        error_unknown_category: 'La categoría "{query}" no existe.',
        error_ambiguous_category: 'Varias categorías coinciden con "{query}": {candidates}.',
        error_unknown_bill: 'No hay factura de {card} en {month}/{year}.',
        error_unknown_transaction: "Esta transacción ya no existe.",
        error_conflict: "Los datos cambiaron al mismo tiempo. Inténtalo de nuevo.",
        error_category_kind_mismatch: "La categoría \"{category}\" no sirve para este movimiento. Elige otra categoría.",
        toast_purchase_replayed: "La compra \"{description}\" ya estaba registrada; no se agregó nada.",
        purchase_attempt_kept: "El último intento puede estar ya registrado; enviar de nuevo no lo duplicará, y sigue en la factura de {bill}.",
        btn_new_purchase: "Nueva compra",
        toast_limit_cannot_clear: "El límite de una tarjeta no se puede quitar una vez definido. Indica un nuevo límite.",
        pay_error_fallback: "Error en el pago",
        pay_error_toast: "Error al pagar la factura: {message}",
        revert_confirm_text: "¿Deshacer el pago de {amount} del {date} de la factura de {card} ({month}/{year})?",
        revert_reopen_confirm_text: "La factura de {card} ({month}/{year}) no tiene pago que deshacer. ¿Marcarla de nuevo como no pagada?",
        revert_error_fallback: "Error al revertir",
        revert_error_toast: "Error al revertir: {message}",
        revert_success: "¡Pago de la factura revertido con éxito!",
        pay_concluding: "Concluyendo el pago pendiente…",
        pay_pending_kept: "El pago pendiente no pudo confirmarse y se conservó — revise la conexión y abra Pagar de nuevo",
        pay_in_progress: "Un pago de esta factura aún se está enviando",
        bill_status: "Estado de la Factura:",
        status_open: "Abierta",
        status_closed: "Cerrada",
        status_paid: "Pagada",
        no_card_transactions: "Ninguna transacción registrada en esta factura para el ciclo seleccionado.",
        
        // Cards Dashboard: bill, forms and messages
        cards_select_prompt: "Seleccione una Tarjeta de Crédito",
        cycle_and_bill: "Ciclo y Factura",
        bill_tab_past: "Pasada",
        bill_tab_current: "Actual",
        bill_tab_future: "Futura",
        bill_tab_past_month: "Pasada ({month})",
        bill_tab_current_month: "Actual ({month})",
        bill_tab_future_month: "Futura ({month})",
        bill_total_label: "Total de la Factura ({currency})",
        linked_transactions: "Transacciones Vinculadas",
        sort_by: "Ordenar:",
        new_charge: "Nuevo Lanzamiento",
        tx_search_placeholder: "Buscar por descripción, categoría, etiquetas u observaciones...",
        no_bill_transactions: "Ninguna transacción encontrada para esta factura.",
        no_search_results: "Ningún resultado encontrado para \"{term}\".",
        tx_count_one: "{count} lanzamiento",
        tx_count_many: "{count} lanzamientos",
        ph_charge_description: "Ej: Supermercado",
        label_target_bill: "Factura de Destino",
        bill_cycle_auto: "Automática (Según la fecha)",
        label_charge_notes: "Observación / Notas de la Transacción",
        ph_charge_notes: "Escriba observaciones sobre este lanzamiento...",
        label_tags_csv: "Etiquetas (separadas por coma)",
        ph_charge_tags: "ej: viaje, mercado, ocio",
        btn_add: "Agregar",
        ph_card_name: "Ej: Nu Ultravioleta",
        ph_closing_day: "ej: 5",
        ph_due_day: "ej: 15",
        label_limit: "Límite",
        reassign_title: "Cambiar Factura del Lanzamiento",
        reassign_link_label: "Vincular a la Factura de",
        btn_save_change: "Guardar Cambio",
        tx_move_bill: "Mover Factura",
        bill_paid_notice: "Factura Pagada",
        cat_payment: "Pago",
        cat_uncategorized: "Sin Categoría",
        select_placeholder: "Seleccionar...",
        pay_card_bill_label: "Tarjeta / Factura",
        pay_account_label: "Débito en la Cuenta Corriente",
        pay_date_label: "Fecha del Pago",
        pay_confirm: "Confirmar Pago",
        toast_load_error: "Error al cargar los datos de tarjetas y cuentas.",
        toast_bill_error: "Error al cargar los detalles de la factura.",
        bill_connection_error: "Error de conexión con el servidor",
        toast_purchase_added: "¡Compra \"{description}\" agregada con éxito!",
        toast_purchase_error: "Error al agregar: {message}",
        toast_purchase_card_gone: "Esta tarjeta ya no existe; la compra no se envió.",
        purchase_create_fallback: "Error al crear la transacción",
        toast_card_created: "¡Tarjeta \"{name}\" creada con éxito!",
        toast_card_create_error: "Error al crear la tarjeta: {message}",
        card_create_fallback: "Error al crear la tarjeta de crédito",
        toast_card_updated: "¡Tarjeta \"{name}\" actualizada con éxito!",
        toast_card_update_error: "Error al editar la tarjeta: {message}",
        card_update_fallback: "Error al editar la tarjeta de crédito",
        toast_reassigned: "¡Factura del lanzamiento reasignada con éxito!",
        toast_reassign_error: "Error al reasignar: {message}",
        reassign_fallback: "Error al cambiar la factura",
        toast_charge_confirmed: "¡Transacción \"{description}\" confirmada con éxito!",
        toast_confirm_error: "Error al confirmar: {message}",
        confirm_fallback: "Error al confirmar la transacción",
        confirm_delete_charge: "¿Desea eliminar definitivamente el lanzamiento \"{description}\"?",
        toast_charge_deleted: "¡Lanzamiento \"{description}\" eliminado con éxito!",
        toast_delete_error: "Error al eliminar: {message}",
        delete_fallback: "Error al eliminar la transacción",
        bill_total_title: "Total de la Factura",
        
        // Dashboards Manager Dashboard
        dashboards_title: "Gestor de Dashboards",
        dashboards_subtitle: "Liste, vea el código fuente y suba dashboards al servidor de patty",
        col_dashboard: "Dashboard",
        col_last_update: "Última Actualización",
        btn_view_source: "Ver Código",
        btn_download: "Descargar HTML",
        upload_new_dashboard: "Subir Nuevo Dashboard",
        placeholder_dashboard_name: "Nombre del Dashboard (ej: pending)",
        upload_instructions: "Seleccione o arrastre el archivo HTML aquí para subir",
        btn_upload: "Subir Dashboard",
        modal_source_title: "Código Fuente HTML",
        
        // Tags Management
        menu_tags: "Etiquetas",
        tags_title: "Administrar Etiquetas",
        tags_subtitle: "Administre las etiquetas utilizadas para etiquetar y organizar sus transacciones",
        panel_title_tags: "Etiquetas Activas",
        btn_new_tag: "Nueva Etiqueta",
        label_tag_name: "Nombre de la Etiqueta",
        placeholder_tag_name: "Ej: trabajo, viaje, reembolso",
        empty_tags_message: "No hay etiquetas registradas.",
        btn_save: "Guardar",
        btn_cancel: "Cancelar",
        toast_success_tag_created: '¡Etiqueta "{name}" creada con éxito!',
        toast_success_tag_deleted: '¡Etiqueta "{name}" eliminada con éxito!',
        confirm_delete_tag: '¿Realmente deseja eliminar la etiqueta "{name}"?\n(Esta acción eliminará la etiqueta de todas las transacciones vinculadas)'
    }
};

const text = window.PATTY.i18n(TRANSLATIONS);


// What the shell's text.translate() does not cover: tooltips, the month and heatmap selects, and the custom selects.
function translateWidgets() {
    const translated = key => {
        const word = text.t(key);
        return word === key ? null : word;
    };

    document.querySelectorAll('[data-i18n-tooltip]').forEach(el => {
        const word = translated(el.getAttribute('data-i18n-tooltip'));
        if (word) el.setAttribute('data-tooltip', word);
    });

    const monthSelects = [
        document.getElementById('month-select'),
        document.getElementById('start-month-select')
    ];
    monthSelects.forEach(monthSelect => {
        if (monthSelect) {
            const monthKeys = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
            Array.from(monthSelect.options).forEach((opt, idx) => {
                const word = translated(monthKeys[idx]);
                if (word) opt.textContent = word;
            });
        }
    });

    const hmSelect = document.getElementById('heatmap-months-select');
    if (hmSelect) {
        Array.from(hmSelect.options).forEach(opt => {
            const word = translated(`months_${opt.value}`);
            if (word) opt.textContent = word;
        });
    }

    if (typeof initCustomSelects === 'function') {
        initCustomSelects();
    }
}

// Custom Select Component implementation
function initCustomSelects() {
    document.querySelectorAll('select.select-custom').forEach(select => {
        if (select.nextElementSibling && select.nextElementSibling.classList.contains('select-container-custom')) {
            // Already initialized, just sync selected value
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
        
        // Match specific element custom min-widths
        if (select.id === 'heatmap-months-select') {
            container.style.minWidth = '110px';
        } else if (select.id === 'year-select') {
            container.style.minWidth = '90px';
        } else if (select.id === 'filter-type') {
            container.style.minWidth = '130px';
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
                    select.dispatchEvent(new Event('change', { bubbles: true }));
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
        
        // Watch for dynamic options updates
        const observer = new MutationObserver(() => {
            syncSelected();
        });
        observer.observe(select, { childList: true, subtree: true });
        
        setTimeout(syncSelected, 200);
        setTimeout(syncSelected, 1000);
    });
}

function closeCustomSelects() {
    document.querySelectorAll('.select-container-custom').forEach(el => {
        el.classList.remove('open');
    });
}

        
        fetchInitialData();
        flatpickr("input[type='date']", {
            locale: "pt",
            dateFormat: "Y-m-d",
            altInput: true,
            altFormat: "d/m/Y",
            allowInput: true,
            disableMobile: true
        });
        
        text.translate();
        translateWidgets();
        [
            'bill-workspace', 'bill-statement', 'modal-add-tx', 'modal-add-card', 'modal-edit-card', 'modal-reassign',
            'modal-revert-payment', 'modal-pay-bill', 'modal-confirm-tx',
        ].forEach((id) => window.PATTY.delegate(document.getElementById(id), ACTIONS));
        window.PATTY.listenWhileOnScreen('click', closeCustomSelects);

// ADR-027 Live-update listener
window.onAppDataChanged = function(entities) {
    var affected = entities.some(function(tag) {
        return ['creditCard', 'transaction', 'account', 'bill', 'category', 'tag'].indexOf(tag) !== -1;
    });
    if (affected) {
        console.log("cards refetching due to entity change:", entities);
        fetchInitialData();
    }
};
});
