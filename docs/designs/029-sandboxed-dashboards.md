# Feature Design 029: Sandboxed dashboards

**Type:** Feature design · **Design status:** Proposed ·
**Implementation status:** In progress (steps 1 and 2) ·
**Date:** 2026-12-18 (second revision: only agent-saved dashboards are framed) · Builds ADR-041 (revises ADR-027).
Its last step meets ADR-040 §7's last open condition, `dashboards_sandboxed`.

## Context

Today the shell (`ui/app.js`) fetches a dashboard's fragment, injects it into `#content` and re-creates its
`<script>` so it runs in the shell's origin, with the person's session. The shell loads Chart.js, Flatpickr, Font
Awesome and Google Fonts from CDNs and sends no CSP.

- **Bundled (`file`) dashboards:** ten fragments, about 17,700 lines. Each has one inline `<script>`, and together
  they carry about 127 inline event handlers (`onclick="…"`, in markup and in HTML built by their code). They call
  `/api` directly (40 `fetch` calls, 15 of them writes), use `window.PATTY`, `confirm()`, `location.search` and
  `window.onAppDataChanged`.
- **Agent-saved (`inline`) dashboards:** the same shape, written by an agent through `save_dashboard`, running with
  the same power.

ADR-041 frames the agent-saved ones and puts PATTY's own under a strict shell CSP. This design is how it's built.

## Goals and non-goals

- **Goal:** an agent-saved dashboard can't reach the network, the session, the shell or storage, and reads PATTY's
  data only through a checked message contract.
- **Goal:** PATTY's own dashboards run under a CSP where markup reaching the page from data can't run code, with no
  change to what they do.
- **Goal:** nothing here constrains a later move to a frontend framework (React, Angular or other).
- **Non-goals:** the framework migration itself; the declarative dashboard format for remote clients (ADR-041 §6);
  closing the WebRTC and preconnect limit in browsers that ignore `Connection-Allowlist`.

## Design

### 1. Assets served by PATTY, not CDNs

Chart.js, Flatpickr (with its `pt` and `es` locales and dark theme), Font Awesome Free and Plus Jakarta Sans become
npm dependencies (`chart.js`, `flatpickr`, `@fortawesome/fontawesome-free`, `@fontsource/plus-jakarta-sans`),
served under `/ui/assets/vendor/…` from `node_modules` at fixed paths. Dependabot updates them; their licenses (MIT,
MIT, MIT/OFL/CC BY 4.0, OFL) allow it. Both the shell and the frame use them, which also makes `/ui` work offline.
The SRI host list in `dashboard-template.test.ts` becomes a list of served vendor files.

### 2. The frame page for agent-saved dashboards: `GET /ui/frame/:name`

For an `inline` dashboard the shell renders `<iframe sandbox="allow-scripts" src="/ui/frame/<name>?<the shell's
query>">`, filling `#content`. The frame scrolls itself. `file` dashboards are never served here (404).

- **Same sign-in as the shell.** The shell's page makes the iframe's request, so the session cookie goes with it;
  without a session the route answers 401. Main port only (the proxy listener serves no `/ui`).
- **A full page built by PATTY:** a fixed `<head>` (vendor assets, `app.css`, `patty.js`, the init block), then the
  fragment as stored.
- **The init block,** rendered into `<script type="application/json" id="patty-init">`: protocol version, dashboard
  name, locale, base currency, the currency metadata formatting needs, theme. Settings only, no financial records
  (ADR-013), so formatting works from the first line of dashboard code.
- **Headers:**

  ```
  Content-Security-Policy: sandbox allow-scripts; default-src 'none';
    script-src 'unsafe-inline' <origin>/ui/assets/; style-src 'unsafe-inline' <origin>/ui/assets/;
    font-src <origin>/ui/assets/; img-src data: blob:; connect-src 'none'; frame-src 'none';
    form-action 'none'; base-uri 'none'; frame-ancestors 'self'
  Cache-Control: no-store
  Connection-Allowlist: (response-origin)
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  ```

  `<origin>` is the request's own origin, written out, because `'self'` is unreliable in a document with an opaque
  origin; `PUBLIC_URL`'s origin is listed beside it when auth is required and it is set (a proxy may rewrite `Host`). No `'unsafe-eval'`.

### 3. The bridge: one `MessageChannel` per frame load

1. The frame's `patty.js` makes a `MessageChannel` and posts `{ patty: 1, type: 'ready' }` to `parent`, transferring
   one end of it.
2. The shell accepts it only when `event.source` is the `contentWindow` of the frame it created for the current
   load, `event.origin` is `'null'` and it carries exactly one port. It posts nothing to the frame's window.
3. Everything else goes over that port, with request ids. The shell answers `get` and `storage.*` only after the
   frame's first `load`: an earlier request waits. The channel belongs to the document that made it, so a page the
   frame navigates to never holds it. A second `load` event on the iframe means the frame left its URL: the shell
   removes it, closes the port and shows "needs updating".
4. The shell validates every message with a zod-shaped schema; anything unknown or malformed is dropped.

