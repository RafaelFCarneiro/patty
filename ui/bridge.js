// The shell's end of the bridge to a dashboard's sandboxed frame (ADR-041, Feature Design 029 §3). The frame has an
// opaque origin: no cookie, no /api, no storage. Everything it gets from PATTY comes through here, over one
// MessageChannel port that this file hands to the frame it created, never to a window it merely heard from.
(function () {
  'use strict';

  var Core = window.PattyCore;
  var OPAQUE_ORIGIN = 'null';
  // A document with an opaque origin can only be addressed as '*'. The port it is given is what carries the data.
  var ANY_TARGET_ORIGIN = '*';
  var READ_METHOD = 'GET';
  var CANONICAL_BASE = 'http://patty.invalid';
  var SCRIPT_PATTERN = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  var PATH_DELIMITERS = /[?#\\]/;
  var PATH_PARAMETER = /^\{\w+\}$/;
  // The one permission a frame gets. Never `allow-same-origin`: that would give it PATTY's origin back (ADR-041 §1).
  var FRAME_SANDBOX = 'allow-scripts';
  var FRAME_PATH_PREFIX = '/ui/frame/';
  var FRAME_HOST_CLASS = 'hosts-frame';
  var FRAME_CLASS = 'dashboard-frame';
  var FRAME_BANNER_CLASS = 'frame-banner';
  var CSP_ERROR_KIND = 'csp';
  var REPLY_ERROR = Object.freeze({
    notAllowed: 'not_allowed',
    quotaExceeded: 'quota_exceeded',
    unavailable: 'unavailable',
  });

  function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // A path is only compared with the allowlist as the browser would send it: one that the URL parser would
  // rewrite (`..`, `%2e%2e`, a space) could name a route other than the one that was checked.
  function isCanonicalPath(path) {
    if (typeof path !== 'string' || path.charAt(0) !== '/' || PATH_DELIMITERS.test(path)) return false;
    try {
      return new URL(path, CANONICAL_BASE).pathname === path;
    } catch {
      return false;
    }
  }

  function patternOf(route) {
    var segments = route.path.split('/').map(function (segment) {
      return PATH_PARAMETER.test(segment) ? '[^/]+' : escapeRegExp(segment);
    });
    return new RegExp('^' + segments.join('/') + '$');
  }

  // The reads of the allowlist document (GET /ui/assets/bridge-allowlist.json) as a test of one path.
  function createReadMatcher(reads) {
    var patterns = reads
      .filter(function (route) {
        return route.method === READ_METHOD;
      })
      .map(patternOf);
    return function (path) {
      return (
        isCanonicalPath(path) &&
        patterns.some(function (pattern) {
          return pattern.test(path);
        })
      );
    };
  }

  // A flat object of scalars (an array repeats its key) as a query string, without the `?`.
  function queryString(query) {
    var params = new URLSearchParams();
    Object.keys(query || {}).forEach(function (key) {
      [].concat(query[key]).forEach(function (value) {
        params.append(key, String(value));
      });
    });
    return params.toString();
  }

  // The names of the allowlist document's `unsupportedApis` that the scripts of a saved fragment use. A hint for
  // the "needs updating" banner: the sandbox and the frame's CSP are what stop the calls, whatever hides them.
  function findUnsupportedApis(html, rules) {
    var bodies = Array.from(String(html).matchAll(SCRIPT_PATTERN)).map(function (match) {
      return match[1];
    });
    return rules
      .filter(function (rule) {
        var pattern = new RegExp(rule.pattern);
        return bodies.some(function (body) {
          return pattern.test(body);
        });
      })
      .map(function (rule) {
        return { api: rule.api, replacement: rule.replacement };
      });
  }

  // One dashboard's slice of the shell's session storage: `<prefix><encoded name>:<key>`. The name is encoded so
  // its own ':' cannot move the boundary, and the shell's sign-out wipe (every `patty.` key) clears it with the rest.
  function createFrameStorage(options) {
    var scope = options.prefix + encodeURIComponent(options.dashboard) + ':';
    var storage = options.storage;
    var sizeOf = function (text) {
      return options.encoder.encode(text).length;
    };
    function ownKeys() {
      return Object.keys(storage).filter(function (key) {
        return key.indexOf(scope) === 0;
      });
    }
    function usedBytes() {
      return ownKeys().reduce(function (total, key) {
        return total + sizeOf(key) + sizeOf(String(storage.getItem(key)));
      }, 0);
    }
    return {
      get: function (key) {
        return storage.getItem(scope + key);
      },
      set: function (key, value) {
        var name = scope + key;
        var previous = storage.getItem(name);
        var released = previous === null ? 0 : sizeOf(name) + sizeOf(previous);
        if (usedBytes() - released + sizeOf(name) + sizeOf(value) > options.capBytes) {
          throw new Error(REPLY_ERROR.quotaExceeded);
        }
        storage.setItem(name, value);
        return null;
      },
      remove: function (key) {
        storage.removeItem(scope + key);
        return null;
      },
    };
  }

  // The bridge of one frame load. `options`: frame (the iframe the shell created), listen (the window that hears
  // the frame's first message), isReadAllowed(path), read(path, query), storage, confirm(text), toast(message, kind),
  // navigate(dashboard, query), setQuery(query), onError(kind, message) and onLeft() (the frame left its URL).
  function createFrameHost(options) {
    var port = null;
    var loads = 0;
    var isClosed = false;

    function close() {
      isClosed = true;
      options.listen.removeEventListener('message', onWindowMessage);
      options.frame.removeEventListener('load', onLoad);
      if (port) port.close();
      port = null;
    }

    function post(message) {
      if (port) port.postMessage(Object.assign({ patty: Core.PROTOCOL_VERSION }, message));
    }

    function reply(id, answer) {
      Promise.resolve(answer).then(
        function (result) {
          post({ type: 'reply', id: id, result: result });
        },
        function (error) {
          post({ type: 'reply', id: id, error: error && error.message ? error.message : REPLY_ERROR.unavailable });
        },
      );
    }

    function read(message) {
      if (!options.isReadAllowed(message.path)) return Promise.reject(new Error(REPLY_ERROR.notAllowed));
      return options.read(message.path, message.query);
    }

    // Each frame message to what the shell does with it; the answer of a request is replied by its id.
    var HANDLERS = {
      get: function (message) {
        reply(message.id, read(message));
      },
      'storage.get': function (message) {
        reply(
          message.id,
          Promise.resolve().then(() => options.storage.get(message.key)),
        );
      },
      'storage.set': function (message) {
        reply(
          message.id,
          Promise.resolve().then(() => options.storage.set(message.key, message.value)),
        );
      },
      'storage.remove': function (message) {
        reply(
          message.id,
          Promise.resolve().then(() => options.storage.remove(message.key)),
        );
      },
      confirm: function (message) {
        reply(
          message.id,
          Promise.resolve(options.confirm(message.text)).then((answer) => answer === true),
        );
      },
      toast: function (message) {
        options.toast(message.message, message.kind);
      },
      navigate: function (message) {
        options.navigate(message.dashboard, message.query || {});
      },
      setQuery: function (message) {
        options.setQuery(message.query);
      },
      error: function (message) {
        options.onError(message.kind, message.message);
      },
    };

    function onPortMessage(event) {
      var type = Core.typeOfMessage(Core.FRAME_TO_SHELL, event.data);
      if (type !== null && Object.prototype.hasOwnProperty.call(HANDLERS, type)) HANDLERS[type](event.data);
    }

    // The frame's first message. It counts only from the window this shell created, in the opaque origin its sandbox
    // gives it, before the frame has loaded, and only once: a page the frame navigated itself to is sandboxed
    // too, so it has the same origin, but it is never handed the port.
    function onWindowMessage(event) {
      if (isClosed || port !== null || loads > 0) return;
      if (event.source !== options.frame.contentWindow || event.origin !== OPAQUE_ORIGIN) return;
      if (Core.typeOfMessage(Core.FRAME_TO_SHELL, event.data) !== 'ready') return;
      var channel = new MessageChannel();
      port = channel.port1;
      port.onmessage = onPortMessage;
      event.source.postMessage({ patty: Core.PROTOCOL_VERSION, type: 'port' }, ANY_TARGET_ORIGIN, [channel.port2]);
    }

    // A second load means the frame navigated away from the page the shell asked for.
    function onLoad() {
      loads += 1;
      if (loads < 2) return;
      close();
      options.onLeft();
    }

    options.listen.addEventListener('message', onWindowMessage);
    options.frame.addEventListener('load', onLoad);
    return {
      close: close,
      changed: function (entities) {
        post({ type: 'changed', entities: entities });
      },
      settings: function (baseCurrency) {
        post({ type: 'settings', baseCurrency: baseCurrency });
      },
    };
  }

  function drawBanner(doc, banner, text, notes) {
    var title = doc.createElement('strong');
    title.textContent = text.t('frame_title');
    var list = doc.createElement('ul');
    notes.forEach(function (note) {
      var item = doc.createElement('li');
      item.textContent = note.message;
      list.appendChild(item);
    });
    var hint = doc.createElement('p');
    hint.textContent = text.t('frame_hint');
    banner.textContent = '';
    [title, list, hint].forEach(function (part) {
      banner.appendChild(part);
    });
    banner.hidden = false;
  }

  // Shows an agent-saved dashboard in its frame inside `options.container`, with the "needs updating" banner above
  // it. `options`: document, listen, container, dashboard ({ name, html }), search (the shell URL's query, passed on
  // to the frame), config (the allowlist document), text (the banner's words), sessionStorage, encoder and
  // services { read, confirm, toast, navigate, setQuery }. Answers the bridge host, which the caller closes.
  function mountFrame(options) {
    var doc = options.document;
    var name = options.dashboard.name;
    var notes = [];
    var banner = doc.createElement('div');
    banner.className = FRAME_BANNER_CLASS;
    banner.setAttribute('role', 'alert');
    banner.hidden = true;
    var frame = doc.createElement('iframe');
    frame.setAttribute('sandbox', FRAME_SANDBOX);
    frame.className = FRAME_CLASS;
    frame.setAttribute('title', name);
    frame.setAttribute('referrerpolicy', 'no-referrer');

    function note(key, message) {
      if (
        notes.some(function (existing) {
          return existing.key === key;
        })
      )
        return;
      notes.push({ key: key, message: message });
      drawBanner(doc, banner, options.text, notes);
    }

    var services = options.services;
    var host = createFrameHost({
      frame: frame,
      listen: options.listen,
      isReadAllowed: createReadMatcher(options.config.reads),
      read: services.read,
      confirm: services.confirm,
      toast: services.toast,
      navigate: services.navigate,
      setQuery: services.setQuery,
      storage: createFrameStorage({
        storage: options.sessionStorage,
        prefix: options.storagePrefix,
        dashboard: name,
        capBytes: options.config.storageCapBytes,
        encoder: options.encoder,
      }),
      onError: function (kind, message) {
        if (kind === CSP_ERROR_KIND) note('csp', options.text.fill('frame_blocked', { message: message }));
      },
      onLeft: function () {
        frame.remove();
        note('left', options.text.t('frame_left'));
      },
    });
    findUnsupportedApis(options.dashboard.html, options.config.unsupportedApis).forEach(function (use) {
      note('api:' + use.api, options.text.fill('frame_uses_api', use));
    });
    options.container.classList.add(FRAME_HOST_CLASS);
    options.container.appendChild(banner);
    options.container.appendChild(frame);
    frame.setAttribute('src', FRAME_PATH_PREFIX + encodeURIComponent(name) + (options.search || ''));
    return host;
  }

  window.PattyBridge = {
    FRAME_HOST_CLASS: FRAME_HOST_CLASS,
    FRAME_SANDBOX: FRAME_SANDBOX,
    mountFrame: mountFrame,
    REPLY_ERROR: REPLY_ERROR,
    isCanonicalPath: isCanonicalPath,
    createReadMatcher: createReadMatcher,
    queryString: queryString,
    findUnsupportedApis: findUnsupportedApis,
    createFrameStorage: createFrameStorage,
    createFrameHost: createFrameHost,
  };
})();
