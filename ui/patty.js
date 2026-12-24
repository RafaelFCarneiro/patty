(function () {
  'use strict';

  var Core = window.PattyCore;
  var INIT_ELEMENT_ID = 'patty-init';
  var MESSAGE_TYPE = Core.MESSAGE_TYPE;
  var ERROR_KIND = Core.ERROR_KIND;
  var DEFAULT_TOAST_KIND = 'success';

  var init = JSON.parse(document.getElementById(INIT_ELEMENT_ID).textContent);
  var currentLocale = init.locale;
  // This document makes the channel, so the channel dies with it: a page the frame navigates to never holds it.
  var channel = new MessageChannel();
  var port = channel.port1;
  var nextRequestId = 0;
  var pendingReplies = {};
  var changeHandlers = [];
  var isConfirmPending = false;

  window.__appCurrencies = Object.fromEntries(
    init.currencies.map(function (currency) {
      return [currency.code, currency];
    }),
  );
  window.setBaseCurrency(init.baseCurrency);

  function send(message) {
    port.postMessage(Core.toEnvelope(message));
  }

  function request(type, fields) {
    return new Promise(function (resolve, reject) {
      var id = nextRequestId++;
      var message = Core.toEnvelope(Object.assign({ type: type, id: id }, fields));
      if (Core.typeOfMessage(Core.FRAME_TO_SHELL, message) === null) {
        reject(new Error(Core.INVALID_REQUEST));
        return;
      }
      pendingReplies[id] = { resolve: resolve, reject: reject };
      port.postMessage(message);
    });
  }

  function isSet(value) {
    return value !== undefined && value !== null;
  }

  // Anything else passes through untouched, so that it is refused instead of read without its filters.
  function withoutUnset(query) {
    if (!isSet(query)) return undefined;
    if (!Core.isPlainObject(query)) return query;
    return Object.fromEntries(
      Object.entries(query)
        .filter(function (entry) {
          return isSet(entry[1]);
        })
        .map(function (entry) {
          return [entry[0], Array.isArray(entry[1]) ? entry[1].filter(isSet) : entry[1]];
        }),
    );
  }

  function clip(text) {
    return String(text).slice(0, Core.MAX_TEXT_LENGTH);
  }

  function settle(message) {
    var waiting = pendingReplies[message.id];
    if (!waiting) return;
    delete pendingReplies[message.id];
    if (Core.hasOwn(message, 'error')) waiting.reject(new Error(String(message.error)));
    else waiting.resolve(message.result);
  }

  function announceChange(entities) {
    changeHandlers.slice().forEach(function (handler) {
      handler(entities);
    });
    if (typeof window.onAppDataChanged === 'function') window.onAppDataChanged(entities);
  }

  var FROM_SHELL = {
    [MESSAGE_TYPE.reply]: settle,
    [MESSAGE_TYPE.changed]: function (message) {
      announceChange(message.entities);
    },
    [MESSAGE_TYPE.settings]: function (message) {
      window.setBaseCurrency(message.baseCurrency);
    },
  };

  function onPortMessage(event) {
    var type = Core.typeOfMessage(Core.SHELL_TO_FRAME, event.data);
    if (type !== null && Core.hasOwn(FROM_SHELL, type)) FROM_SHELL[type](event.data);
  }

  port.onmessage = onPortMessage;

  var api = Core.createApi({
    locale: function () {
      return currentLocale;
    },
    baseCurrency: function () {
      return window.BASE_CURRENCY || window.DEFAULT_CURRENCY;
    },
  });
  var refusalOfResponse = api.refusal;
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
    send({ type: MESSAGE_TYPE.toast, message: clip(message), kind: kind || DEFAULT_TOAST_KIND });
  };
  api.get = function (path, query) {
    return request(MESSAGE_TYPE.get, { path: path, query: withoutUnset(query) });
  };
  api.storage = {
    get: function (key) {
      return request(MESSAGE_TYPE.storageGet, { key: key });
    },
    set: function (key, value) {
      return request(MESSAGE_TYPE.storageSet, { key: key, value: String(value) });
    },
    remove: function (key) {
      return request(MESSAGE_TYPE.storageRemove, { key: key });
    },
  };
  api.confirm = function (text) {
    // The dialog blocks the shell, which would read a second question only after the first had closed.
    if (isConfirmPending) return Promise.resolve(false);
    isConfirmPending = true;
    return request(MESSAGE_TYPE.confirm, { text: clip(text) }).finally(function () {
      isConfirmPending = false;
    });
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
    send({ type: MESSAGE_TYPE.navigate, dashboard: dashboard, query: withoutUnset(query) });
  };
  api.setQuery = function (query) {
    send({ type: MESSAGE_TYPE.setQuery, query: withoutUnset(query) });
  };
  window.PATTY = api;

  function reportError(kind, message) {
    send({ type: MESSAGE_TYPE.error, kind: kind, message: clip(message) });
  }

  window.addEventListener('error', function (event) {
    reportError(ERROR_KIND.runtime, event.message);
  });
  window.addEventListener('unhandledrejection', function (event) {
    reportError(ERROR_KIND.runtime, event.reason && event.reason.message ? event.reason.message : event.reason);
  });
  document.addEventListener('securitypolicyviolation', function (event) {
    reportError(ERROR_KIND.csp, event.violatedDirective + ' ' + event.blockedURI);
  });

  Core.syncLanguage(Core.htmlLangOf(currentLocale));
  Core.applyChartDefaults();
  window.parent.postMessage(Core.toEnvelope({ type: MESSAGE_TYPE.ready }), Core.ANY_TARGET_ORIGIN, [channel.port2]);
})();