| Frame → shell | Payload | Answer |
|---|---|---|
| `get` | `path`, `query` | `{ ok, status, body }`, only for paths on the read allowlist |
| `storage.get` / `storage.set` / `storage.remove` | `key`, `value` | the value, namespaced per dashboard |
| `confirm` | `text` | `true` or `false`, from the shell's dialog |
| `toast` | `message`, `kind` | none |
| `navigate` | `dashboard`, `query` | none: the shell navigates |
| `setQuery` | `query` | none: the shell updates its URL |
| `error` | `message`, `kind` (`runtime`, `csp`) | none: feeds "needs updating" |

| Shell → frame | Payload |
|---|---|
| `changed` | the entity list ADR-027's events carry |
| `settings` | a new base currency. A language change reloads the frame, as today |

### 4. The read allowlist

Defined once, in `src/models/dashboard-bridge.ts`, as named entries (method + route pattern): the data GET routes,
never `/api/auth/*`, users, tokens, sessions, grants, invites, setup, or a dashboard's content (the list of names is
allowed). The server renders it as `GET /ui/assets/bridge-allowlist.json` for the shell, so there is one copy. A
test classifies every GET route in the OpenAPI document as allowed or excluded by name, so a new route can't ship
unclassified.

### 5. The client: `patty.js` in the frame

