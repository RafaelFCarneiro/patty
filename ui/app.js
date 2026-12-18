// PATTY app shell client (ADR-027 Phase 1) — vanilla JS, no build step. Renders the dashboard
// menu from GET /api/dashboards, loads the selected dashboard's fragment from
// GET /api/dashboards/:name, and injects it into #content. Client-side navigation between
// dashboards never reloads the page. ADR-027 Phase 3 adds live update: one EventSource for the
// life of the page (fragment swaps never reopen it), forwarding each message to whichever
// fragment is currently loaded via the window.onAppDataChanged contract (see connectEvents
// below) — the shell knows nothing about a fragment's own sections, only that one may want to
// know when data changed.
(function () {
  'use strict';

  // Everything a dashboard keeps in sessionStorage lives under this prefix. Signing out wipes it, so the next person
  // on the tab inherits no attempt, description or amount (the sign-in pages do the same on load).
  var SESSION_KEY_PREFIX = 'patty.';
  var LOGOUT_FORM_CLASS = 'sidebar-logout';

  function clearSessionState() {
    try {
      Object.keys(sessionStorage)
        .filter(function (key) {
          return key.indexOf(SESSION_KEY_PREFIX) === 0;
        })
        .forEach(function (key) {
          sessionStorage.removeItem(key);
        });
    } catch {
      // Storage that cannot be read holds nothing to inherit.
    }
  }

  document.addEventListener(
    'submit',
    function (event) {
      if (event.target && event.target.classList && event.target.classList.contains(LOGOUT_FORM_CLASS))
        clearSessionState();
    },
    true,
  );

  window.addEventListener('error', function (e) {
    showDiagnosticError(e.error ? e.error.message + '\n' + e.error.stack : e.message);
  });
  window.addEventListener('unhandledrejection', function (e) {
    showDiagnosticError(
      'Unhandled Promise Rejection: ' + (e.reason ? e.reason.stack || e.reason.message || e.reason : e),
    );
  });

  function showDiagnosticError(message) {
    console.error('DIAGNOSTIC ERROR CAUGHT:', message);
    var errDiv = document.getElementById('shell-diagnostic-error');
    if (!errDiv) {
      errDiv = document.createElement('div');
      errDiv.id = 'shell-diagnostic-error';
      errDiv.style.cssText =
        'position: fixed; top: 10px; right: 10px; left: 10px; background: rgba(220, 38, 38, 0.95); color: #fff; padding: 16px; border-radius: 8px; font-family: monospace; font-size: 12px; z-index: 10000; box-shadow: 0 4px 12px rgba(0,0,0,0.5); white-space: pre-wrap; overflow-y: auto; max-height: 200px; border: 1px solid #ef4444;';
      var closeBtn = document.createElement('button');
      closeBtn.textContent = '✕';
      closeBtn.style.cssText =
        'float: right; background: none; border: none; color: #fff; font-size: 16px; cursor: pointer; margin-left: 10px;';
      closeBtn.onclick = function () {
        errDiv.remove();
      };
      errDiv.appendChild(closeBtn);
      var pre = document.createElement('pre');
      pre.style.margin = '0';
      pre.style.whiteSpace = 'pre-wrap';
      pre.textContent = message;
      errDiv.appendChild(pre);
      document.body.appendChild(errDiv);
    } else {
      var existingPre = errDiv.querySelector('pre');
      if (existingPre) existingPre.textContent += '\n\n' + message;
    }
  }

  var DEFAULT_DASHBOARD_NAME = 'overview';
  var UI_PATH_PREFIX = '/ui/';
  var EVENTS_PATH = '/ui/events';
  var LOGIN_PATH = '/ui/login';
  var HTTP_UNAUTHORIZED = 401;
  var EVENT_SOURCE_CLOSED = 2; // EventSource.CLOSED — the browser gave up retrying
  // Fixed, no backoff: each attempt costs one cheap local /api/status call.
  var RECONNECT_DELAY_MS = 3000;
  // Every entity tag a bundled dashboard listens for (tested against ui/dashboards/*.html); a
  // resync after a gap in the event stream sends all of them so every dashboard refetches.
  var ALL_ENTITY_TAGS = [
    'account',
    'asset_price',
    'bill',
    'budget',
    'category',
    'creditCard',
    'currency_rate',
    'dashboard',
    'investment_event',
    'recurring',
    'tag',
    'transaction',
    'userSettings',
  ];
  var DEFAULT_LANGUAGE = 'en';
  var currentLocale = DEFAULT_LANGUAGE;
  var HTML_LANG_BY_LOCALE = { pt: 'pt-BR', es: 'es', en: 'en-US' };
  var DEFAULT_HTML_LANG = 'en-US';
  var TOAST_CONTAINER_ID = 'shell-toast-container';
  var TOAST_KIND_SUCCESS = 'success';
  var TOAST_ICONS = { success: 'fa-circle-check', error: 'fa-circle-exclamation', info: 'fa-circle-info' };
  var TOAST_VISIBLE_MS = 3500;
  var TOAST_FADE_MS = 400;
  var HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
  var I18N_ATTRIBUTES = [
    ['data-i18n-placeholder', 'placeholder'],
    ['data-i18n-title', 'title'],
    ['data-i18n-aria-label', 'aria-label'],
  ];
  var EMPTY_VALUE = '—';
  var DATE_COMPONENT_OPTIONS = [
    'year',
    'month',
    'day',
    'weekday',
    'hour',
    'minute',
    'second',
    'era',
    'timeZoneName',
    'dayPeriod',
    'fractionalSecondDigits',
  ];
  var THEME_TEXT_VAR = '--text-muted';
  var THEME_GRID_VAR = '--chart-grid';
  var THEME_FONT_VAR = '--font-family';

  var DASHBOARD_ICONS = {
    overview: 'fa-chart-pie',
    accounts: 'fa-building-columns',
    cards: 'fa-credit-card',
    categories: 'fa-sitemap',
    tags: 'fa-tags',
    pending: 'fa-clock',
    projections: 'fa-chart-line',
    comparative: 'fa-scale-balanced',
    dashboards: 'fa-sliders',
    budget: 'fa-bullseye',
  };

  var LOCALIZED_TOOLTIPS = {
    en: {
      overview: 'Overview',
      accounts: 'Bank Accounts',
      cards: 'Credit Cards',
      categories: 'Categories',
      tags: 'Tags',
      pending: 'Pending',
      projections: 'Projections',
      comparative: 'Comparative',
      dashboards: 'Dashboards Manager',
      budget: 'Budget',
    },
    pt: {
      overview: 'Visão Geral',
      accounts: 'Contas Bancárias',
      cards: 'Cartões de Crédito',
      categories: 'Categorias',
      tags: 'Tags',
      pending: 'Pendentes',
      projections: 'Projeções',
      comparative: 'Comparativo',
      dashboards: 'Gerenciador de Dashboards',
      budget: 'Orçamento',
    },
    es: {
      overview: 'Visión General',
      accounts: 'Cuentas Bancarias',
      cards: 'Tarjetas de Crédito',
      categories: 'Categorías',
      tags: 'Tags',
      pending: 'Pendientes',
      projections: 'Proyecciones',
      comparative: 'Comparativo',
      dashboards: 'Gestor de Dashboards',
      budget: 'Presupuesto',
    },
  };

  // Module-scope, not local to connectEvents() — an EventSource with no surviving reference to the
  // object itself risks being garbage-collected in some implementations even with a handler
  // attached, which would silently stop live update. Also guards connectEvents() itself against
  // ever opening a second connection.
  var eventSource = null;
  // Set by onerror, consumed by the next onopen: the stream was down, so events may have been missed.
  var streamErrored = false;
  var reconnectTimer = null;
  var settingsRefresh = Promise.resolve();
  var shellIsReady = false;
  var loadTicket = 0;
  // The dashboards the sidebar was last drawn from, so a language change can redraw its tooltips and labels.
  var menuDashboards = null;

  function htmlLang() {
    return HTML_LANG_BY_LOCALE[currentLocale] || DEFAULT_HTML_LANG;
  }

  function escapeHtml(text) {
    if (text === null || text === undefined) return '';
    return String(text).replace(/[&<>"']/g, function (char) {
      return HTML_ESCAPES[char];
    });
  }

  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  // The language a page's table is read in: the shell's own, when the table family knows it.
  function pageLanguage() {
    return hasOwn(HTML_LANG_BY_LOCALE, currentLocale) ? currentLocale : DEFAULT_LANGUAGE;
  }

  // A page's translation helpers, bound to its own table and to the language at the moment it asks: a request
  // that outlives its page still reads that page's words, whatever dashboard is on screen by then.
  function createI18n(table) {
    var words = table[pageLanguage()] || table[DEFAULT_LANGUAGE] || {};
    function t(key) {
      return hasOwn(words, key) ? words[key] : key;
    }
    function fill(key, values) {
      return t(key).replace(/\{(\w+)\}/g, function (placeholder, name) {
        return hasOwn(values, name) ? String(values[name]) : placeholder;
      });
    }
    function translate(root) {
      var scope = root || document;
      scope.querySelectorAll('[data-i18n]').forEach(function (el) {
        var key = el.getAttribute('data-i18n');
        if (!hasOwn(words, key)) return;
        var icon = el.querySelector('i');
        if (icon) el.innerHTML = icon.outerHTML + ' ' + escapeHtml(words[key]);
        else el.textContent = words[key];
      });
      I18N_ATTRIBUTES.forEach(function (pair) {
        scope.querySelectorAll('[' + pair[0] + ']').forEach(function (el) {
          var key = el.getAttribute(pair[0]);
          if (hasOwn(words, key)) el.setAttribute(pair[1], words[key]);
        });
      });
    }
    return { t: t, fill: fill, translate: translate };
  }

  // One shell-owned container, so a message shows whichever dashboard is on screen when a write completes.
  function showToast(message, kind) {
    var container = document.getElementById(TOAST_CONTAINER_ID);
    if (!container) return;
    var toastKind = kind || TOAST_KIND_SUCCESS;
    var toast = document.createElement('div');
    toast.className = 'toast ' + toastKind;
    toast.innerHTML =
      '<i class="fa-solid ' +
      (TOAST_ICONS[toastKind] || TOAST_ICONS.info) +
      '"></i><span>' +
      escapeHtml(message) +
      '</span>';
    container.appendChild(toast);
    setTimeout(function () {
      toast.style.animation = 'toast-out ' + TOAST_FADE_MS + 'ms ease forwards';
      setTimeout(function () {
        toast.remove();
      }, TOAST_FADE_MS);
    }, TOAST_VISIBLE_MS);
  }

  function isMissingNumber(value) {
    return value === null || value === undefined || Number.isNaN(Number(value));
  }

  function isMissingDate(date) {
    return Number.isNaN(date.getTime());
  }

  // A bare YYYY-MM-DD is a calendar day, not an instant: it parses as UTC and formatDate renders in UTC.
  function dateOf(value) {
    return value instanceof Date ? value : new Date(value === null || value === undefined ? NaN : value);
  }

  function formatNumberWith(tag, value, opts) {
    return isMissingNumber(value) ? EMPTY_VALUE : new Intl.NumberFormat(tag, opts).format(Number(value));
  }

  // dateStyle/timeStyle cannot coexist with component options: the style defaults are dropped only when
  // the caller passes one; any other option (timeZone, hour12, calendar…) merges over them.
  function hasDateComponent(opts) {
    return Object.keys(opts || {}).some(function (key) {
      return DATE_COMPONENT_OPTIONS.indexOf(key) !== -1;
    });
  }

  function formatDateWith(value, base, styleDefaults, opts) {
    var date = dateOf(value);
    if (isMissingDate(date)) return EMPTY_VALUE;
    var defaults = hasDateComponent(opts) ? {} : styleDefaults;
    return new Intl.DateTimeFormat(htmlLang(), Object.assign({}, base, defaults, opts)).format(date);
  }

  function syncLanguage() {
    document.documentElement.lang = htmlLang();
    if (window.Chart && window.Chart.defaults) window.Chart.defaults.locale = htmlLang();
  }

  // The status call resolves the effective locale (configuration override included); a failure keeps the last one.
  function refreshLocale() {
    return fetchJson(Api.status)
      .then(function (status) {
        if (status && status.locale) currentLocale = status.locale;
      })
      .catch(function (err) {
        console.error('Could not refresh the locale:', err);
      })
      .then(syncLanguage);
  }

  // The codes an API refusal carries in `error.code`; a page keys its words by these names.
  var ERROR_CODE = Object.freeze({
    conflict: 'conflict',
    duplicateName: 'duplicate_name',
    inUse: 'in_use',
    validation: 'validation',
    categoryKindMismatch: 'category_kind_mismatch',
    unknownAccount: 'unknown_account',
    ambiguousAccount: 'ambiguous_account',
    unknownCard: 'unknown_card',
    ambiguousCard: 'ambiguous_card',
    unknownCategory: 'unknown_category',
    ambiguousCategory: 'ambiguous_category',
    unknownSubCategory: 'unknown_sub_category',
    ambiguousSubCategory: 'ambiguous_sub_category',
    unknownDashboard: 'unknown_dashboard',
    unknownTransaction: 'unknown_transaction',
    unknownBill: 'unknown_bill',
    confirmationInvalid: 'confirmation_invalid',
    confirmationExpired: 'confirmation_expired',
    confirmationOtherRecord: 'confirmation_other_record',
    recordChanged: 'record_changed',
  });

  // A refused delete confirmation, in the shell's words: the same for every page, so a page needs none of its own.
  var CONFIRMATION_REFUSALS = {
    en: {
      confirmation_invalid: 'This confirmation is no longer valid. Nothing was deleted: try again.',
      confirmation_expired: 'The confirmation expired. Nothing was deleted: try again.',
      confirmation_other_record: 'This confirmation was for another record. Nothing was deleted: try again.',
      record_changed: 'It changed since you were asked. Nothing was deleted: try again to see it as it is now.',
    },
    pt: {
      confirmation_invalid: 'Esta confirmação não é mais válida. Nada foi excluído: tente de novo.',
      confirmation_expired: 'A confirmação expirou. Nada foi excluído: tente de novo.',
      confirmation_other_record: 'Esta confirmação era de outro registro. Nada foi excluído: tente de novo.',
      record_changed: 'Isso mudou desde a pergunta. Nada foi excluído: tente de novo para ver como está agora.',
    },
    es: {
      confirmation_invalid: 'Esta confirmación ya no es válida. No se eliminó nada: inténtalo de nuevo.',
      confirmation_expired: 'La confirmación expiró. No se eliminó nada: inténtalo de nuevo.',
      confirmation_other_record: 'Esta confirmación era de otro registro. No se eliminó nada: inténtalo de nuevo.',
      record_changed:
        'Esto cambió desde la pregunta. No se eliminó nada: inténtalo de nuevo para verlo como está ahora.',
    },
  };

  function confirmationRefusal(code) {
    var table = CONFIRMATION_REFUSALS[pageLanguage()];
    return typeof code === 'string' && Object.hasOwn(table, code) ? table[code] : undefined;
  }

  function isNonBlankText(part) {
    return typeof part === 'string' && part.trim() !== '';
  }

  // The words of a refused request: the page's own words for the error's code, else the reasons the server gives (its
  // issues, then its hint), else the page's generic words. `words` maps a code to a function of the error body.
  function describeRefusal(res, options) {
    return Promise.resolve(res.json())
      .catch(function () {
        return {};
      })
      .then(function (body) {
        var error = (body && body.error) || {};
        var words = options.words || {};
        if (
          typeof error.code === 'string' &&
          Object.hasOwn(words, error.code) &&
          typeof words[error.code] === 'function'
        ) {
          return words[error.code](error);
        }
        var shellWords = confirmationRefusal(error.code);
        if (shellWords !== undefined) return shellWords;
        var issues = Object.hasOwn(error, 'issues') && Array.isArray(error.issues) ? error.issues : [];
        var hint = Object.hasOwn(error, 'hint') ? error.hint : undefined;
        var reasons = issues.concat([hint]).filter(isNonBlankText);
        return reasons.length > 0 ? reasons.join(' ') : options.fallback;
      });
  }

  var PRECONDITION_REQUIRED = 428;

  var JSON_HEADERS = Object.freeze({ 'Content-Type': 'application/json' });

  // A delete in its two steps: the request (`method`, JSON `body`) first answers a 428 with what would go and a
  // confirmation, removing nothing; `approve(wouldDelete)` asks the person, and only on their yes is it sent again
  // with the confirmation. Answers the reply that ended it, or null on a no.
  function deleteAfterPreview(url, request, approve) {
    function send(confirmation) {
      var body = Object.assign({}, request.body, { confirmation: confirmation });
      return fetch(url, { method: request.method, headers: JSON_HEADERS, body: JSON.stringify(body) });
    }
    return Promise.resolve(send(undefined)).then(function (res) {
      if (res.status !== PRECONDITION_REQUIRED) return res;
      return Promise.resolve(res.json()).then(function (preview) {
        return Promise.resolve(approve(preview.wouldDelete)).then(function (approved) {
          return approved === true ? send(preview.confirmation) : null;
        });
      });
    });
  }

  // The fragment-facing API: everything formats with the resolved UI language, never the browser's,
  // and a missing value is EMPTY_VALUE, never a 0 or a 1970 date. Every member reads the current
  // locale and base currency when called, so a reference a fragment holds stays correct after a setting changes.
  function exposeShellApi() {
    syncLanguage();
    applyChartDefaults();
    window.PATTY = {
      get locale() {
        return htmlLang();
      },
      // A function that stays true only while the dashboard load that took it is still the one on screen: after an
      // await a fragment checks it before touching the page, which a reload of the same dashboard has replaced.
      current: function () {
        var ticket = loadTicket;
        return function () {
          return ticket === loadTicket;
        };
      },
      i18n: createI18n,
      errorCode: ERROR_CODE,
      refusal: describeRefusal,
      deleteAfterPreview: deleteAfterPreview,
      escapeHtml: escapeHtml,
      toast: showToast,
      get baseCurrency() {
        return window.BASE_CURRENCY || window.DEFAULT_CURRENCY;
      },
      formatMoney: function (value, currencyCode, opts) {
        if (isMissingNumber(value)) return EMPTY_VALUE;
        return window.formatMoney(value, currencyCode, Object.assign({ locale: htmlLang() }, opts));
      },
      formatNumber: function (value, opts) {
        return formatNumberWith(htmlLang(), value, opts);
      },
      formatDate: function (value, opts) {
        return formatDateWith(value, { timeZone: 'UTC' }, { dateStyle: 'medium' }, opts);
      },
      formatDateTime: function (value, opts) {
        return formatDateWith(value, {}, { dateStyle: 'medium', timeStyle: 'short' }, opts);
      },
    };
  }

  // Chart.js draws on a canvas, which cannot read CSS variables itself: the theme is read from :root.
  function applyChartDefaults() {
    if (!window.Chart || typeof window.getComputedStyle !== 'function') return;
    var theme = window.getComputedStyle(document.documentElement);
    var read = function (name) {
      return String(theme.getPropertyValue(name) || '').trim();
    };
    var defaults = window.Chart.defaults;
    var text = read(THEME_TEXT_VAR);
    var grid = read(THEME_GRID_VAR);
    var font = read(THEME_FONT_VAR);
    if (text) {
      defaults.color = text;
      defaults.plugins.legend.labels.color = text;
    }
    if (grid) defaults.borderColor = grid;
    if (font) defaults.font.family = font;
  }

  var Api = {
    status: '/api/status',
    dashboards: '/api/dashboards',
    currencies: '/api/currencies',
    preferences: '/api/preferences',
    dashboard: function (name) {
      return '/api/dashboards/' + encodeURIComponent(name);
    },
  };

  // Keyed by code — window.formatMoney (ui/money.js) reads this to format a currency Intl's
  // currency mode can't handle correctly: USDC (4 letters) throws, BTC (3 letters, syntactically
  // valid) doesn't throw but silently mis-formats with fiat-shaped precision and no real symbol.
  // Both fall back to this currency's own symbol/decimals instead.
  function indexCurrenciesByCode(currencies) {
    var map = {};
    (currencies || []).forEach(function (c) {
      map[c.code] = c;
    });
    return map;
  }

  function h(tag, props, children) {
    var el = document.createElement(tag);
    if (props) {
      Object.keys(props).forEach(function (key) {
        if (key === 'class') el.className = props[key];
        else if (key === 'text') el.textContent = props[key];
        else el.setAttribute(key, props[key]);
      });
    }
    (children || []).forEach(function (child) {
      if (typeof child === 'string') el.appendChild(document.createTextNode(child));
      else if (child) el.appendChild(child);
    });
    return el;
  }

  function clearNode(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
  }

  function setLoading(el, message) {
    clearNode(el);
    el.appendChild(h('p', { class: 'state', text: message }));
  }

  function setError(el, message) {
    clearNode(el);
    el.appendChild(h('p', { class: 'state state-error', role: 'alert', text: 'Could not load: ' + message }));
  }

  function fetchJson(path) {
    return fetch(path, { headers: { accept: 'application/json' } }).then(function (res) {
      if (res.ok) return res.json();
      return res
        .json()
        .catch(function () {
          return null;
        })
        .then(function (body) {
          var detail = res.statusText;
          if (body && body.error && Array.isArray(body.error.issues) && body.error.issues.length) {
            detail = body.error.issues.join(', ');
          } else if (body && body.error && body.error.code) {
            detail = body.error.code;
          }
          throw new Error('Request failed (' + res.status + '): ' + detail);
        });
    });
  }

  // Only the first path segment after /ui/ names the dashboard — anything past that (there is no
  // such route today) is ignored rather than rejected, so a stray trailing slash still resolves.
  function currentDashboardName() {
    var path = window.location.pathname;
    if (path.indexOf(UI_PATH_PREFIX) !== 0) return DEFAULT_DASHBOARD_NAME;
    var name = path.slice(UI_PATH_PREFIX.length).split('/')[0];
    return name ? decodeURIComponent(name) : DEFAULT_DASHBOARD_NAME;
  }

  function nameFromMenuHref(href) {
    return decodeURIComponent(href.slice(UI_PATH_PREFIX.length));
  }

  // A fragment's <script> tags are inert once injected via innerHTML — replacing each with a
  // freshly created <script> element is what actually triggers execution once it lands back in
  // the live document. The fragment's own script runs its init synchronously at this point (it
  // can't rely on DOMContentLoaded, which only ever fires once for the whole shell page).
  function executeScripts(container) {
    container.querySelectorAll('script').forEach(function (oldScript) {
      // save_dashboard already rejects a src= script server-side (fragments carry zero external
      // references — the shell owns Chart.js now), but a row saved before that check existed
      // could still carry one; never execute it client-side either.
      if (oldScript.hasAttribute('src')) {
        oldScript.remove();
        return;
      }
      var newScript = document.createElement('script');
      for (var i = 0; i < oldScript.attributes.length; i++) {
        var attr = oldScript.attributes[i];
        newScript.setAttribute(attr.name, attr.value);
      }
      newScript.textContent = oldScript.textContent;
      oldScript.replaceWith(newScript);
    });
  }

  function renderFragment(container, html) {
    // The slot is cleared when a load starts (loadDashboard) and again here: a fragment whose own script errors
    // before it registers gets no live update rather than the previous fragment's.
    window.onAppDataChanged = null;
    clearNode(container);
    var temp = document.createElement('div');
    temp.innerHTML = html;
    while (temp.firstChild) container.appendChild(temp.firstChild);
    executeScripts(container);
  }

  // The server marks <body> on a demo database (Feature Design 022 §5); titles set after load keep the prefix.
  function demoTitlePrefix() {
    return document.body.getAttribute('data-instance-kind') === 'demo' ? '[Demo] ' : '';
  }

  function loadDashboard(name) {
    var container = document.getElementById('content');
    window.onAppDataChanged = null;
    setLoading(container, 'Loading dashboard…');
    var ticket = ++loadTicket;
    return fetchJson(Api.dashboard(name) + '?t=' + Date.now())
      .then(function (dashboard) {
        if (ticket !== loadTicket) return;
        document.title = demoTitlePrefix() + 'PATTY — ' + dashboard.name;
        renderFragment(container, dashboard.html);
      })
      .catch(function (err) {
        if (ticket === loadTicket) setError(container, err.message);
      });
  }

  function menuLink(dashboard, activeName) {
    var key = dashboard.name.toLowerCase();
    var tooltipText = dashboard.name;
    var iconClass = DASHBOARD_ICONS[key] || 'fa-chart-simple';

    var dict = LOCALIZED_TOOLTIPS[currentLocale] || LOCALIZED_TOOLTIPS['en'];
    if (dict && dict[key]) {
      tooltipText = dict[key];
    }

    var iconEl = h('i', { class: 'fa-solid ' + iconClass });
    var link = h(
      'a',
      {
        href: UI_PATH_PREFIX + encodeURIComponent(dashboard.name),
        title: tooltipText,
        'aria-label': tooltipText,
      },
      [iconEl],
    );

    if (dashboard.name === activeName) {
      link.classList.add('active');
      link.setAttribute('aria-current', 'page');
    }
    return link;
  }

  function dropdownLink(dashboard, activeName) {
    var key = dashboard.name.toLowerCase();
    var displayText = dashboard.name;
    var iconClass = DASHBOARD_ICONS[key] || 'fa-chart-simple';

    var dict = LOCALIZED_TOOLTIPS[currentLocale] || LOCALIZED_TOOLTIPS['en'];
    if (dict && dict[key]) {
      displayText = dict[key];
    }

    var iconEl = h('i', { class: 'fa-solid ' + iconClass });
    var link = h('a', { href: UI_PATH_PREFIX + encodeURIComponent(dashboard.name) }, [iconEl, ' ' + displayText]);

    if (dashboard.name === activeName) {
      link.classList.add('active');
    }
    return link;
  }

  // ADR-027 Phase 2: file-backed defaults get a fixed slot in mainSequence/dropdownSequence below;
  // inline (custom) dashboards are never in either list, so they always fall through to the
  // dropdown, after a divider once at least one exists.
  function renderMenu(dashboards, activeName) {
    var nav = document.getElementById('dashboard-menu');
    clearNode(nav);
    var dropdown = document.getElementById('more-dropdown');
    clearNode(dropdown);

    // Order of items in the main sidebar list:
    var mainSequence = ['overview', 'pending', 'budget', 'comparative', 'projections', 'accounts', 'cards'];
    // Order of items in the dropdown list:
    var dropdownSequence = ['categories', 'tags', 'dashboards'];

    // Map by name lowercase for fast lookup
    var dbMap = {};
    dashboards.forEach(function (d) {
      dbMap[d.name.toLowerCase()] = d;
    });

    // 1. Render main sequence icons
    mainSequence.forEach(function (nameKey) {
      var d = dbMap[nameKey];
      if (d) {
        nav.appendChild(menuLink(d, activeName));
      }
    });

    // 2. Render dropdown sequence text items
    dropdownSequence.forEach(function (nameKey) {
      var d = dbMap[nameKey];
      if (d) {
        dropdown.appendChild(dropdownLink(d, activeName));
      }
    });

    // 3. Render any custom (user-uploaded) dashboards inside the dropdown as well
    var customs = dashboards.filter(function (d) {
      var key = d.name.toLowerCase();
      return d.source !== 'file' && mainSequence.indexOf(key) === -1 && dropdownSequence.indexOf(key) === -1;
    });

    if (customs.length > 0) {
      var divider = h('hr', { class: 'sidebar-divider', style: 'width: 90%; margin: 0.25rem auto;' });
      dropdown.appendChild(divider);
      customs.forEach(function (d) {
        dropdown.appendChild(dropdownLink(d, activeName));
      });
    }
  }

  function updateActiveMenuLink(activeName) {
    document.querySelectorAll('#dashboard-menu a, #more-dropdown a').forEach(function (link) {
      var isActive = nameFromMenuHref(link.getAttribute('href')) === activeName;
      link.classList.toggle('active', isActive);
      if (isActive) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
  }

  function navigate(name, push) {
    if (push) window.history.pushState(null, '', UI_PATH_PREFIX + encodeURIComponent(name));
    updateActiveMenuLink(name);
    return loadDashboard(name);
  }

  window.addEventListener('popstate', function () {
    if (shellIsReady) navigate(currentDashboardName(), false);
  });

  // ADR-027 Phase 3 live update, ADR-036 §4 recovery (the as-built flow is in docs/ui.md). One
  // EventSource serves the whole page: fragment swaps never touch it, only the
  // window.onAppDataChanged slot it delivers into, and a message with no fragment registered is
  // dropped (the next fetch reflects current data anyway). Events that pass while the stream is
  // down are lost for good, hence the resync on reopen.
  function refreshSettings() {
    return refreshLocale()
      .then(function () {
        return fetchJson(Api.preferences);
      })
      .then(function (prefs) {
        window.setBaseCurrency(prefs && prefs.baseCurrency);
      })
      .catch(function (err) {
        console.error('Could not refresh preferences:', err);
      });
  }

  function forwardEntities(entities) {
    var forward = function () {
      if (typeof window.onAppDataChanged === 'function') window.onAppDataChanged(entities);
    };
    if (entities.indexOf('userSettings') === -1) return forward();
    // A locale or base-currency change updates the shell before the fragment sees it. A language change reloads
    // the dashboard, so a fragment reads its language once at render and never refreshes in place; a base-currency
    // change is forwarded as an ordinary event.
    settingsRefresh = settingsRefresh.then(function () {
      var languageBefore = currentLocale;
      return refreshSettings()
        .then(function () {
          if (currentLocale === languageBefore) return forward();
          if (menuDashboards) renderMenu(menuDashboards, currentDashboardName());
          return loadDashboard(currentDashboardName());
        })
        .catch(function (err) {
          console.error('A settings update handler failed:', err); // never break the queue for later events
        });
    });
    return settingsRefresh;
  }

  function goToLogin() {
    var here = window.location.pathname + (window.location.search || '');
    window.location.href = LOGIN_PATH + '?next=' + encodeURIComponent(here);
  }

  function scheduleReconnect() {
    if (reconnectTimer) return;
    reconnectTimer = setTimeout(function () {
      reconnectTimer = null;
      connectEvents();
    }, RECONNECT_DELAY_MS);
  }

  function handleStreamClosed() {
    eventSource = null;
    fetch(Api.status, { headers: { accept: 'application/json' } })
      .then(function (res) {
        if (res.status === HTTP_UNAUTHORIZED) return goToLogin();
        scheduleReconnect();
      })
      .catch(scheduleReconnect);
  }

  function connectEvents() {
    if (typeof EventSource === 'undefined' || eventSource) return;
    var source = new EventSource(EVENTS_PATH);
    eventSource = source;
    source.onopen = function () {
      if (!streamErrored) return;
      streamErrored = false;
      forwardEntities(ALL_ENTITY_TAGS.slice()); // a copy: fragments receive the array and may mutate it
    };
    source.onerror = function () {
      streamErrored = true;
      // A replaced source can still report late; only the current one may reconnect or check the session.
      if (source.readyState === EVENT_SOURCE_CLOSED && eventSource === source) handleStreamClosed();
    };
    source.onmessage = function (event) {
      var payload;
      try {
        payload = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!Array.isArray(payload.entities)) return;
      forwardEntities(payload.entities);
    };
  }

  document.addEventListener('DOMContentLoaded', function () {
    var menu = document.getElementById('dashboard-menu');
    menu.addEventListener('click', function (event) {
      var link = event.target.closest('a');
      if (!link) return;
      event.preventDefault();
      navigate(nameFromMenuHref(link.getAttribute('href')), true);
    });

    var dropdown = document.getElementById('more-dropdown');
    var moreContainer = document.getElementById('more-container');
    var moreBtn = document.getElementById('more-btn');

    if (dropdown && moreContainer && moreBtn) {
      var setMoreOpen = function (open) {
        moreContainer.classList.toggle('open', open);
        moreBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      };

      dropdown.addEventListener('click', function (event) {
        var link = event.target.closest('a');
        if (!link) return;
        event.preventDefault();
        setMoreOpen(false);
        navigate(nameFromMenuHref(link.getAttribute('href')), true);
      });

      moreBtn.addEventListener('click', function (event) {
        event.stopPropagation();
        setMoreOpen(!moreContainer.classList.contains('open'));
      });

      document.addEventListener('click', function () {
        setMoreOpen(false);
      });
    }

    // Currency metadata (symbol/decimals) must be cached before the first dashboard renders — its
    // fragment script calls window.formatMoney synchronously while rendering, with no re-render on
    // late-arriving data. Sequenced with locale (both fast local calls); the dashboards list fetch
    // (menu chrome) stays parallel to content, same as before this sequencing existed.
    var bootPromise = fetchJson(Api.status)
      .then(function (status) {
        if (status && status.locale) {
          currentLocale = status.locale;
        }
      })
      .catch(function () {
        // Fallback to English silently
      })
      .then(function () {
        exposeShellApi();
        return fetchJson(Api.currencies);
      })
      .then(function (currencies) {
        window.__appCurrencies = indexCurrenciesByCode(currencies);
      })
      .catch(function (err) {
        // Fiat (BRL/USD) is unaffected — formatMoney's ISO path never reads this metadata. A
        // crypto amount (BTC/USDC) would silently degrade to fiat-shaped 2-decimal precision and
        // no real symbol without it, which is exactly the wrong-precision-with-no-signal gotcha
        // this file exists to avoid — so surface it loudly instead of proceeding silently.
        window.__appCurrencies = window.__appCurrencies || {};
        showDiagnosticError(
          'Could not load currency metadata: ' +
            err.message +
            '. Crypto amounts (BTC/USDC) may display at the wrong precision until this is refreshed.',
        );
      });

    // Base currency resolves before any fragment renders (a fragment reads DEFAULT_CURRENCY
    // synchronously); a failure keeps the last-resort default and never blocks the page.
    bootPromise = bootPromise
      .then(function () {
        return fetchJson(Api.preferences);
      })
      .then(function (prefs) {
        window.setBaseCurrency(prefs && prefs.baseCurrency);
      })
      .catch(function (err) {
        console.error('Could not load preferences; keeping the default currency:', err);
      })
      .then(function () {
        shellIsReady = true;
      });

    bootPromise
      .then(function () {
        return loadDashboard(currentDashboardName());
      })
      .then(function () {
        connectEvents();
      });

    bootPromise
      .then(function () {
        return fetchJson(Api.dashboards);
      })
      .then(function (dashboards) {
        menuDashboards = dashboards;
        renderMenu(dashboards, currentDashboardName());
      })
      .catch(function (err) {
        setError(menu, err.message);
      });
  });
})();
