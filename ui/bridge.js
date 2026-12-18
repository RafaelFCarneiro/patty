// The shell's end of the bridge to a dashboard's sandboxed frame. The frame has an
// opaque origin: no cookie, no /api, no storage. Everything it gets from PATTY comes through here, over one
// MessageChannel port that this file hands to the frame it created, never to a window it merely heard from.
(function () {
  'use strict';

  var Core = window.PattyCore;
  var OPAQUE_ORIGIN = 'null';
  var MESSAGE_TYPE = Core.MESSAGE_TYPE;
  var READ_METHOD = 'GET';
  var CANONICAL_BASE = 'http://patty.invalid';
  var SCRIPT_PATTERN = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  var PATH_DELIMITERS = /[?#\\]/;
  var PATH_PARAMETER = /^\{\w+\}$/;
  var FRAME_HOST_CLASS = 'hosts-frame';
  var FRAME_CLASS = 'dashboard-frame';
  var FRAME_BANNER_CLASS = 'frame-banner';
  var MAX_CONFIRM_TEXT_LENGTH = 300;
  var REPLY_ERROR = Object.freeze({
    notAllowed: 'not_allowed',
    quotaExceeded: 'quota_exceeded',
    unavailable: 'unavailable',
  });

  // The "needs updating" banner above an agent-saved dashboard's frame (shell words; the replacement is a call).
  var FRAME_TEXT = {
    en: {
      frame_title: 'This dashboard needs updating',
      frame_uses_api: 'It uses {api}, which is blocked here. Use {replacement} instead.',
      frame_blocked: 'The browser blocked something it tried to do: {message}',
      frame_left: 'It tried to leave its own page, so PATTY closed it.',
      frame_hint: 'Ask your AI assistant to update this dashboard and save it again.',
      confirm_prefix: 'A dashboard asks:',
    },
    pt: {
      frame_title: 'Este dashboard precisa ser atualizado',
      frame_uses_api: 'Ele usa {api}, que está bloqueado aqui. Use {replacement} no lugar.',
      frame_blocked: 'O navegador bloqueou algo que ele tentou fazer: {message}',
      frame_left: 'Ele tentou sair da própria página, então o PATTY o fechou.',
      frame_hint: 'Peça ao seu assistente de IA para atualizar este dashboard e salvá-lo de novo.',
      confirm_prefix: 'Um dashboard pergunta:',
    },
    es: {
      frame_title: 'Este dashboard necesita una actualización',
      frame_uses_api: 'Usa {api}, que está bloqueado aquí. Usa {replacement} en su lugar.',
      frame_blocked: 'El navegador bloqueó algo que intentó hacer: {message}',
      frame_left: 'Intentó salir de su propia página, así que PATTY la cerró.',
      frame_hint: 'Pide a tu asistente de IA que actualice este dashboard y lo guarde de nuevo.',
      confirm_prefix: 'Un dashboard pregunta:',
    },
  };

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

  // The bridge of one frame load.
  function createFrameHost(options) {
    var port = null;
    var loads = 0;
    var isClosed = false;
    var isConfirmOpen = false;
    var waiting = [];

    function close() {
      isClosed = true;
      options.listen.removeEventListener('message', onWindowMessage);
      options.frame.removeEventListener('load', onLoad);
      waiting = [];
      if (port) port.close();
      port = null;
    }

    function post(message) {
      if (port) port.postMessage(Object.assign({ patty: Core.PROTOCOL_VERSION }, message));
    }

    function reply(id, answer) {
      Promise.resolve(answer).then(
        function (result) {
          post({ type: MESSAGE_TYPE.reply, id: id, result: result });
        },
        function (error) {
          post({
            type: MESSAGE_TYPE.reply,
            id: id,
            error: error && error.message ? error.message : REPLY_ERROR.unavailable,
          });
        },
      );
    }

    function read(message) {
      if (!options.isReadAllowed(message.path)) return Promise.reject(new Error(REPLY_ERROR.notAllowed));
      return options.read(message.path, message.query);
    }

    // Each frame message to what the shell does with it; the answer of a request is replied by its id.
    function replyWith(message, run) {
      reply(message.id, Promise.resolve().then(run));
    }

    function confirmText(text) {
      return options.confirmPrefix + '\n\n' + text.slice(0, MAX_CONFIRM_TEXT_LENGTH);
    }

    function confirmOnce(message) {
      if (isConfirmOpen) return reply(message.id, false);
      isConfirmOpen = true;
      var answer = Promise.resolve()
        .then(() => options.confirm(confirmText(message.text)))
        .then((accepted) => accepted === true)
        .finally(() => {
          isConfirmOpen = false;
        });
      reply(message.id, answer);
    }

    // Data goes only to the page the shell asked for.
    function afterFirstLoad(handle) {
      return function (message) {
        if (loads === 0) waiting.push(() => handle(message));
        else handle(message);
      };
    }

    var HANDLERS = {
      [MESSAGE_TYPE.get]: afterFirstLoad(function (message) {
        reply(message.id, read(message));
      }),
      [MESSAGE_TYPE.storageGet]: afterFirstLoad(function (message) {
        replyWith(message, () => options.storage.get(message.key));
      }),
      [MESSAGE_TYPE.storageSet]: afterFirstLoad(function (message) {
        replyWith(message, () => options.storage.set(message.key, message.value));
      }),
      [MESSAGE_TYPE.storageRemove]: afterFirstLoad(function (message) {
        replyWith(message, () => options.storage.remove(message.key));
      }),
      [MESSAGE_TYPE.confirm]: confirmOnce,
      [MESSAGE_TYPE.toast]: function (message) {
        options.toast(message.message, message.kind);
      },
      [MESSAGE_TYPE.navigate]: function (message) {
        options.navigate(message.dashboard, message.query || {});
      },
      [MESSAGE_TYPE.setQuery]: function (message) {
        options.setQuery(message.query);
      },
      [MESSAGE_TYPE.error]: function (message) {
        options.onError(message.kind, message.message);
      },
    };

    function onPortMessage(event) {
      var type = Core.typeOfMessage(Core.FRAME_TO_SHELL, event.data);
      if (type !== null && Core.hasOwn(HANDLERS, type)) HANDLERS[type](event.data);
    }

    // The frame's first message. It counts only from the window this shell created, in the opaque origin its sandbox
    // gives it, up to and including the frame's first load (`ready` is posted from the head, so it may land on either
    // side of that load), and only once: a page the frame navigated itself to is sandboxed too, so it has the same
    // origin, but it is never handed the port.
    function onWindowMessage(event) {
      if (isClosed || port !== null) return;
      if (event.source !== options.frame.contentWindow || event.origin !== OPAQUE_ORIGIN) return;
      if (Core.typeOfMessage(Core.FRAME_TO_SHELL, event.data) !== MESSAGE_TYPE.ready) return;
      var channel = new MessageChannel();
      port = channel.port1;
      port.onmessage = onPortMessage;
      event.source.postMessage({ patty: Core.PROTOCOL_VERSION, type: MESSAGE_TYPE.port }, Core.ANY_TARGET_ORIGIN, [
        channel.port2,
      ]);
    }

    // A second load means the frame navigated away from the page the shell asked for.
    function onLoad() {
      loads += 1;
      if (loads === 1) {
        var held = waiting;
        waiting = [];
        held.forEach(function (run) {
          run();
        });
        return;
      }
      close();
      options.onLeft();
    }

    options.listen.addEventListener('message', onWindowMessage);
    options.frame.addEventListener('load', onLoad);
    return {
      close: close,
      changed: function (entities) {
        post({ type: MESSAGE_TYPE.changed, entities: entities });
      },
      settings: function (baseCurrency) {
        post({ type: MESSAGE_TYPE.settings, baseCurrency: baseCurrency });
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
  // it, and answers the bridge host, which the caller closes.
  function mountFrame(options) {
    var doc = options.document;
    var name = options.dashboard.name;
    var notes = [];
    var banner = doc.createElement('div');
    banner.className = FRAME_BANNER_CLASS;
    banner.setAttribute('role', 'alert');
    banner.hidden = true;
    var frame = doc.createElement('iframe');
    frame.setAttribute('sandbox', options.config.sandbox);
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
      confirmPrefix: options.text.t('confirm_prefix'),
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
        if (kind === Core.ERROR_KIND.csp)
          note(Core.ERROR_KIND.csp, options.text.fill('frame_blocked', { message: message }));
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
    frame.setAttribute('src', options.config.framePathPrefix + encodeURIComponent(name) + (options.search || ''));
    options.container.appendChild(frame);
    return host;
  }

  window.PattyBridge = {
    FRAME_HOST_CLASS: FRAME_HOST_CLASS,
    MAX_CONFIRM_TEXT_LENGTH: MAX_CONFIRM_TEXT_LENGTH,
    mountFrame: mountFrame,
    FRAME_TEXT: FRAME_TEXT,
    REPLY_ERROR: REPLY_ERROR,
    isCanonicalPath: isCanonicalPath,
    createReadMatcher: createReadMatcher,
    queryString: queryString,
    findUnsupportedApis: findUnsupportedApis,
    createFrameStorage: createFrameStorage,
    createFrameHost: createFrameHost,
  };
})();
