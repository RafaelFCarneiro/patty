# ADR-041: Agent-saved dashboards run sandboxed, and only this computer saves scripted ones

**Status:** Proposed · **Date:** 2026-12-18 (fourth revision: only agent-saved dashboards are framed; PATTY's own
dashboards move under a strict shell CSP) · **Deciders:** Rafael · **Revises ADR-027** (fragment content injected
into the shell; live updates through `/ui/events`). One of ADR-040 §7's conditions before the proxy listener accepts
writes.

## Context

ADR-027 renders a dashboard by fetching its HTML fragment and injecting it into the `/ui` shell's `#content`. The
fragment's scripts run in the shell's origin, with the person's session:

- they call `fetch('/api/…')` directly, including writes (`cards`, `pending`, `overview`, `tags` and `dashboards` send
  POST and PATCH requests);
- they use `sessionStorage` (`cards`), which the shell also clears on sign-out;
- they listen to the shell's live-update stream (`/ui/events`).

The shell has no Content-Security-Policy; the login and setup pages do.

ADR-027's `source` splits dashboards into two kinds:

- **`file`:** bundled, reviewed and released with PATTY;
- **`inline`:** saved by an agent with `save_dashboard`.

An `inline` dashboard can run code that reads all of the person's data and sends it anywhere. That's acceptable on
one person's machine with one trusted client. It isn't once a remote AI client, or a page that steers one, can save
dashboards.

## Decision

The risk is code PATTY didn't write. `inline` dashboards are saved by agents, which can be steered; `file`
dashboards are PATTY's own code, reviewed and released with it. Each gets the protection that fits it.

1. **Every `inline` dashboard renders in a sandboxed frame,** served from its own URL (`/ui/frame/:name`), not
   `srcdoc`, so it carries its own headers instead of inheriting the shell's.
   - The `<iframe>` has `sandbox="allow-scripts"`, without `allow-same-origin`.
   - The frame's response repeats the restriction with a `sandbox allow-scripts` CSP directive.
   - The frame has an opaque origin: no cookie, no `/api`, no shell, no storage.
   - A default saved over with `save_dashboard` becomes `inline` (ADR-027), so it is framed too.
2. **The frame's CSP blocks network requests:** `connect-src 'none'`, no scripts, styles, images, fonts or frames
   from anywhere but PATTY's own assets, `form-action 'none'`. Inline code is allowed, since a dashboard is one
   fragment. The response also sends `Connection-Allowlist: (response-origin)` for the channels no CSP directive
   covers (see Known limits).
   - The frame can't take itself to an outside address: the shell's `frame-src 'self'` governs where its frame may
     navigate, so no HTTP request leaves. The frame page's own CSP has no directive for this.
3. **One versioned message contract between shell and frame,** over a channel the frame's own document makes
   and hands to the shell that created the frame. The shell identifies the frame by `event.source`, never by a field in the message.
   - **Reads only:** a named allowlist of GET routes (never auth, users, tokens, sessions or another dashboard's
     content). An `inline` dashboard writes nothing.
   - **Change events:** the shell forwards ADR-027's live-update events to the frame, with the same fields. This is
     the part of ADR-027 this ADR revises for `inline` dashboards: the frame doesn't open the stream itself.
   - **Storage:** a shell service in place of `sessionStorage`, namespaced per dashboard and cleared by the shell's
     sign-out wipe.
   - **Shell services:** formatting, i18n, toasts, confirmations and navigation keep their names. A small client
     (`patty.js`) wraps the messages, so dashboard code reads like today's.
4. **PATTY's own dashboards run in the shell under a strict CSP:** `script-src 'self'` with no `'unsafe-inline'`,
   `connect-src 'self'`, assets from PATTY only (no CDN), `frame-src 'self'`, `object-src 'none'`,
   `base-uri 'none'`. Inline styles stay allowed. For that, the bundled dashboards' scripts move to files and their
   inline event handlers to `addEventListener`. Then markup that reaches the page from data (a poisoned
   description rendered without escaping) can't run code. A future frontend framework keeps this rule: a build
   produces no inline scripts.
5. **Migration.**
   - The dashboard guide (`get_dashboard_guide`) teaches the client.
   - `save_dashboard` refuses a fragment that visibly calls `fetch`, `XMLHttpRequest`, `EventSource`, `WebSocket` or
     storage, with a hint naming the client call that replaces it. This is a helpful hint, not the guard: code can
     hide those names. The sandbox and the CSP are what stop it.
   - Existing `inline` dashboards that fail in the frame show a "needs updating" state with the same hint, and an
     agent can re-save them.
6. **Only this computer saves scripted dashboards.** The sandbox narrows what a dashboard can do, but it can't stop
   every leak (see Known limits). So the rule sits on who may save one:
   - `save_dashboard` with a scripted fragment is accepted over stdio and the main port, which are on the person's own
     computer;
   - through the proxy listener (ADR-040), it is refused with a message that names this rule, whatever the token's
     scope. Every other write follows ADR-040 §7.
   - A declarative dashboard format, where an agent saves a description and PATTY's own code renders it, is the
     planned way for remote clients to make dashboards. It is a separate feature, not part of this decision.

## Known limits

- **WebRTC and `<link rel="preconnect">`:** no CSP directive covers them. The frame's response sends
  `Connection-Allowlist: (response-origin)`, which limits its connections to PATTY's own origin, and Chromium 152 and
  later enforce it. Tried in Chromium 158 with the header: nothing reached the outside.
- **Browsers that ignore the header** (Safari, Firefox, older Chromium): a dashboard script can send data out through a
  WebRTC connection or a preconnect's host name. With the header removed in Chromium 158, it could also send it in the
  host name of a navigation that `frame-src` then blocks, and in the full URL of a `<link rel="prerender">`.
- There the limit matters for a scripted dashboard an agent saved on this computer after being steered, for example by
  a poisoned bank description. That risk exists today; the sandbox narrows it, and §6 keeps remote clients out of it.
- A `file` dashboard runs with the session because it is released with PATTY. A bug in one that renders data as
  markup can still alter the page, but under §4 it can't run code.

## Consequences

- An `inline` dashboard can only see what the allowlisted reads return, has no ordinary way to send it anywhere, and
  writes nothing.
- Remote AI clients can't save scripted dashboards at all (§6). Their other writes open on the proxy listener once
  ADR-040 §7's conditions are met.
- Agent-written dashboard code changes shape (`PATTY.get(…)` instead of `fetch`). The guide and the contract test
  (`test/unit/ui/api-contract.ts`) move together.
- PATTY's own dashboards keep calling `/api` directly; only where their code lives changes (§4). Moving them to a
  frontend framework later needs no change to this decision.
- One message hop per request for `inline` dashboards, which is negligible.
- Feature Design 029 is the build plan.
