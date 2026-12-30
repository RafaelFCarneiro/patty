// PATTY app shell client (ADR-027 Phase 1) — vanilla JS, no build step. Renders the dashboard
// menu from GET /api/dashboards, loads the selected dashboard's fragment from
// GET /api/dashboards/:name, and injects it into #content. Client-side navigation between
// dashboards never reloads the page. ADR-027 Phase 3 adds live update: one EventSource for the
// life of the page (fragment swaps never reopen it), forwarding each message to whichever
// fragment is currently loaded via the window.onAppDataChanged contract (see connectEvents
// below) — the shell knows nothing about a fragment's own sections, only that one may want to
// know when data changed.
/* global PattyCore, PattyBridge -- ui/patty-core.js and ui/bridge.js, loaded before this file */
(function () {
  'use strict';

  // Everything a dashboard keeps in sessionStorage lives under this prefix. Signing out wipes it, so the next person
  // on the tab inherits no attempt, description or amount.
  var SESSION_KEY_PREFIX = 'patty.';
  var LOGOUT_FORM_CLASS = 'sidebar-logout';

  // A browser ignores the opener header over plain http off this machine, and a dashboard can post to parent.opener.
  window.opener = null;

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
      if (event.target && event.target.classList && event.target.classList.contains(LOGOUT_FORM_CLASS)) {
        // A frame left open, or one still loading, could save a value again while the sign-out is on its way.
        isSigningOut = true;
        supersedePage();
        closeFrame();
        clearSessionState();
      }
    },
    true,
  );

  window.addEventListener('error', function (e) {
    showDiagnosticError(e.error ? describeError(e.error) : e.message);
  });
  window.addEventListener('unhandledrejection', function (e) {
    showDiagnosticError(
      'Unhandled Promise Rejection: ' + (e.reason ? e.reason.stack || e.reason.message || e.reason : e),
    );
  });

  function describeError(err) {
    return err.message + '\n' + err.stack;
  }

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
  var BRIDGE_CONFIG_PATH = '/ui/assets/bridge-allowlist.json';
  var FRAMED_SOURCE = 'inline';
  var BUNDLED_SOURCE = 'file';
  var PAGE_SCRIPT_PATH = '/ui/assets/dashboards/';
  var PAGE_SCRIPT_ERRORS = {
    en: 'the page script did not load',
    pt: 'o script da página não carregou',
    es: 'el script de la página no se cargó',
  };
  var PAGE_NAME_ATTRIBUTE = /<[a-z][^>]*\sdata-patty-page="([\w-]+)"/i;
  var JSON_ACCEPT = Object.freeze({ accept: 'application/json' });
  var UI_PATH_PREFIX = '/ui/';
  var EVENTS_PATH = '/ui/events';
  var LOGIN_PATH = '/ui/login';
  var HTTP_UNAUTHORIZED = 401;
  var EVENT_SOURCE_CLOSED = 2; // EventSource.CLOSED — the browser gave up retrying
  // Fixed, no backoff: each attempt costs one cheap local /api/status call.
  var RECONNECT_DELAY_MS = 3000;
  // Every entity tag a bundled dashboard listens for (tested against ui/dashboards/); a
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
  var currentLocale = PattyCore.DEFAULT_LANGUAGE;
  var TOAST_CONTAINER_ID = 'shell-toast-container';
  var TOAST_KIND_SUCCESS = 'success';
  var TOAST_ICONS = { success: 'fa-circle-check', error: 'fa-circle-exclamation', info: 'fa-circle-info' };
  var TOAST_VISIBLE_MS = 3500;
  var TOAST_FADE_MS = 400;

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
    activity: 'fa-list-ul',
  };

  // The repository the "…" menu's "Source code" link opens. Whoever offers a changed PATTY over a network points it at
  // that version's source (LICENSING.md).
  var SOURCE_CODE_URL = 'https://github.com/RafaelFCarneiro/patty';
  var NEW_TAB = '_blank';
  var SOURCE_CODE_LABEL = { en: 'Source code', pt: 'Código-fonte', es: 'Código fuente' };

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
      activity: 'Activity',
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
      activity: 'Atividade',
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
      activity: 'Actividad',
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
  // What the page on screen listens for on `document`; the next load removes them.
  var pageDocumentListeners = [];
  var isSigningOut = false;
  // The version that served this shell, so an update landing while the page loads is noticed too.
  var versionTag = document.querySelector('meta[name="patty-version"]');
  var loadedVersion = versionTag && versionTag.getAttribute('content');
  var isOutdated = false;
  // The dashboards the sidebar was last drawn from, so a language change can redraw its tooltips and labels.
  var menuDashboards = null;
  var activeFrameHost = null;
  var bridgeConfigRequest = null;
  var pageStarts = {};
  var pageScriptRequests = {};

  function htmlLang() {
    return PattyCore.htmlLangOf(currentLocale);
  }

  var escapeHtml = PattyCore.escapeHtml;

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

  function syncLanguage() {
    PattyCore.syncLanguage(htmlLang());
  }

  function noteServerVersion(version) {
    // Stays set until a full load: an answer from before the update can arrive after the one that showed it.
    if (loadedVersion && version && version !== loadedVersion) isOutdated = true;
  }

  function checkServerVersion() {
    return fetchJson(Api.status)
      .then(function (status) {
        noteServerVersion(status && status.version);
      })
      .catch(function (err) {
        console.error('Could not check the server version:', err);
      });
  }

  // The status call resolves the effective locale (configuration override included); a failure keeps the last one.
  function refreshLocale() {
    return fetchJson(Api.status)
      .then(function (status) {
        if (status && status.locale) currentLocale = status.locale;
        noteServerVersion(status && status.version);
      })
      .catch(function (err) {
        console.error('Could not refresh the locale:', err);
      })
      .then(syncLanguage);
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

  // `root` is an element of the page, so its listeners go away with it. `actions` is { type: { name: handler } }.
  function delegate(root, actions) {
    Object.keys(actions).forEach(function (type) {
      root.addEventListener(type, function (event) {
        var control = event.target.closest('[data-action]');
        var handler = control && actions[type][control.dataset.action];
        // A click on an icon inside a disabled button still reaches the root in some browsers.
        if (handler && !control.disabled && root.contains(control)) handler(control, event);
      });
    });
  }

  // For what only `document` hears.
  function listenWhileOnScreen(type, handler) {
    document.addEventListener(type, handler);
    pageDocumentListeners.push({ type: type, handler: handler });
  }

  function removePageDocumentListeners() {
    pageDocumentListeners.splice(0).forEach(function (each) {
      document.removeEventListener(each.type, each.handler);
    });
  }

  function supersedePage() {
    removePageDocumentListeners();
    loadTicket += 1;
    return loadTicket;
  }

  // Every member reads the current locale and base currency when called, so a reference a fragment holds stays
  // correct after a setting changes.
  function exposeShellApi() {
    syncLanguage();
    PattyCore.applyChartDefaults();
    var api = PattyCore.createApi({
      locale: function () {
        return currentLocale;
      },
      baseCurrency: function () {
        return window.BASE_CURRENCY || window.DEFAULT_CURRENCY;
      },
    });
    // A function that stays true only while the dashboard load that took it is still the one on screen: after an
    // await a fragment checks it before touching the page, which a reload of the same dashboard has replaced.
    api.current = function () {
      var ticket = loadTicket;
      return function () {
        return ticket === loadTicket;
      };
    };
    api.definePage = function (name, start) {
      pageStarts[name] = start;
    };
    api.delegate = delegate;
    api.listenWhileOnScreen = listenWhileOnScreen;
    api.deleteAfterPreview = deleteAfterPreview;
    api.toast = showToast;
    window.PATTY = api;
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
    return fetch(path, { headers: JSON_ACCEPT }).then(function (res) {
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

  function renderFragment(container, html) {
    // The slot is cleared when a load starts (loadDashboard) and again here: a page whose start errors before it sets
    // the hook gets no live update rather than the previous page's.
    window.onAppDataChanged = null;
    clearNode(container);
    var temp = document.createElement('div');
    temp.innerHTML = html;
    while (temp.firstChild) container.appendChild(temp.firstChild);
  }

  // A script file arrives after the person may have moved on, so it only registers its page (PATTY.definePage) and the
  // shell starts it while it is on screen. A script that registers nothing (a sign-in page, a syntax error) failed.
  function loadPageScript(name) {
    if (!pageScriptRequests[name]) {
      pageScriptRequests[name] = new Promise(function (resolve, reject) {
        var script = document.createElement('script');
        function fail() {
          delete pageScriptRequests[name];
          script.remove();
          reject(new Error(PAGE_SCRIPT_ERRORS[currentLocale] || PAGE_SCRIPT_ERRORS[PattyCore.DEFAULT_LANGUAGE]));
        }
        script.onload = function () {
          if (pageStarts[name]) resolve(pageStarts[name]);
          else fail();
        };
        script.onerror = fail;
        script.src = PAGE_SCRIPT_PATH + encodeURIComponent(name) + '.js';
        document.head.appendChild(script);
      });
    }
    return pageScriptRequests[name];
  }

  function renderPage(container, dashboard, ticket) {
    var markupPageName = PAGE_NAME_ATTRIBUTE.exec(dashboard.html);
    return loadPageScript(markupPageName ? markupPageName[1] : dashboard.name).then(function (start) {
      if (ticket !== loadTicket) return;
      renderFragment(container, dashboard.html);
      try {
        start();
      } catch (err) {
        showDiagnosticError(describeError(err));
      }
    });
  }

  function loadBridgeConfig() {
    if (!bridgeConfigRequest) {
      bridgeConfigRequest = fetchJson(BRIDGE_CONFIG_PATH).catch(function (err) {
        bridgeConfigRequest = null; // a later load asks again
        throw err;
      });
    }
    return bridgeConfigRequest;
  }

  function closeFrame() {
    if (activeFrameHost) activeFrameHost.close();
    activeFrameHost = null;
  }

  function readForFrame(path, query) {
    var search = PattyBridge.queryString(query);
    return fetch(search ? path + '?' + search : path, { headers: JSON_ACCEPT }).then(function (res) {
      return res.text().then(function (text) {
        var body = null;
        try {
          body = JSON.parse(text);
        } catch {
          // A reply that is not JSON reaches the frame as a null body, with its status.
        }
        return { ok: res.ok, status: res.status, body: body };
      });
    });
  }

  function navigateFromFrame(name, query) {
    var search = PattyBridge.queryString(query);
    navigate(name, true, search ? '?' + search : '');
  }

  function replaceShellQuery(query) {
    var search = PattyBridge.queryString(query);
    window.history.replaceState(null, '', window.location.pathname + (search ? '?' + search : ''));
  }

  function renderFrame(container, dashboard, ticket) {
    window.onAppDataChanged = null;
    return loadBridgeConfig().then(function (config) {
      if (ticket !== loadTicket) return;
      clearNode(container);
      activeFrameHost = PattyBridge.mountFrame({
        document: document,
        listen: window,
        container: container,
        dashboard: dashboard,
        search: window.location.search,
        config: config,
        text: window.PATTY.i18n(PattyBridge.FRAME_TEXT),
        sessionStorage: PattyBridge.sessionStorageOf(window),
        storagePrefix: SESSION_KEY_PREFIX,
        encoder: new TextEncoder(),
        services: {
          read: readForFrame,
          confirm: function (text) {
            return window.confirm(text);
          },
          toast: showToast,
          navigate: navigateFromFrame,
          setQuery: replaceShellQuery,
        },
      });
    });
  }

  // The server marks <body> on a demo database (Feature Design 022 §5); titles set after load keep the prefix.
  function demoTitlePrefix() {
    return document.body.getAttribute('data-instance-kind') === 'demo' ? '[Demo] ' : '';
  }

  function loadDashboard(name) {
    if (isSigningOut) return Promise.resolve();
    var container = document.getElementById('content');
    window.onAppDataChanged = null;
    closeFrame();
    container.classList.remove(PattyBridge.FRAME_HOST_CLASS);
    setLoading(container, 'Loading dashboard…');
    var ticket = supersedePage();
    return fetchJson(Api.dashboard(name) + '?t=' + Date.now())
      .then(function (dashboard) {
        if (ticket !== loadTicket) return;
        document.title = demoTitlePrefix() + 'PATTY — ' + dashboard.name;
        if (dashboard.source === FRAMED_SOURCE) return renderFrame(container, dashboard, ticket);
        return renderPage(container, dashboard, ticket);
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
      link.setAttribute('aria-current', 'page');
    }
    return link;
  }

  function menuDivider() {
    return h('hr', { class: 'sidebar-divider', style: 'width: 90%; margin: 0.25rem auto;' });
  }

  function sourceCodeLink() {
    var label = SOURCE_CODE_LABEL[currentLocale] || SOURCE_CODE_LABEL.en;
    var iconEl = h('i', { class: 'fa-solid fa-code' });
    return h('a', { href: SOURCE_CODE_URL, target: NEW_TAB, rel: 'noopener noreferrer' }, [iconEl, ' ' + label]);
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
    var dropdownSequence = ['activity', 'categories', 'tags', 'dashboards'];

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
      return d.source !== BUNDLED_SOURCE && mainSequence.indexOf(key) === -1 && dropdownSequence.indexOf(key) === -1;
    });

    if (customs.length > 0) {
      dropdown.appendChild(menuDivider());
      customs.forEach(function (d) {
        dropdown.appendChild(dropdownLink(d, activeName));
      });
    }

    dropdown.appendChild(menuDivider());
    dropdown.appendChild(sourceCodeLink());
  }

  function updateActiveMenuLink(activeName) {
    document.querySelectorAll('#dashboard-menu a, #more-dropdown a:not([target])').forEach(function (link) {
      var isActive = nameFromMenuHref(link.getAttribute('href')) === activeName;
      link.classList.toggle('active', isActive);
      if (isActive) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
  }

  // After an update the shell and the page scripts in this tab are the old ones, so the next change of page loads its
  // address in full. Never while signing out: a page load would cancel the sign-out.
  function navigate(name, push, search) {
    var address = UI_PATH_PREFIX + encodeURIComponent(name) + (search || '');
    if (isOutdated && !isSigningOut) return push ? window.location.assign(address) : window.location.reload();
    if (push) window.history.pushState(null, '', address);
    updateActiveMenuLink(name);
    return loadDashboard(name);
  }

  // A shell restored by Back after sign-out would load nothing again.
  window.addEventListener('pageshow', function (event) {
    if (event.persisted && isSigningOut) location.reload();
  });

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

  function forwardToFrame(entities) {
    if (entities.indexOf('userSettings') !== -1) {
      activeFrameHost.settings(window.BASE_CURRENCY || window.DEFAULT_CURRENCY);
    }
    activeFrameHost.changed(entities);
  }

  function forwardEntities(entities) {
    var forward = function () {
      if (typeof window.onAppDataChanged === 'function') window.onAppDataChanged(entities);
      if (activeFrameHost) forwardToFrame(entities);
    };
    if (entities.indexOf('userSettings') === -1) return forward();
    // A locale or base-currency change updates the shell before the fragment sees it. A language change reloads
    // the dashboard, so a fragment reads its language once at render and never refreshes in place; a base-currency
    // change is forwarded as an ordinary event, and so is a language change in an outdated tab.
    settingsRefresh = settingsRefresh.then(function () {
      var languageBefore = currentLocale;
      return refreshSettings()
        .then(function () {
          if (currentLocale === languageBefore) return forward();
          if (menuDashboards) renderMenu(menuDashboards, currentDashboardName());
          if (isOutdated) return forward();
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
    fetch(Api.status, { headers: JSON_ACCEPT })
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
      // The server may have been updated between the status call at load and this first open.
      if (!streamErrored) return checkServerVersion();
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
        setMoreOpen(false);
        if (link.getAttribute('target') === NEW_TAB) return;
        event.preventDefault();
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
        noteServerVersion(status && status.version);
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
