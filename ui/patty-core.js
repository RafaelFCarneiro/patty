(function () {
  'use strict';

  var DEFAULT_LANGUAGE = 'en';
  var HTML_LANG_BY_LOCALE = { pt: 'pt-BR', es: 'es', en: 'en-US' };
  var DEFAULT_HTML_LANG = 'en-US';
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

  var THEME_TEXT_VAR = '--text-muted';
  var THEME_GRID_VAR = '--chart-grid';
  var THEME_FONT_VAR = '--font-family';

  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  function escapeHtml(text) {
    if (text === null || text === undefined) return '';
    return String(text).replace(/[&<>"']/g, function (char) {
      return HTML_ESCAPES[char];
    });
  }

  function languageOf(locale) {
    return hasOwn(HTML_LANG_BY_LOCALE, locale) ? locale : DEFAULT_LANGUAGE;
  }

  function htmlLangOf(locale) {
    return HTML_LANG_BY_LOCALE[locale] || DEFAULT_HTML_LANG;
  }

  // A page's translation helpers, bound to its own table and to the language at the moment it asks: a request
  // that outlives its page still reads that page's words, whatever dashboard is on screen by then.
  function createI18n(table, language) {
    var words = table[language] || table[DEFAULT_LANGUAGE] || {};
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

  // dateStyle/timeStyle cannot coexist with component options: the style defaults are dropped only when
  // the caller passes one; any other option (timeZone, hour12, calendar…) merges over them.
  function hasDateComponent(opts) {
    return Object.keys(opts || {}).some(function (key) {
      return DATE_COMPONENT_OPTIONS.indexOf(key) !== -1;
    });
  }

  function formatDateWith(tag, value, base, styleDefaults, opts) {
    var date = dateOf(value);
    if (isMissingDate(date)) return EMPTY_VALUE;
    var defaults = hasDateComponent(opts) ? {} : styleDefaults;
    return new Intl.DateTimeFormat(tag, Object.assign({}, base, defaults, opts)).format(date);
  }

  function isNonBlankText(part) {
    return typeof part === 'string' && part.trim() !== '';
  }

  function confirmationRefusal(code, language) {
    var table = CONFIRMATION_REFUSALS[language];
    return typeof code === 'string' && Object.hasOwn(table, code) ? table[code] : undefined;
  }

  function describeRefusal(res, options, language) {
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
          var ownWords = words[error.code](error);
          if (ownWords !== undefined) return ownWords;
        }
        var shellWords = confirmationRefusal(error.code, language);
        if (shellWords !== undefined) return shellWords;
        var issues = Object.hasOwn(error, 'issues') && Array.isArray(error.issues) ? error.issues : [];
        var hint = Object.hasOwn(error, 'hint') ? error.hint : undefined;
        var reasons = issues.concat([hint]).filter(isNonBlankText);
        return reasons.length > 0 ? reasons.join(' ') : options.fallback;
      });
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

  function syncLanguage(tag) {
    document.documentElement.lang = tag;
    if (window.Chart && window.Chart.defaults) window.Chart.defaults.locale = tag;
  }

  function createApi(source) {
    var htmlLang = function () {
      return htmlLangOf(source.locale());
    };
    return {
      get locale() {
        return htmlLang();
      },
      get baseCurrency() {
        return source.baseCurrency();
      },
      i18n: function (table) {
        return createI18n(table, languageOf(source.locale()));
      },
      errorCode: ERROR_CODE,
      refusal: function (res, options) {
        return describeRefusal(res, options, languageOf(source.locale()));
      },
      escapeHtml: escapeHtml,
      formatMoney: function (value, currencyCode, opts) {
        if (isMissingNumber(value)) return EMPTY_VALUE;
        return window.formatMoney(value, currencyCode, Object.assign({ locale: htmlLang() }, opts));
      },
      formatNumber: function (value, opts) {
        return isMissingNumber(value) ? EMPTY_VALUE : new Intl.NumberFormat(htmlLang(), opts).format(Number(value));
      },
      formatDate: function (value, opts) {
        return formatDateWith(htmlLang(), value, { timeZone: 'UTC' }, { dateStyle: 'medium' }, opts);
      },
      formatDateTime: function (value, opts) {
        return formatDateWith(htmlLang(), value, {}, { dateStyle: 'medium', timeStyle: 'short' }, opts);
      },
    };
  }

  var PROTOCOL_VERSION = 1;
  var INVALID_REQUEST = 'invalid_request';
  var MAX_TEXT_LENGTH = 1000;
  var MAX_KEY_LENGTH = 200;
  var MAX_QUERY_ENTRIES = 50;
  // A document with an opaque origin can only address its parent as '*'; the port is what carries the data.
  var ANY_TARGET_ORIGIN = '*';
  var TOAST_KINDS = ['success', 'error', 'info'];
  var MESSAGE_TYPE = Object.freeze({
    ready: 'ready',
    get: 'get',
    reply: 'reply',
    changed: 'changed',
    settings: 'settings',
    storageGet: 'storage.get',
    storageSet: 'storage.set',
    storageRemove: 'storage.remove',
    confirm: 'confirm',
    toast: 'toast',
    navigate: 'navigate',
    setQuery: 'setQuery',
    error: 'error',
  });
  var ERROR_KIND = Object.freeze({ runtime: 'runtime', csp: 'csp' });
  var ERROR_KINDS = Object.keys(ERROR_KIND).map(function (name) {
    return ERROR_KIND[name];
  });

  var isText = function (limit) {
    return function (value) {
      return typeof value === 'string' && value.length <= limit;
    };
  };
  var isShortText = isText(MAX_KEY_LENGTH);
  var isLongText = isText(MAX_TEXT_LENGTH);
  var isOneOf = function (allowed) {
    return function (value) {
      return allowed.indexOf(value) !== -1;
    };
  };
  var isQueryValue = function (value) {
    return (
      typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))
    );
  };
  var isPlainObject = function (value) {
    return Object.prototype.toString.call(value) === '[object Object]';
  };
  var isQuery = function (value) {
    if (!isPlainObject(value)) return false;
    var keys = Object.keys(value);
    return (
      keys.length <= MAX_QUERY_ENTRIES &&
      keys.every(function (key) {
        var entry = value[key];
        return isShortText(key) && (isQueryValue(entry) || (Array.isArray(entry) && entry.every(isQueryValue)));
      })
    );
  };
  var optional = function (isValid) {
    return function (value) {
      return value === undefined || isValid(value);
    };
  };
  var isRequestId = function (value) {
    return Number.isSafeInteger(value) && value >= 0;
  };

  var FRAME_TO_SHELL = {
    [MESSAGE_TYPE.ready]: {},
    [MESSAGE_TYPE.get]: { id: isRequestId, path: isShortText, query: optional(isQuery) },
    [MESSAGE_TYPE.storageGet]: { id: isRequestId, key: isShortText },
    [MESSAGE_TYPE.storageSet]: { id: isRequestId, key: isShortText, value: isText(Infinity) },
    [MESSAGE_TYPE.storageRemove]: { id: isRequestId, key: isShortText },
    [MESSAGE_TYPE.confirm]: { id: isRequestId, text: isLongText },
    [MESSAGE_TYPE.toast]: { message: isLongText, kind: isOneOf(TOAST_KINDS) },
    [MESSAGE_TYPE.navigate]: { dashboard: isShortText, query: optional(isQuery) },
    [MESSAGE_TYPE.setQuery]: { query: isQuery },
    [MESSAGE_TYPE.error]: { message: isLongText, kind: isOneOf(ERROR_KINDS) },
  };
  var SHELL_TO_FRAME = {
    [MESSAGE_TYPE.reply]: { id: isRequestId },
    [MESSAGE_TYPE.changed]: {
      entities: function (value) {
        return Array.isArray(value) && value.length <= MAX_KEY_LENGTH && value.every(isShortText);
      },
    },
    [MESSAGE_TYPE.settings]: { baseCurrency: isShortText },
  };

  function toEnvelope(message) {
    return Object.assign({ patty: PROTOCOL_VERSION }, message);
  }

  function typeOfMessage(table, data) {
    if (data === null || typeof data !== 'object' || data.patty !== PROTOCOL_VERSION) return null;
    if (typeof data.type !== 'string' || !hasOwn(table, data.type)) return null;
    var fields = table[data.type];
    var isWellFormed = Object.keys(fields).every(function (name) {
      return fields[name](data[name]);
    });
    return isWellFormed ? data.type : null;
  }

  window.PattyCore = {
    PROTOCOL_VERSION: PROTOCOL_VERSION,
    INVALID_REQUEST: INVALID_REQUEST,
    toEnvelope: toEnvelope,
    isPlainObject: isPlainObject,
    MESSAGE_TYPE: MESSAGE_TYPE,
    ERROR_KIND: ERROR_KIND,
    ANY_TARGET_ORIGIN: ANY_TARGET_ORIGIN,
    MAX_TEXT_LENGTH: MAX_TEXT_LENGTH,
    FRAME_TO_SHELL: FRAME_TO_SHELL,
    SHELL_TO_FRAME: SHELL_TO_FRAME,
    DEFAULT_LANGUAGE: DEFAULT_LANGUAGE,
    hasOwn: hasOwn,
    escapeHtml: escapeHtml,
    htmlLangOf: htmlLangOf,
    createApi: createApi,
    applyChartDefaults: applyChartDefaults,
    syncLanguage: syncLanguage,
    typeOfMessage: typeOfMessage,
  };
})();
