# ADR-041: Dashboards run sandboxed

**Status:** Proposed · **Date:** 2026-12-14 (second revision, after the builder's review) · **Deciders:** Rafael ·
**Revises ADR-027** (fragment content injected into the shell; live updates through `/ui/events`). Required by
ADR-040 §7 before the proxy listener accepts writes.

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

1. **Every dashboard renders in a sandboxed frame,** served from its own URL (`/ui/frame/:name`), not `srcdoc`, so it
   carries its own headers instead of inheriting the shell's.
   - The `<iframe>` has `sandbox="allow-scripts"`, without `allow-same-origin`.
   - The frame's response repeats the restriction with a `sandbox allow-scripts` CSP directive.
   - The frame has an opaque origin: no cookie, no `/api`, no shell, no storage.
2. **The frame's CSP blocks network access:** `connect-src 'none'`, no external scripts, styles, images, fonts or
   frames, `form-action 'none'`. Inline code is allowed, since a dashboard is one fragment.
3. **One versioned message contract between shell and frame (`postMessage`), checked against the dashboard's
   source.** The shell learns which dashboard sent a message from the message's `event.source` (the frame it
   created for that dashboard), never from a field in the message, so a frame can't claim to be a bundled one.
   - **Reads:** a named allowlist of GET routes (never auth, users, tokens or sessions), for every dashboard.
   - **Writes:** a named allowlist of write routes, for `file` dashboards only: the POST and PATCH calls the bundled
     dashboards make today, listed per route. `inline` dashboards get reads only. A write still runs with the
     session's scope.
   - **Change events:** the shell forwards ADR-027's live-update events to the frame, with the same fields. This is
     the part of ADR-027 this ADR revises: the frame no longer opens the stream itself.
   - **Storage:** a shell service in place of `sessionStorage`, namespaced per dashboard and cleared by the shell's
     sign-out wipe.
   - **Shell services:** formatting, i18n, toasts and navigation keep their names. A small client (`patty.js`) wraps
     the messages, so dashboard code reads like today's.
4. **The shell gets a strict CSP**, like the login pages, plus `frame-src 'self'`.
5. **Migration.**
   - The bundled dashboards move to the client in the same change.
   - The dashboard guide (`get_dashboard_guide`) teaches the client.
   - `save_dashboard` refuses a fragment that visibly calls `fetch`, `XMLHttpRequest`, `EventSource`, `WebSocket` or
     storage, with a hint naming the client call that replaces it. This is a helpful hint, not the guard: code can
     hide those names. The sandbox and the CSP are what stop it.
   - Existing `inline` dashboards that fail in the frame show a "needs updating" state with the same hint, and an
     agent can re-save them.

## Known limits

- **WebRTC:** CSP's `connect-src` doesn't cover it, and no browser directive blocks it reliably today. A sandboxed
  frame could still try to send data through a WebRTC connection. Revisit when browsers support a `webrtc 'block'`
  directive.
- A `file` dashboard's writes are trusted because the dashboard is released with PATTY. A change to the write
  allowlist goes through review like any route.

## Consequences

- An `inline` dashboard can only see what the allowlisted reads return, and has no ordinary way to send it anywhere.
  The proxy listener can then accept writes (ADR-040 §7).
- Dashboard code changes shape (`patty.get(…)` and `patty.send(…)` instead of `fetch`). The guide, the bundled
  dashboards and the contract test (`test/unit/ui/api-contract.ts`) move together.
- One message hop per request, which is negligible.
- A feature design follows: the message schema, both allowlists, the storage service, the client's API, the frame
  route and headers, and the migration order of the bundled dashboards.
