// window.PATTY inside the sandboxed frame of an agent-saved dashboard (ADR-041, Feature Design 029 §5). The frame has
// no network, cookie, storage or shell: reads, storage, dialogs and navigation are requests to the shell over the one
// MessageChannel port it hands this page after `ready` (see ui/bridge.js). A request made before the port arrives
// waits for it. Formatting and translation need no request: the settings they read are in the page's init block.
(function () {
  'use strict';

  var Core = window.PattyCore;
  var INIT_ELEMENT_ID = 'patty-init';
  var ANY_TARGET_ORIGIN = '*'; // the shell's origin is not known here; `ready` carries nothing but its own name
  var DEFAULT_TOAST_KIND = 'success';
  var MAX_ERROR_LENGTH = 1000;

  var init = JSON.parse(document.getElementById(INIT_ELEMENT_ID).textContent);
  var currentLocale = init.locale;
  var port = null;
  var nextRequestId = 0;
  var waitingForPort = [];
  var pendingReplies = {};
  var changeHandlers = [];

  window.__appCurrencies = Object.fromEntries(
    init.currencies.map(function (currency) {
      return [currency.code, currency];
    }),
  );
  window.setBaseCurrency(init.baseCurrency);

  function send(message) {
    var full = Object.assign({ patty: Core.PROTOCOL_VERSION }, message);
    if (port) port.postMessage(full);
    else waitingForPort.push(full);
  }

  function request(type, fields) {
    return new Promise(function (resolve, reject) {
      var id = nextRequestId++;
      pendingReplies[id] = { resolve: resolve, reject: reject };
      send(Object.assign({ type: type, id: id }, fields));
    });
  }

  function settle(message) {
    var waiting = pendingReplies[message.id];
    if (!waiting) return;
    delete pendingReplies[message.id];
    if (Object.prototype.hasOwnProperty.call(message, 'error')) waiting.reject(new Error(String(message.error)));
    else waiting.resolve(message.result);
  }

  function announceChange(entities) {
    changeHandlers.slice().forEach(function (handler) {
      handler(entities);
    });
    // Dashboards saved before frames set this slot; it keeps working here.
    if (typeof window.onAppDataChanged === 'function') window.onAppDataChanged(entities);
  }

  var FROM_SHELL = {
    reply: settle,
    changed: function (message) {
      announceChange(message.entities);
    },
    settings: function (message) {
      window.setBaseCurrency(message.baseCurrency);
    },
  };

  function onPortMessage(event) {
    var type = Core.typeOfMessage(Core.SHELL_TO_FRAME, event.data);
    if (type !== null && Object.prototype.hasOwnProperty.call(FROM_SHELL, type)) FROM_SHELL[type](event.data);
  }

  // The port comes from the page that embeds this one and only once; anything else that posts here is ignored.
  window.addEventListener('message', function (event) {
    if (port !== null || event.source !== window.parent || event.ports.length !== 1) return;
    if (Core.typeOfMessage(Core.SHELL_TO_FRAME, event.data) !== 'port') return;
    port = event.ports[0];
    port.onmessage = onPortMessage;
    waitingForPort.splice(0).forEach(function (message) {
      port.postMessage(message);
    });
  });

  var api = Core.createApi({
    locale: function () {
      return currentLocale;
    },
    baseCurrency: function () {
      return window.BASE_CURRENCY || window.DEFAULT_CURRENCY;
    },
  });
  var refusalOfResponse = api.refusal;
  // A frame has no Response: a refused read is the `{ ok, status, body }` that `get` answered.
  api.refusal = function (result, options) {
    return refusalOfResponse(
      {
        json: function () {
          return Promise.resolve(result && result.body);
        },
      },
      options,
    );
  };
  // The frame is one load of its dashboard: a language change reloads it, so there is nothing to outlive.
  api.current = function () {
    return function () {
      return true;
    };
  };
  api.toast = function (message, kind) {
    send({ type: 'toast', message: String(message), kind: kind || DEFAULT_TOAST_KIND });
  };
  api.get = function (path, query) {
    return request('get', { path: path, query: query });
  };
  api.storage = {
    get: function (key) {
      return request('storage.get', { key: key });
    },
    set: function (key, value) {
      return request('storage.set', { key: key, value: String(value) });
    },
    remove: function (key) {
      return request('storage.remove', { key: key });
    },
  };
  api.confirm = function (text) {
    return request('confirm', { text: String(text) });
  };
  api.onChange = function (handler) {
    changeHandlers.push(handler);
    return function () {
      changeHandlers = changeHandlers.filter(function (existing) {
        return existing !== handler;
      });
    };
  };
  api.navigate = function (dashboard, query) {
    send({ type: 'navigate', dashboard: dashboard, query: query });
  };
  api.setQuery = function (query) {
    send({ type: 'setQuery', query: query });
  };
  window.PATTY = api;

  function reportError(kind, message) {
    send({ type: 'error', kind: kind, message: String(message).slice(0, MAX_ERROR_LENGTH) });
  }

  window.addEventListener('error', function (event) {
    reportError('runtime', event.message);
  });
  window.addEventListener('unhandledrejection', function (event) {
    reportError('runtime', event.reason && event.reason.message ? event.reason.message : event.reason);
  });
  document.addEventListener('securitypolicyviolation', function (event) {
    reportError('csp', event.violatedDirective + ' ' + event.blockedURI);
  });

  Core.syncLanguage(Core.htmlLangOf(currentLocale));
  Core.applyChartDefaults();
  window.parent.postMessage({ patty: Core.PROTOCOL_VERSION, type: 'ready' }, ANY_TARGET_ORIGIN);
})();