`window.PATTY` keeps the members dashboards use today (`toast`, `current`, `escapeHtml`, `formatNumber`,
`formatMoney`, `formatDate`, `formatDateTime`, `baseCurrency`, `i18n`, `locale`, `refusal`, `errorCode`), formatting
from the init block. New: `PATTY.get(path, query)` → `Promise<{ ok, status, body }>` (sent at once on the frame's own
channel; the shell answers it only after the frame's first load), `PATTY.storage.get/set/remove`, `PATTY.confirm(text)`
(native `confirm` is blocked in the sandbox on purpose; the shell's dialog opens with a fixed line, caps the text at
300 characters and allows one at a time),
`PATTY.onChange(fn)`, `PATTY.navigate(dashboard, query)`, `PATTY.setQuery(query)`. `location.search` keeps working.
`patty.js` forwards `window.onerror`, unhandled rejections and `securitypolicyviolation` events as `error`.

### 6. Storage

The shell keeps each frame's values in `sessionStorage` under the existing prefix plus the dashboard name, so the
sign-out wipe clears them. 64 KB per dashboard (named constant).

### 7. "Needs updating" and `save_dashboard`

- An `inline` dashboard whose fragment visibly uses `fetch`, `XMLHttpRequest`, `EventSource`, `WebSocket`,
  `sessionStorage`, `localStorage`, `document.cookie`, `parent` or `top`, or that reports a `csp` error, or that
  leaves its URL, shows a shell banner (shell i18n, en/pt/es): what failed and the `PATTY` call that replaces it.
- `save_dashboard` refuses the same names with the same hint (a hint, not the guard).
- Through the proxy listener, a fragment with any `<script>`, `on*=` attribute or `javascript:` URL is refused,
  naming ADR-041 §6's rule, whatever the token's scope.
- `get_dashboard_guide` teaches the client API.

### 8. PATTY's own dashboards under a strict CSP

- Each bundled fragment keeps its markup and its `<style>`; its script moves to `ui/dashboards/<name>.js`. The shell
  loads the script by `src` from `/ui/assets/dashboards/<name>.js`, in place of re-creating an inline `<script>`. A file
  only registers its page (`PATTY.definePage`); the shell injects the markup and starts the page when both have arrived
  and that load is still the one on screen, so a script that arrives late never runs on another page. The markup's
  first element names its script (`data-patty-page`), so a renamed bundled dashboard still loads it; `save_dashboard`
  refuses a fragment carrying that attribute, which would be a built-in page without its script. The shell runs no
  `<script>` found in a fragment, and a tab left open across an update loads the next page in full (docs/ui.md).
- Inline handlers (in markup and in HTML strings the code builds) become `addEventListener` calls or one delegated
  listener per container with `data-action` attributes.
- Step 1 already sends `frame-ancestors 'self'; frame-src 'self'` on the shell, so another site cannot embed it and
  navigate the dashboard frame before the handshake, and the frame cannot navigate to an outside address. It also sends
  `Cross-Origin-Opener-Policy: same-origin`, so a page that opened the shell cannot be sent what a dashboard reads.
  Step 3 keeps `frame-src 'self'` in the full policy.
- Then the shell's CSP:

  ```
  default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:;
  font-src 'self'; connect-src 'self'; frame-src 'self'; form-action 'self'; object-src 'none';
  base-uri 'none'; frame-ancestors 'none'
  ```

- Nothing else about the bundled dashboards changes: they keep `fetch`, `window.PATTY`, `confirm()` and
  `window.onAppDataChanged`. A framework migration later replaces these files without touching §2–§7.

## Options considered

- **Frame every dashboard, bundled included** (the first revision). Rewrites all ten bundled dashboards to the
  client and needs a write allowlist, work a framework migration would redo. Their code is PATTY's own; a strict CSP
  is the protection that fits it.
- **Do the framework migration now** instead of §8. It removes inline scripts too, but it's a rewrite of ~17,700
  lines plus a build, i18n and chart wrappers: weeks of work and regression risk, on the critical path of tailnet
  writes. §8 is mechanical and small; the framework can follow when it's wanted.
- **`srcdoc` frames; `window.postMessage` for everything; CDN hosts in the frame's CSP; `allow-modals`.** Rejected:
  no own headers; messages to `'*'` would reach a frame that navigated away; a way out through anything the CDN
  serves; native dialogs over the page.

## Plan

1. **Untrusted code contained** (`feat`): §1 vendor assets (shell switched too), §2 frame page, §3 bridge, §4 read
   allowlist, §5 `patty.js`, §6 storage, §7 banner, `save_dashboard`'s hint and the guide. `inline` dashboards
   always render framed from here on.
2. **Bundled scripts out of the page** (`refactor`, two PRs): §8's move to files and to listeners. First `tags`,
   `dashboards`, `categories`, `comparative`, `projections`, `budget` (about 38 handlers); then `overview`,
   `pending`, `accounts`, `cards` (about 89). A test fails on any `<script>` body or `on…=` attribute left in
   `ui/dashboards/*.html` or in HTML strings in their scripts.
3. **Close** (`feat`): the shell's strict CSP; §7's proxy refusal for scripted saves; `dashboards_sandboxed` counts as
   met; ADR-041 → Accepted; ADR-040's plan and `docs/architecture.md`'s §7 line.

## Testing

- Unit: the bridge's sender check (wrong `source`, wrong origin, a `ready` without exactly one port), schema rejection, the read allowlist,
  storage namespacing, cap and wipe, `patty.js` refusing a request the shell could not read and its compatibility members.
- Exhaustive: GET routes classified; no inline script or handler left in the bundled dashboards (step 2).
- Integration: `/ui/frame/:name` needs a session, refuses `file` dashboards, serves the init block without records
  and exactly the headers above; the shell sends its CSP (step 3); vendor files are served with the right types.
- Browser enforcement can't be checked in jsdom. A **canary dashboard** in `test/fixtures/` tries `fetch` to `/api`
  and to an outside host, `document.cookie`, `sessionStorage`, `top.location`, a `<form>` post, an outside image and
  `new WebSocket`. The live check saves it as an `inline` dashboard: every attempt must fail and "needs updating"
  must show. After step 3, every bundled dashboard is clicked through once with the browser console open: no CSP
  violation.
- The canary does not try WebRTC or preconnect, since a page cannot see whether they reached the outside. Check them
  by hand in Chromium against a local STUN address and an outside host, watching the receiving side.

## Known limits

ADR-041's: no CSP directive covers WebRTC or `<link rel="preconnect">`. The frame's `Connection-Allowlist` header
blocks both in Chromium 152 and later (tried in 158). Safari, Firefox and older versions ignore it, and there a
dashboard script can still send data out: through either, through the host name of a blocked navigation, or through a
`<link rel="prerender">`. The frame cannot load an outside page, before or after its first `load`: the shell's
`frame-src 'self'` governs where its frame may go. One blocked before the first `load` leaves the browser's error page
in the frame with no banner. Inline styles stay allowed in both the frame and the shell; under these CSPs they can't
load anything from outside. Browsers honour `Cross-Origin-Opener-Policy` only on https or a loopback address: elsewhere
the shell drops its `window.opener`, so a dashboard cannot post to the page that opened it, but that page keeps its
handle and could message a dashboard that listens for it.

## Implementation prompt

Implement step 1 of `docs/designs/029-sandboxed-dashboards.md`, off the latest main. Read ADR-041, ADR-027,
ADR-013, `docs/ui.md`, `ui/app.js`, `ui/money.js`, `ui/shell.html` and `ui/guides/dashboard-building.md` in full
first.

1. Vendor assets (§1): the four npm dependencies, served under `/ui/assets/vendor/` at fixed paths; the shell moves
   to them; the template test lists served files instead of CDN hosts.
2. `GET /ui/frame/:name` (§2): session required, main port only, `inline` dashboards only, the fixed head, the init
   block, the headers exactly as listed, the shell's query passed through.
3. The bridge (§3) in the shell and `patty.js` (§5) in the frame: message schemas, the `MessageChannel` handshake,
   the sender check, second-`load` detection, `error` forwarding.
4. The read allowlist (§4), rendered for the shell, with the exhaustive classification test.
5. Storage (§6), the "needs updating" banner (en/pt/es), `save_dashboard`'s hint and the guide (§7). The proxy rule
   waits for step 3.
6. `inline` dashboards always render in a frame; `file` dashboards are unchanged.
7. Docs: `docs/ui.md`, `docs/mcp-tools.md` (`save_dashboard`), `docs/architecture.md`, this design's status line.
8. The canary dashboard fixture, and the live check in the PR description.

### Finish: the Definition of Done (CLAUDE.md), /patty-review (feature-sized), deviations and known limits.
