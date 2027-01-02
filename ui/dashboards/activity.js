/* global flatpickr -- the shell's vendor head */
window.PATTY.definePage('activity', function () {
const ACTIONS = {
    click: {
        'toggle': (control) => toggleAction(control.dataset.id),
        'show-record': (control, event) => {
            event.preventDefault();
            return showRecord(control.dataset.id, control.dataset.name);
        },
        'leave-record': () => leaveRecord(),
        'more-changes': (control) => loadChanges(control.dataset.id),
        'load-older': () => loadOlder(),
        'refresh': () => loadActivity(),
        'clear-filters': () => clearFilters(),
        'clear-day': (control) => clearDay(control.dataset.id),
    },
    change: { 'filter': () => applyFilters() },
};

const CHANGES_PATH = '/api/changes';
const ACTIONS_PER_PAGE = 20;
const CHANGES_PER_PAGE = 20;
// Several writes in a row are one look for new activity.
const CHECK_DELAY_MS = 400;
const CHECK_MAX_WAIT_MS = 2000;
const READ_TIMEOUT_MS = 15000;
const LOADING_KEY = 'loading';
// The filters that also narrow which changes of an opened action are read.
const NARROWING_KEYS = ['type', 'record'];
const FILTER_KEYS = ['who', 'via', 'from', 'to', 'type', 'record'];
const RECORD_TYPES = [
    'transaction', 'account', 'credit_card', 'bill', 'budget', 'tag', 'category', 'recurring_rule', 'investment_event',
    'asset', 'asset_price', 'currency_rate', 'dashboard', 'settings', 'merchant', 'merchant_rule',
];
const OWNER_VIA = 'owner';
const BROWSER_VIA = 'session';
const VIAS = [BROWSER_VIA, 'token', 'stdio', OWNER_VIA];
const CREATED = 'created';
const EDITED = 'edited';
const DELETED = 'deleted';
const SETTINGS = 'settings';
const MISSING = '—';
const MONEY_FIELDS = ['amount', 'initialBalance', 'limit', 'price', 'unitCost', 'fees'];
// The price of one unit often differs from another only past the cents.
const UNIT_PRICE_FIELDS = ['price', 'unitCost'];
const NUMBER_FIELDS = ['quantity', 'rate', 'ratioFrom', 'ratioTo'];
const DAY_FIELDS = ['date', 'closeDate', 'dueDate', 'nextDue'];
const INSTANT_FIELDS = ['asOf'];
const YEAR_MONTH_FIELDS = ['startMonth', 'endMonth'];
const ENUM_FIELDS = ['type', 'status', 'period', 'kind', 'assetClass', 'pricing', 'language'];
// What names a new or deleted record on its line, the first ones it has.
const MAIN_FIELDS = [
    'amount', 'price', 'rate', 'limit', 'initialBalance', 'quantity', 'date', 'nextDue', 'type', 'account',
    'creditCard', 'category', 'period', 'language', 'baseCurrency',
];
const MAIN_FIELD_COUNT = 3;
const NUMBER_FORMAT = { maximumFractionDigits: 8 };
const CLOCK = { hour: '2-digit', minute: '2-digit' };
const MONTH_NAMING_YEAR = 2023;
const MONTH_NAMING_DAY = 15;

let filters = {};
let filtersBeforeRecord = {};
let recordName = '';
let actions = [];
let callers = [];
let nextCursor = null;
let hasOlderPages = false;
const olderReads = {};
let opened = {};
let listTicket = 0;
let pendingCheck = null;
let pendingSince = null;
let isChecking = false;
let isCheckDue = false;
let drawnWho = '';

const listElement = document.getElementById('activity-list');
const stateElement = document.getElementById('activity-state');
const whoSelect = document.getElementById('filter-who');
const fromInput = document.getElementById('filter-from');
const toInput = document.getElementById('filter-to');
const typeSelect = document.getElementById('filter-type');
const olderButton = document.getElementById('activity-more');
const newNotice = document.getElementById('activity-new');
const dayInputs = { [fromInput.id]: fromInput, [toInput.id]: toInput };

const toggleId = (id) => `activity-toggle-${id}`;
const nameId = (id) => `activity-name-${id}`;
const moreChangesId = (id) => `activity-more-changes-${id}`;
const loadError = () => text.t('load_error');
const hasFilters = () => Object.keys(filters).length > 0;

const escapeHtml = window.PATTY.escapeHtml;

function filtersOfAddress() {
    const params = new URLSearchParams(window.location.search);
    const found = {};
    FILTER_KEYS.forEach((key) => {
        const value = params.get(key);
        if (value) found[key] = value;
    });
    if (found.type && !RECORD_TYPES.includes(found.type)) delete found.type;
    if (found.via && !VIAS.includes(found.via)) delete found.via;
    return found;
}

function queryOf(extra) {
    return new URLSearchParams(Object.assign({}, filters, extra)).toString();
}

function keepInAddress() {
    const query = queryOf({});
    window.history.replaceState(null, '', window.location.pathname + (query ? `?${query}` : ''));
}

function refusal(words) {
    return Object.assign(new Error(words), { isRefusal: true });
}

// Only a refusal is in our words: what a browser says of a failed request is not shown.
function wordsOf(err) {
    return err.isRefusal ? err.message : loadError();
}

async function fetchChanges(query) {
    const address = query ? `${CHANGES_PATH}?${query}` : CHANGES_PATH;
    const res = await fetch(address, { signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
    if (!res.ok) throw refusal(await window.PATTY.refusal(res, { fallback: loadError() }));
    return res.json();
}

function fetchPage(extra) {
    return fetchChanges(queryOf(Object.assign({ limit: ACTIONS_PER_PAGE }, extra)));
}

function reportFailure(err) {
    console.error('Error loading the activity:', err);
    window.PATTY.toast(wordsOf(err), 'error');
}

function signatureOf(items) {
    return items.map((action) => `${action.id}:${action.changeCount}`).join(' ');
}

function showPage(page, draw = render) {
    actions = page.items;
    callers = page.callers || callers;
    nextCursor = page.nextCursor || null;
    hasOlderPages = false;
    opened = {};
    newNotice.hidden = true;
    draw();
}

function showState(message) {
    stateElement.textContent = message;
    stateElement.hidden = message === '';
}

async function loadActivity() {
    const isActiveFragment = window.PATTY.current();
    const ticket = ++listTicket;
    showState(text.t(LOADING_KEY));
    // The cursor on screen belongs to the list being replaced.
    nextCursor = null;
    olderButton.hidden = true;
    try {
        const page = await fetchPage({});
        if (isActiveFragment() && ticket === listTicket) showPage(page);
    } catch (err) {
        if (!isActiveFragment() || ticket !== listTicket) return;
        hasOlderPages = false;
        actions = [];
        opened = {};
        render();
        showState(wordsOf(err));
        reportFailure(err);
    }
}

async function loadOlder() {
    const isActiveFragment = window.PATTY.current();
    const ticket = listTicket;
    olderReads[ticket] = (olderReads[ticket] || 0) + 1;
    try {
        const page = await fetchPage({ cursor: nextCursor });
        if (!isActiveFragment() || ticket !== listTicket) return;
        const known = new Set(actions.map((action) => action.id));
        actions = actions.concat(page.items.filter((action) => !known.has(action.id)));
        nextCursor = page.nextCursor || null;
        hasOlderPages = true;
        render();
    } catch (err) {
        if (isActiveFragment() && ticket === listTicket) reportFailure(err);
    } finally {
        olderReads[ticket] -= 1;
    }
}

// Someone new can write without changing what the filtered list shows.
function takeCallers(page) {
    if (!page.callers || JSON.stringify(page.callers) === JSON.stringify(callers)) return;
    callers = page.callers;
    renderFilters();
}

// Something changed. The list is replaced only while nothing the person opened or loaded would be lost.
async function lookForNewActivity(isActiveFragment) {
    const ticket = listTicket;
    try {
        const page = await fetchPage({});
        if (!isActiveFragment() || ticket !== listTicket) return;
        takeCallers(page);
        if (page.items.length === 0 && actions.length === 0) return showState(emptyText());
        if (signatureOf(page.items) === signatureOf(actions.slice(0, ACTIONS_PER_PAGE))) return;
        if (hasOlderPages || olderReads[ticket] > 0 || Object.keys(opened).length > 0) {
            newNotice.hidden = false;
            return;
        }
        listTicket += 1;
        showPage(page, renderKeepingFocus);
    } catch (err) {
        console.error('Could not look for new activity:', err);
    }
}

// One look at a time: what changes while one is on its way asks for another after it.
async function checkForNewActivity(isActiveFragment) {
    if (isChecking) {
        isCheckDue = true;
        return;
    }
    isChecking = true;
    await lookForNewActivity(isActiveFragment);
    isChecking = false;
    if (isCheckDue && isActiveFragment()) {
        isCheckDue = false;
        await checkForNewActivity(isActiveFragment);
    }
}

function scheduleCheck() {
    const isActiveFragment = window.PATTY.current();
    clearTimeout(pendingCheck);
    if (pendingSince === null) pendingSince = Date.now();
    const longest = pendingSince + CHECK_MAX_WAIT_MS - Date.now();
    pendingCheck = setTimeout(() => {
        pendingSince = null;
        if (isActiveFragment()) checkForNewActivity(isActiveFragment);
    }, Math.max(0, Math.min(CHECK_DELAY_MS, longest)));
}

function changesQuery(id, cursor) {
    const narrowing = NARROWING_KEYS.filter((key) => filters[key]).map((key) => [key, filters[key]]);
    return new URLSearchParams(
        Object.assign({ action: id, limit: CHANGES_PER_PAGE }, Object.fromEntries(narrowing), cursor ? { cursor } : {}),
    ).toString();
}

// An action that is no longer there was cleared elsewhere.
function addChanges(entry, page) {
    const [action] = page.items;
    if (action) {
        entry.changes = entry.changes.concat(action.changes);
        entry.total = action.changeCount;
    }
    entry.isGone = !action;
    entry.nextCursor = page.nextCursor || null;
    entry.isLoaded = true;
    entry.isLoading = false;
}

// Drawing the list again replaces the control that had the keyboard.
function renderKeepingFocus(fallbackId) {
    const focused = document.activeElement && document.activeElement.id;
    render();
    if (!focused) return;
    const control = document.getElementById(focused) || document.getElementById(fallbackId);
    if (control) control.focus({ preventScroll: true });
}

async function loadChanges(id) {
    const entry = opened[id];
    if (!entry || entry.isLoading) return;
    const isActiveFragment = window.PATTY.current();
    const isStillOpen = () => isActiveFragment() && opened[id] === entry;
    entry.isLoading = true;
    try {
        const page = await fetchChanges(changesQuery(id, entry.nextCursor));
        if (!isStillOpen()) return;
        addChanges(entry, page);
        renderKeepingFocus(toggleId(id));
    } catch (err) {
        if (!isStillOpen()) return;
        if (entry.isLoaded) entry.isLoading = false;
        else {
            delete opened[id];
            render();
        }
        reportFailure(err);
    }
}

function toggleAction(id) {
    const wasOpen = Boolean(opened[id]);
    if (wasOpen) delete opened[id];
    else opened[id] = { changes: [], total: 0, nextCursor: null, isLoading: false, isLoaded: false, isGone: false };
    render();
    document.getElementById(toggleId(id)).focus();
    return wasOpen ? undefined : loadChanges(id);
}

function reload() {
    keepInAddress();
    renderFilters();
    return loadActivity();
}

function showRecord(id, name) {
    if (!filters.record) filtersBeforeRecord = filters;
    filters = { record: id };
    recordName = name;
    return reload();
}

function leaveRecord() {
    filters = filtersBeforeRecord;
    filtersBeforeRecord = {};
    recordName = '';
    return reload();
}

function clearFilters() {
    filters = {};
    return reload();
}

// Without the change event a picker sends by default, so that drawing the filters does not apply them again.
function setDay(input, day) {
    const picker = input._flatpickr;
    if (!picker) input.value = day;
    else if (day) picker.setDate(day, false);
    else picker.clear(false);
}

function clearDay(inputId) {
    setDay(dayInputs[inputId], '');
    return applyFilters();
}

function callerFilters({ who, via }) {
    return Object.assign(who ? { who } : {}, via ? { via } : {});
}

function applyFilters() {
    // The option drawn for an address may say more than the address did.
    const chosen = whoSelect.value === drawnWho ? callerFilters(filters) : JSON.parse(whoSelect.value || '{}');
    const next = Object.assign(
        filters.record ? { record: filters.record } : {},
        chosen,
        fromInput.value ? { from: fromInput.value } : {},
        toInput.value ? { to: toInput.value } : {},
        typeSelect.value ? { type: typeSelect.value } : {},
    );
    // A date picker reports the same value more than once.
    if (new URLSearchParams(next).toString() === queryOf({})) return undefined;
    filters = next;
    return reload();
}

function whoText(caller) {
    if (caller.via === OWNER_VIA) return text.t('who_owner');
    return caller.name || viaText(caller.via);
}

function viaText(via) {
    return text.t(`via_${via}`);
}

function callerValue(caller) {
    return JSON.stringify(caller.name ? { who: caller.name, via: caller.via } : { via: caller.via });
}

function isFilteredCaller(caller) {
    if (!filters.who && !filters.via) return false;
    const sameName = !filters.who || (caller.name || '').toLowerCase() === filters.who.toLowerCase();
    return sameName && (!filters.via || caller.via === filters.via);
}

function optionHtml(value, label, isSelected) {
    return `<option value="${escapeHtml(value)}"${isSelected ? ' selected' : ''}>${escapeHtml(label)}</option>`;
}

function renderFilters() {
    const isShared = (name) => callers.filter((caller) => caller.name === name).length > 1;
    const callerLabel = (caller) =>
        caller.name && isShared(caller.name) ? `${caller.name} · ${viaText(caller.via)}` : whoText(caller);
    const known = callers.find(isFilteredCaller);
    // Someone the address names and the history does not stays chosen, so that another filter does not drop them.
    const asked = !known && (filters.who || filters.via) ? { via: filters.via, name: filters.who } : null;
    const selected = known || asked;
    whoSelect.innerHTML =
        optionHtml('', text.t('filter_everyone'), !selected) +
        callers
            .concat(asked || [])
            .map((caller) => optionHtml(callerValue(caller), callerLabel(caller), caller === selected))
            .join('');
    drawnWho = selected ? callerValue(selected) : '';
    whoSelect.value = drawnWho;
    typeSelect.innerHTML =
        optionHtml('', text.t('filter_all_types'), !filters.type) +
        RECORD_TYPES.map((type) => optionHtml(type, capitalize(text.t(`record_${type}_many`)), type === filters.type)).join('');
    typeSelect.value = filters.type || '';
    setDay(fromInput, filters.from || '');
    setDay(toInput, filters.to || '');
    Object.entries(dayInputs).forEach(([id, input]) => {
        document.getElementById(`${id}-clear`).hidden = !input.value;
    });
    const isRecordView = Boolean(filters.record);
    document.getElementById('activity-filters').hidden = isRecordView;
    document.getElementById('activity-record').hidden = !isRecordView;
    document.getElementById('activity-clear-filters').hidden = !hasFilters();
}

function capitalize(words) {
    return words.charAt(0).toUpperCase() + words.slice(1);
}

function timeText(at) {
    const day = new Date(at).toDateString();
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const time = () => window.PATTY.formatDateTime(at, CLOCK);
    if (day === new Date().toDateString()) return text.fill('today', { time: time() });
    if (day === yesterday.toDateString()) return text.fill('yesterday', { time: time() });
    return window.PATTY.formatDateTime(at);
}

function labelText(change) {
    if (change.type === SETTINGS) return text.t('record_settings_one');
    const kind = change.eventType ? enumText('type', change.eventType) : '';
    const at = change.asOf ? window.PATTY.formatDateTime(change.asOf) : '';
    return [kind, change.label, at].filter(Boolean).join(' ');
}

function textOr(key, fallback) {
    const word = text.t(key);
    return word === key ? fallback() : word;
}

function enumText(field, value) {
    return textOr(`value_${field}_${value}`, () => String(value));
}

function fieldLabel(change, field) {
    return textOr(`field_${change.type}_${field}`, () => text.t(`field_${field}`));
}

// The two sides of an edit that also changed the currency are each in their own.
function currencyOf(change, side) {
    const currency = change.fields.find((entry) => entry.field === 'currency');
    return (currency && currency[side]) || change.currency;
}

function monthText(month) {
    const day = `${MONTH_NAMING_YEAR}-${String(month).padStart(2, '0')}-${MONTH_NAMING_DAY}`;
    return window.PATTY.formatDate(day, { month: 'long' });
}

function yearMonthText(yearMonth) {
    return window.PATTY.formatDate(`${yearMonth}-${MONTH_NAMING_DAY}`, { month: 'long', year: 'numeric' });
}

function valueText(change, entry, side) {
    const value = entry[side];
    const field = entry.field;
    if (value === undefined) return MISSING;
    if (typeof value === 'object') return value.name;
    if (MONEY_FIELDS.includes(field)) {
        const currency = currencyOf(change, side);
        const digits = UNIT_PRICE_FIELDS.includes(field) ? NUMBER_FORMAT : undefined;
        return currency
            ? window.PATTY.formatMoney(value, currency, digits)
            : window.PATTY.formatNumber(value, NUMBER_FORMAT);
    }
    if (NUMBER_FIELDS.includes(field)) return window.PATTY.formatNumber(value, NUMBER_FORMAT);
    if (DAY_FIELDS.includes(field)) return window.PATTY.formatDate(value);
    if (INSTANT_FIELDS.includes(field)) return window.PATTY.formatDateTime(value);
    if (field === 'month') return monthText(value);
    if (YEAR_MONTH_FIELDS.includes(field)) return yearMonthText(value);
    if (ENUM_FIELDS.includes(field)) return enumText(field, value);
    return String(value);
}

function setText(entry) {
    const names = (references) => references.map((reference) => reference.name).join(', ');
    const parts = [];
    if (entry.added) parts.push(text.fill('set_added', { names: names(entry.added) }));
    if (entry.removed) parts.push(text.fill('set_removed', { names: names(entry.removed) }));
    if (entry.more) parts.push(text.fill('set_more', { n: entry.more }));
    return parts.join('; ');
}

function fieldText(change, entry) {
    if (entry.contentChanged) return text.t('content_changed');
    if (entry.added || entry.removed) return setText(entry);
    if (change.change === CREATED) return valueText(change, entry, 'to');
    if (change.change === DELETED) return valueText(change, entry, 'from');
    return `${valueText(change, entry, 'from')} → ${valueText(change, entry, 'to')}`;
}

function lineFields(change) {
    if (change.change === EDITED) {
        const named = (entry) => `${fieldLabel(change, entry.field).toLowerCase()}: ${fieldText(change, entry)}`;
        // "content changed" already names its field.
        return change.fields.map((entry) => (entry.contentChanged ? fieldText(change, entry) : named(entry)));
    }
    return MAIN_FIELDS.map((field) => change.fields.find((entry) => entry.field === field))
        // A budget is named by its category: saying it again adds nothing.
        .filter((entry) => entry && (entry.to || entry.from || {}).name !== change.label)
        .slice(0, MAIN_FIELD_COUNT)
        .map((entry) => fieldText(change, entry));
}

function nameHtml(change, linkId, words) {
    const name = labelText(change);
    const address = `?record=${encodeURIComponent(change.id)}`;
    const id = linkId ? ` id="${escapeHtml(linkId)}"` : '';
    return `<a class="activity-name"${id} href="${escapeHtml(address)}" data-action="show-record" data-id="${escapeHtml(change.id)}" data-name="${escapeHtml(name)}">${escapeHtml(words || name)}</a>`;
}

function headingHtml(change, linkId) {
    if (change.type === SETTINGS) return nameHtml(change, linkId, capitalize(settingsChangedText()));
    const kind = ` <span class="activity-kind">(${escapeHtml(text.t(`record_${change.type}_one`))})</span>`;
    return `${escapeHtml(text.t(`change_${change.change}`))} ${nameHtml(change, linkId)}${kind}`;
}

function settingsChangedText() {
    return text.t('changed_settings');
}

function countsText(counts) {
    const parts = counts.map(({ type, change, count }) => {
        // There is one set of preferences: how many is no news.
        if (type === SETTINGS) return settingsChangedText();
        return text.fill(`count_${change}`, { n: count, what: text.t(`record_${type}_${count === 1 ? 'one' : 'many'}`) });
    });
    return capitalize(parts.join(', '));
}

function summaryHtml(action) {
    const total = action.counts.reduce((sum, each) => sum + each.count, 0);
    const [change] = action.changes;
    if (total !== 1 || !change) return escapeHtml(countsText(action.counts));
    const fields = lineFields(change);
    return headingHtml(change, nameId(action.id)) + (fields.length > 0 ? `: ${escapeHtml(fields.join('; '))}` : '');
}

function changeHtml(change) {
    const badge = change.detail ? ` <span class="activity-badge">${escapeHtml(text.t('badge_detail'))}</span>` : '';
    const fields = change.fields
        .map((entry) => `<dt>${escapeHtml(fieldLabel(change, entry.field))}</dt><dd>${escapeHtml(fieldText(change, entry))}</dd>`)
        .join('');
    return `<div class="activity-change">${headingHtml(change)}${badge}<dl class="activity-fields">${fields}</dl></div>`;
}

function detailsHtml(id) {
    const entry = opened[id];
    if (!entry) return '';
    const left = entry.total - entry.changes.length;
    const more = entry.nextCursor
        ? `<button type="button" class="btn-action-secondary activity-more" id="${escapeHtml(moreChangesId(id))}" data-action="more-changes" data-id="${escapeHtml(id)}">${escapeHtml(left > 0 ? text.fill('btn_more_changes', { n: left }) : text.t('btn_load_older'))}</button>`
        : '';
    const state = (key) => `<p class="state">${escapeHtml(text.t(key))}</p>`;
    const loading = entry.isLoaded ? '' : state(LOADING_KEY);
    const gone = entry.isGone ? state('action_gone') : '';
    return `<div class="activity-details">${loading}${entry.changes.map(changeHtml).join('')}${gone}${more}</div>`;
}

function actionHtml(action) {
    const id = escapeHtml(action.id);
    const isOpen = Boolean(opened[action.id]);
    const label = escapeHtml(text.t(isOpen ? 'btn_hide_details' : 'btn_show_details'));
    return `<li class="activity-item">
        <div class="activity-line" data-action="toggle" data-id="${id}">
            <span class="activity-time">${escapeHtml(timeText(action.at))}</span>
            <span class="activity-who">${escapeHtml(whoText(action.caller))}</span>
            <span class="activity-what">${summaryHtml(action)}</span>
            <button type="button" class="activity-toggle" id="${escapeHtml(toggleId(action.id))}" data-action="toggle" data-id="${id}" aria-expanded="${isOpen}" aria-label="${label}" title="${label}"><i class="fa-solid fa-chevron-${isOpen ? 'up' : 'down'}"></i></button>
        </div>
        ${detailsHtml(action.id)}
    </li>`;
}

// The name of the record on screen, also for a page opened from its address.
function renderRecordTitle() {
    if (!filters.record) return;
    const change = actions.flatMap((action) => action.changes).find((each) => each.id === filters.record);
    const name = recordName || (change ? labelText(change) : text.t('this_record'));
    document.getElementById('activity-record-title').textContent = text.fill('record_history', { name });
}

function emptyText() {
    if (!hasFilters()) return text.t('empty');
    const isBrowser = (caller) => caller.via === BROWSER_VIA;
    const known = callers.filter((caller) => isFilteredCaller(caller));
    const mayBeBrowser = filters.who && (known.length === 0 || known.some(isBrowser));
    return mayBeBrowser && callers.some((caller) => isBrowser(caller) && !caller.name)
        ? text.fill('empty_named', { who: text.t('filter_who'), browser: viaText(BROWSER_VIA) })
        : text.t('empty_filtered');
}

function render() {
    renderFilters();
    renderRecordTitle();
    listElement.innerHTML = actions.map(actionHtml).join('');
    olderButton.hidden = nextCursor === null;
    showState(actions.length > 0 ? '' : emptyText());
}

const TRANSLATIONS = {
    en: {
        activity_title: 'Activity',
        activity_subtitle: 'What was added, edited and deleted in your records, when and by whom',
        link_clear_history: 'Clear history',
        history_start_note: 'History starts on the day PATTY was updated to a version that records it.',
        filter_who: 'Who',
        filter_from: 'From',
        filter_to: 'To',
        filter_type: 'Record type',
        filter_everyone: 'Everyone',
        filter_all_types: 'All types',
        date_placeholder: 'YYYY-MM-DD',
        btn_clear_date: 'Clear date',
        btn_clear_filters: 'Clear filters',
        btn_all_activity: 'All activity',
        record_history: 'History of {name}',
        this_record: 'one record',
        new_activity: 'There is new activity.',
        btn_show_new: 'Show it',
        btn_load_older: 'Load more',
        btn_more_changes: 'Load more changes ({n} left)',
        btn_show_details: 'Show details',
        btn_hide_details: 'Hide details',
        action_gone: 'This is no longer in the history.',
        loading: 'Loading…',
        load_error: 'Could not load the activity.',
        empty: 'Nothing yet. Changes to your records will show here.',
        empty_filtered: 'Nothing matches these filters.',
        empty_named: 'Nothing matches these filters. Newer changes made in the browser carry no name: to see them, choose “{browser}” in “{who}”.',
        today: 'Today {time}',
        yesterday: 'Yesterday {time}',
        who_owner: 'On this computer',
        via_owner: 'On this computer',
        via_session: 'Signed in on the web',
        via_token: 'Access token',
        via_stdio: 'Connected app',
        change_created: 'Added',
        change_edited: 'Edited',
        change_deleted: 'Deleted',
        count_created: 'added {n} {what}',
        count_edited: 'edited {n} {what}',
        count_deleted: 'deleted {n} {what}',
        badge_detail: 'made on the way',
        changed_settings: 'changed preferences',
        content_changed: 'content changed',
        set_added: 'added {names}',
        set_removed: 'removed {names}',
        set_more: 'and {n} more',
        record_transaction_one: 'transaction',
        record_transaction_many: 'transactions',
        record_account_one: 'account',
        record_account_many: 'accounts',
        record_credit_card_one: 'credit card',
        record_credit_card_many: 'credit cards',
        record_bill_one: 'bill',
        record_bill_many: 'bills',
        record_budget_one: 'budget',
        record_budget_many: 'budgets',
        record_tag_one: 'tag',
        record_tag_many: 'tags',
        record_category_one: 'category',
        record_category_many: 'categories',
        record_recurring_rule_one: 'recurring entry',
        record_recurring_rule_many: 'recurring entries',
        record_investment_event_one: 'investment event',
        record_investment_event_many: 'investment events',
        record_asset_one: 'asset',
        record_asset_many: 'assets',
        record_asset_price_one: 'asset price',
        record_asset_price_many: 'asset prices',
        record_currency_rate_one: 'exchange rate',
        record_currency_rate_many: 'exchange rates',
        record_dashboard_one: 'dashboard',
        record_dashboard_many: 'dashboards',
        record_settings_one: 'preferences',
        record_settings_many: 'preferences',
        record_merchant_one: 'merchant',
        record_merchant_many: 'merchants',
        record_merchant_rule_one: 'learned category',
        record_merchant_rule_many: 'learned categories',
        field_account: 'Account',
        field_amount: 'Amount',
        field_asOf: 'As of',
        field_asset: 'Asset',
        field_assetClass: 'Asset class',
        field_bill: 'Bill',
        field_budget_kind: 'Kind',
        field_cashAccount: 'Cash account',
        field_category: 'Category',
        field_closeDate: 'Closing date',
        field_closingDay: 'Closing day',
        field_content: 'Content',
        field_creditCard: 'Credit card',
        field_currency: 'Currency',
        field_date: 'Date',
        field_description: 'Description',
        field_dueDate: 'Due date',
        field_dueDay: 'Due day',
        field_endMonth: 'Until',
        field_exchange: 'Exchange',
        field_fees: 'Fees',
        field_from: 'From currency',
        field_initialBalance: 'Initial balance',
        field_kind: 'Kind',
        field_language: 'Language',
        field_baseCurrency: 'Base currency',
        field_limit: 'Limit',
        field_merchant: 'Merchant',
        field_merchants: 'Merchants',
        field_month: 'Month',
        field_name: 'Name',
        field_nextDue: 'Next due date',
        field_note: 'Note',
        field_parent: 'Parent category',
        field_paymentAccount: 'Payment account',
        field_period: 'Period',
        field_price: 'Price',
        field_pricing: 'Pricing',
        field_quantity: 'Quantity',
        field_rate: 'Rate',
        field_ratioFrom: 'Split ratio from',
        field_ratioTo: 'Split ratio to',
        field_source: 'Source',
        field_startMonth: 'From',
        field_status: 'Status',
        field_subCategory: 'Subcategory',
        field_symbol: 'Symbol',
        field_tags: 'Tags',
        field_to: 'To currency',
        field_toAccount: 'Destination account',
        field_transactions: 'Transactions',
        field_type: 'Type',
        field_unitCost: 'Unit cost',
        field_year: 'Year',
        value_type_expense: 'Expense',
        value_type_income: 'Income',
        value_type_transfer: 'Transfer',
        value_type_checking: 'Checking',
        value_type_savings: 'Savings',
        value_type_wallet: 'Wallet',
        value_type_investment: 'Investment',
        value_type_credit: 'Credit',
        value_type_opening: 'Opening',
        value_type_buy: 'Buy',
        value_type_sell: 'Sale',
        value_type_split: 'Split',
        value_status_pending: 'Pending',
        value_status_effective: 'Effective',
        value_status_open: 'Open',
        value_status_closed: 'Closed',
        value_status_paid: 'Paid',
        value_period_weekly: 'Weekly',
        value_period_monthly: 'Monthly',
        value_period_yearly: 'Yearly',
        value_kind_expense: 'Expenses',
        value_kind_income: 'Income',
        value_kind_both: 'Expenses and income',
        value_kind_ongoing: 'Ongoing',
        value_kind_temporary: 'Temporary',
        value_assetClass_stock: 'Stock',
        value_assetClass_etf: 'ETF',
        value_assetClass_reit: 'REIT',
        value_assetClass_bdr: 'BDR',
        value_assetClass_fixed_income: 'Fixed income',
        value_pricing_market: 'Market quote',
        value_pricing_manual: 'Set by hand',
        value_language_en: 'English',
        value_language_es: 'Español',
        value_language_pt: 'Português',
    },
    pt: {
        activity_title: 'Atividade',
        activity_subtitle: 'O que foi incluído, editado e excluído nos seus registros, quando e por quem',
        link_clear_history: 'Apagar histórico',
        history_start_note: 'O histórico começa no dia em que o PATTY foi atualizado para uma versão que o registra.',
        filter_who: 'Quem',
        filter_from: 'De',
        filter_to: 'Até',
        filter_type: 'Tipo de registro',
        filter_everyone: 'Todos',
        filter_all_types: 'Todos os tipos',
        date_placeholder: 'AAAA-MM-DD',
        btn_clear_date: 'Limpar data',
        btn_clear_filters: 'Limpar filtros',
        btn_all_activity: 'Toda a atividade',
        record_history: 'Histórico de {name}',
        this_record: 'um registro',
        new_activity: 'Há atividade nova.',
        btn_show_new: 'Mostrar',
        btn_load_older: 'Carregar mais',
        btn_more_changes: 'Carregar mais alterações (faltam {n})',
        btn_show_details: 'Mostrar detalhes',
        btn_hide_details: 'Ocultar detalhes',
        action_gone: 'Isto não está mais no histórico.',
        loading: 'Carregando…',
        load_error: 'Não foi possível carregar a atividade.',
        empty: 'Nada ainda. As alterações nos seus registros aparecem aqui.',
        empty_filtered: 'Nada corresponde a esses filtros.',
        empty_named: 'Nada corresponde a esses filtros. As alterações mais novas feitas no navegador não têm nome: para vê-las, escolha “{browser}” em “{who}”.',
        today: 'Hoje {time}',
        yesterday: 'Ontem {time}',
        who_owner: 'Neste computador',
        via_owner: 'Neste computador',
        via_session: 'Login no navegador',
        via_token: 'Token de acesso',
        via_stdio: 'Aplicativo conectado',
        change_created: 'Incluiu',
        change_edited: 'Editou',
        change_deleted: 'Excluiu',
        count_created: 'incluiu {n} {what}',
        count_edited: 'editou {n} {what}',
        count_deleted: 'excluiu {n} {what}',
        badge_detail: 'feito no caminho',
        changed_settings: 'alterou preferências',
        content_changed: 'conteúdo alterado',
        set_added: 'incluídos: {names}',
        set_removed: 'removidos: {names}',
        set_more: 'e mais {n}',
        record_transaction_one: 'lançamento',
        record_transaction_many: 'lançamentos',
        record_account_one: 'conta',
        record_account_many: 'contas',
        record_credit_card_one: 'cartão de crédito',
        record_credit_card_many: 'cartões de crédito',
        record_bill_one: 'fatura',
        record_bill_many: 'faturas',
        record_budget_one: 'orçamento',
        record_budget_many: 'orçamentos',
        record_tag_one: 'tag',
        record_tag_many: 'tags',
        record_category_one: 'categoria',
        record_category_many: 'categorias',
        record_recurring_rule_one: 'recorrência',
        record_recurring_rule_many: 'recorrências',
        record_investment_event_one: 'evento de investimento',
        record_investment_event_many: 'eventos de investimento',
        record_asset_one: 'ativo',
        record_asset_many: 'ativos',
        record_asset_price_one: 'cotação',
        record_asset_price_many: 'cotações',
        record_currency_rate_one: 'taxa de câmbio',
        record_currency_rate_many: 'taxas de câmbio',
        record_dashboard_one: 'dashboard',
        record_dashboard_many: 'dashboards',
        record_settings_one: 'preferências',
        record_settings_many: 'preferências',
        record_merchant_one: 'estabelecimento',
        record_merchant_many: 'estabelecimentos',
        record_merchant_rule_one: 'categoria aprendida',
        record_merchant_rule_many: 'categorias aprendidas',
        field_account: 'Conta',
        field_amount: 'Valor',
        field_asOf: 'Referência',
        field_asset: 'Ativo',
        field_assetClass: 'Classe do ativo',
        field_bill: 'Fatura',
        field_budget_kind: 'Tipo',
        field_cashAccount: 'Conta do dinheiro',
        field_category: 'Categoria',
        field_closeDate: 'Data de fechamento',
        field_closingDay: 'Dia de fechamento',
        field_content: 'Conteúdo',
        field_creditCard: 'Cartão de crédito',
        field_currency: 'Moeda',
        field_date: 'Data',
        field_description: 'Descrição',
        field_dueDate: 'Vencimento',
        field_dueDay: 'Dia de vencimento',
        field_endMonth: 'Até',
        field_exchange: 'Bolsa',
        field_fees: 'Taxas',
        field_from: 'Moeda de origem',
        field_initialBalance: 'Saldo inicial',
        field_kind: 'Uso',
        field_language: 'Idioma',
        field_baseCurrency: 'Moeda base',
        field_limit: 'Limite',
        field_merchant: 'Estabelecimento',
        field_merchants: 'Estabelecimentos',
        field_month: 'Mês',
        field_name: 'Nome',
        field_nextDue: 'Próximo vencimento',
        field_note: 'Observação',
        field_parent: 'Categoria principal',
        field_paymentAccount: 'Conta de pagamento',
        field_period: 'Período',
        field_price: 'Preço',
        field_pricing: 'Cotação',
        field_quantity: 'Quantidade',
        field_rate: 'Taxa',
        field_ratioFrom: 'Proporção: de',
        field_ratioTo: 'Proporção: para',
        field_source: 'Fonte',
        field_startMonth: 'Desde',
        field_status: 'Situação',
        field_subCategory: 'Subcategoria',
        field_symbol: 'Símbolo',
        field_tags: 'Tags',
        field_to: 'Moeda de destino',
        field_toAccount: 'Conta de destino',
        field_transactions: 'Lançamentos',
        field_type: 'Tipo',
        field_unitCost: 'Custo unitário',
        field_year: 'Ano',
        value_type_expense: 'Despesa',
        value_type_income: 'Receita',
        value_type_transfer: 'Transferência',
        value_type_checking: 'Conta corrente',
        value_type_savings: 'Poupança',
        value_type_wallet: 'Carteira',
        value_type_investment: 'Investimento',
        value_type_credit: 'Crédito',
        value_type_opening: 'Posição inicial',
        value_type_buy: 'Compra',
        value_type_sell: 'Venda',
        value_type_split: 'Desdobramento',
        value_status_pending: 'Pendente',
        value_status_effective: 'Efetivado',
        value_status_open: 'Aberta',
        value_status_closed: 'Fechada',
        value_status_paid: 'Paga',
        value_period_weekly: 'Semanal',
        value_period_monthly: 'Mensal',
        value_period_yearly: 'Anual',
        value_kind_expense: 'Despesas',
        value_kind_income: 'Receitas',
        value_kind_both: 'Despesas e receitas',
        value_kind_ongoing: 'Contínuo',
        value_kind_temporary: 'Temporário',
        value_assetClass_stock: 'Ação',
        value_assetClass_etf: 'ETF',
        value_assetClass_reit: 'Fundo imobiliário (REIT)',
        value_assetClass_bdr: 'BDR',
        value_assetClass_fixed_income: 'Renda fixa',
        value_pricing_market: 'Cotação de mercado',
        value_pricing_manual: 'Informada à mão',
        value_language_en: 'English',
        value_language_es: 'Español',
        value_language_pt: 'Português',
    },
    es: {
        activity_title: 'Actividad',
        activity_subtitle: 'Qué se añadió, editó y eliminó en tus registros, cuándo y quién lo hizo',
        link_clear_history: 'Borrar historial',
        history_start_note: 'El historial empieza el día en que PATTY se actualizó a una versión que lo registra.',
        filter_who: 'Quién',
        filter_from: 'Desde',
        filter_to: 'Hasta',
        filter_type: 'Tipo de registro',
        filter_everyone: 'Todos',
        filter_all_types: 'Todos los tipos',
        date_placeholder: 'AAAA-MM-DD',
        btn_clear_date: 'Borrar fecha',
        btn_clear_filters: 'Quitar filtros',
        btn_all_activity: 'Toda la actividad',
        record_history: 'Historial de {name}',
        this_record: 'un registro',
        new_activity: 'Hay actividad nueva.',
        btn_show_new: 'Mostrar',
        btn_load_older: 'Cargar más',
        btn_more_changes: 'Cargar más cambios (faltan {n})',
        btn_show_details: 'Mostrar detalles',
        btn_hide_details: 'Ocultar detalles',
        action_gone: 'Esto ya no está en el historial.',
        loading: 'Cargando…',
        load_error: 'No se pudo cargar la actividad.',
        empty: 'Todavía no hay nada. Los cambios en tus registros aparecen aquí.',
        empty_filtered: 'Nada coincide con estos filtros.',
        empty_named: 'Nada coincide con estos filtros. Los cambios más nuevos hechos en el navegador no tienen nombre: para verlos, elige “{browser}” en “{who}”.',
        today: 'Hoy {time}',
        yesterday: 'Ayer {time}',
        who_owner: 'En este equipo',
        via_owner: 'En este equipo',
        via_session: 'Sesión en el navegador',
        via_token: 'Token de acceso',
        via_stdio: 'Aplicación conectada',
        change_created: 'Añadió',
        change_edited: 'Editó',
        change_deleted: 'Eliminó',
        count_created: 'añadió {n} {what}',
        count_edited: 'editó {n} {what}',
        count_deleted: 'eliminó {n} {what}',
        badge_detail: 'hecho de paso',
        changed_settings: 'cambió las preferencias',
        content_changed: 'contenido modificado',
        set_added: 'añadidos: {names}',
        set_removed: 'quitados: {names}',
        set_more: 'y {n} más',
        record_transaction_one: 'transacción',
        record_transaction_many: 'transacciones',
        record_account_one: 'cuenta',
        record_account_many: 'cuentas',
        record_credit_card_one: 'tarjeta de crédito',
        record_credit_card_many: 'tarjetas de crédito',
        record_bill_one: 'factura',
        record_bill_many: 'facturas',
        record_budget_one: 'presupuesto',
        record_budget_many: 'presupuestos',
        record_tag_one: 'etiqueta',
        record_tag_many: 'etiquetas',
        record_category_one: 'categoría',
        record_category_many: 'categorías',
        record_recurring_rule_one: 'recurrencia',
        record_recurring_rule_many: 'recurrencias',
        record_investment_event_one: 'evento de inversión',
        record_investment_event_many: 'eventos de inversión',
        record_asset_one: 'activo',
        record_asset_many: 'activos',
        record_asset_price_one: 'cotización',
        record_asset_price_many: 'cotizaciones',
        record_currency_rate_one: 'tasa de cambio',
        record_currency_rate_many: 'tasas de cambio',
        record_dashboard_one: 'dashboard',
        record_dashboard_many: 'dashboards',
        record_settings_one: 'preferencias',
        record_settings_many: 'preferencias',
        record_merchant_one: 'comercio',
        record_merchant_many: 'comercios',
        record_merchant_rule_one: 'categoría aprendida',
        record_merchant_rule_many: 'categorías aprendidas',
        field_account: 'Cuenta',
        field_amount: 'Importe',
        field_asOf: 'Referencia',
        field_asset: 'Activo',
        field_assetClass: 'Clase de activo',
        field_bill: 'Factura',
        field_budget_kind: 'Tipo',
        field_cashAccount: 'Cuenta del dinero',
        field_category: 'Categoría',
        field_closeDate: 'Fecha de cierre',
        field_closingDay: 'Día de cierre',
        field_content: 'Contenido',
        field_creditCard: 'Tarjeta de crédito',
        field_currency: 'Moneda',
        field_date: 'Fecha',
        field_description: 'Descripción',
        field_dueDate: 'Vencimiento',
        field_dueDay: 'Día de vencimiento',
        field_endMonth: 'Hasta',
        field_exchange: 'Bolsa',
        field_fees: 'Comisiones',
        field_from: 'Moneda de origen',
        field_initialBalance: 'Saldo inicial',
        field_kind: 'Uso',
        field_language: 'Idioma',
        field_baseCurrency: 'Moneda base',
        field_limit: 'Límite',
        field_merchant: 'Comercio',
        field_merchants: 'Comercios',
        field_month: 'Mes',
        field_name: 'Nombre',
        field_nextDue: 'Próximo vencimiento',
        field_note: 'Nota',
        field_parent: 'Categoría principal',
        field_paymentAccount: 'Cuenta de pago',
        field_period: 'Periodo',
        field_price: 'Precio',
        field_pricing: 'Cotización',
        field_quantity: 'Cantidad',
        field_rate: 'Tasa',
        field_ratioFrom: 'Proporción: de',
        field_ratioTo: 'Proporción: a',
        field_source: 'Fuente',
        field_startMonth: 'Desde',
        field_status: 'Estado',
        field_subCategory: 'Subcategoría',
        field_symbol: 'Símbolo',
        field_tags: 'Etiquetas',
        field_to: 'Moneda de destino',
        field_toAccount: 'Cuenta de destino',
        field_transactions: 'Transacciones',
        field_type: 'Tipo',
        field_unitCost: 'Costo unitario',
        field_year: 'Año',
        value_type_expense: 'Gasto',
        value_type_income: 'Ingreso',
        value_type_transfer: 'Transferencia',
        value_type_checking: 'Cuenta corriente',
        value_type_savings: 'Ahorros',
        value_type_wallet: 'Billetera',
        value_type_investment: 'Inversión',
        value_type_credit: 'Crédito',
        value_type_opening: 'Posición inicial',
        value_type_buy: 'Compra',
        value_type_sell: 'Venta',
        value_type_split: 'Desdoblamiento',
        value_status_pending: 'Pendiente',
        value_status_effective: 'Efectuado',
        value_status_open: 'Abierta',
        value_status_closed: 'Cerrada',
        value_status_paid: 'Pagada',
        value_period_weekly: 'Semanal',
        value_period_monthly: 'Mensual',
        value_period_yearly: 'Anual',
        value_kind_expense: 'Gastos',
        value_kind_income: 'Ingresos',
        value_kind_both: 'Gastos e ingresos',
        value_kind_ongoing: 'Continuo',
        value_kind_temporary: 'Temporal',
        value_assetClass_stock: 'Acción',
        value_assetClass_etf: 'ETF',
        value_assetClass_reit: 'Fondo inmobiliario (REIT)',
        value_assetClass_bdr: 'BDR',
        value_assetClass_fixed_income: 'Renta fija',
        value_pricing_market: 'Cotización de mercado',
        value_pricing_manual: 'Indicada a mano',
        value_language_en: 'English',
        value_language_es: 'Español',
        value_language_pt: 'Português',
    },
};

const text = window.PATTY.i18n(TRANSLATIONS);

text.translate();
window.PATTY.delegate(document.getElementById('activity-panel'), ACTIONS);
// The page that clears the history exists only with sign-in on, which is when the shell has its session controls.
document.getElementById('activity-clear').hidden = !document.querySelector('.sidebar-tokens');
filters = filtersOfAddress();
[fromInput, toInput].forEach((input) =>
    flatpickr(input, {
        dateFormat: 'Y-m-d',
        locale: window.PATTY.locale.startsWith('en') ? 'default' : window.PATTY.locale.slice(0, 2),
        disableMobile: true,
    }),
);
renderFilters();
loadActivity();

// Every write is activity, whichever record it was on.
window.onAppDataChanged = function () {
    scheduleCheck();
};
});
