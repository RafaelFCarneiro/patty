# PATTY v2 — UI / `/ui` surface (as built)

> The browser dashboard surface: the app shell, dashboard fragments, the file/inline `source` model, and
> SSE live-update. Architectural decisions + rationale: **ADR-013** (data-less local dashboards) and
> **ADR-027** (app shell, file-backed defaults, fragments, live update). This file is the **as-built**
> reference for `/ui`; `docs/architecture.md` points here rather than carrying the detail.

## Model: the `dashboards` table

`dashboards` (`id` PK, `name` UNIQUE, `html` nullable, `source: inline|file` DEFAULT `inline`, `path` nullable,
`updated_at`, `version`) stores **content fragments**, keyed by `name` for every consumer-facing surface. `id`
is a surrogate identity, internal only (Feature Design 013 Phase 1) — never on the wire, never a tool argument.

A **fragment** is `<section>`-level markup plus its script, and — only if needed — one short `<style>` for layout
specific to that dashboard. An agent-saved fragment carries the script inline, running its init once it is in the
page. The bundled ones keep their script in a file beside the markup (see "A bundled page's script"), and
`<name>.html` below names the page, its script file included. It is **not** a full HTML page (no
`<!doctype>`/`<html>`/`<head>`/`<body>`; the shell owns those and
the one Chart.js `<script>`). Shared shapes use the shell's classes and formatting uses `window.PATTY` (see "The
fragment's shell API"); `get_dashboard_guide` holds the rules.

A `CHECK` constraint (`dashboard_source_content`, `diplomat/db/schema.ts`) enforces **exactly one of
`html`/`path` per source** at the schema level; `saveDashboard`/`renameDashboard` (`controllers/dashboards.ts`)
and `adapters/dashboards.ts`'s `modelToDb` enforce the same on the write side.

## `source`: the sole default/custom discriminator (ADR-027 Phase 2)

There is no separate `kind` column — `source` alone distinguishes default from custom:

- **`file`** — content resolved by reading a repo-relative `.html` file under `ui/dashboards/` at read time
  (`dashboardsRepo`'s `get`/`findByName`); the row's `html` is always `NULL`. File reads are I/O, so they live
  in the repo (never in the pure `adapters/dashboards.ts`), and are cached in memory for the process lifetime.
  `path` is confined to `ui/dashboards/` by a resolve-and-prefix check (`resolveDashboardFilePath`) —
  defense-in-depth, since `path` is only ever bootstrap-supplied.
- **`inline`** — content stored in the `html` column; `path` is always `NULL`. Custom dashboards, authored via
  `save_dashboard`.

**Security invariant (non-negotiable):** only bootstrap ever registers a `file`-backed row. **`save_dashboard`
always stores `source: 'inline'`, `path: null`** — regardless of what the target name previously was, saving
over a file-backed default's name *detaches* it into a custom inline row. A custom dashboard can therefore
never carry a caller-influenced `path`, which closes the path-traversal surface entirely.

The menu (`ui/app.js`'s `renderMenu`) places the seven most-used defaults directly in the sidebar and the rest
in a `#more-dropdown` overflow menu (Activity first), split by two hardcoded name-order lists
(`mainSequence`/`dropdownSequence`) rather than by `source` — every file-backed default has a fixed slot either way.
The `…` button is highlighted while a page of its menu is open. `inline` (custom) dashboards
are never in either list, so they always fall through to the dropdown, appended after a plain `<hr
class="sidebar-divider">` separator (`ui/app.css`) once at least one exists — there's no labeled "Custom"
group, just a divider ahead of whatever customs `list_dashboards` returns.

## The app shell (ADR-027 Phase 1)

Real, version-controlled files at the package root, sibling to `src/`/`drizzle/`, shipped via `package.json`'s
`files` array. `ui/` is resolved relative to the serving module (`fileURLToPath(new URL('../../../../ui',
import.meta.url))`), the same pattern bootstrap uses for `drizzle/`, so it works under `tsx src/...` (dev) and
`node dist/...` (published) regardless of `cwd`.

- **`ui/shell.html`** — shared `<head>` (links `ui/app.css`; the vendor tags are the `<!--patty:vendor-head-->` marker,
  which `registerUiRoutes` replaces with `renderVendorHead` — Chart.js, Flatpickr (dark theme, pt and es locales), Font
  Awesome and Plus Jakarta Sans from `/ui/assets/vendor/`, no CDN and no third-party host), the left nav menu
  (`#dashboard-menu`), and the `#content` container dashboards render into. A bundled (`file`) fragment loads none of
  these itself — Chart.js and Flatpickr are shell-provided globals — and a fragment carrying its own
  `<script src>`/`<link>` is rejected by `save_dashboard` (see Management flows below).
  `test/integration/http/dashboard-template.test.ts` lists the served vendor files instead of CDN hosts: no page carries
  an external URL.
- **`ui/app.css`** — shell/layout styling for the sidebar-nav shell (menu, toolbar chrome, Flatpickr theme
  overrides), reworked from the original per-dashboard `<style>` blocks rather than a verbatim lift of them.
  Also owns the shared dashboard-fragment component classes — see below.
- **`ui/app.js`** — the shell client: renders the menu from `GET /api/dashboards` (see the `source`
  discriminator section above for how defaults vs. customs are placed), resolves the active dashboard name
  from `location.pathname`, fetches its fragment (`GET /api/dashboards/:name`), and injects a bundled one into
  `#content`; an agent-saved (`inline`) one renders in a sandboxed frame instead (see the next section). Handles menu
  clicks (`history.pushState`, no reload) and direct/refresh navigation to
  `/ui/:name`. A bundled page starts as the next bullet says.
- **A bundled page's script** (Feature Design 029 §8). Each keeps it in `ui/dashboards/<name>.js`, which only
  registers the page: `window.PATTY.definePage('<name>', function () { … })`. The first element of its markup carries
  `data-patty-page="<name>"`, which is the script the shell asks for, so a bundled page renamed since still finds it
  (without it, the row's name); `data-page` is free for a dashboard's own use. The shell loads
  `/ui/assets/dashboards/<name>.js` once per shell page, and puts the markup in place and calls the registered
  function only when both have arrived and that load is still the one on screen; every visit calls it again, so a
  script that arrives after the person moved on starts nothing. A script that cannot be loaded, or registers nothing,
  shows the failed-dashboard error and is asked for again on the next visit; an error thrown while the page starts
  goes to the diagnostic box and leaves the page as it is. The shell runs no `<script>` found in a fragment: one
  inserted with `innerHTML` is inert.
- **A tab left open during an update.** The shell page carries the version that served it (`<meta name="patty-version">`,
  filled in by `routes/ui.ts`). `/api/status`, asked at load and each time the event stream opens, may answer another
  one, and from then on the next change of page
  (the menu, Back or Forward, a framed dashboard's `PATTY.navigate`) is a full load of that address, query included,
  instead of a swap. It never reloads while the person stays: a language change then redraws the menu and reaches the
  page as an ordinary `userSettings` event. A failed call or a reply without a version changes nothing, and while
  signing out it never loads a page in full. What it does not catch, each fixed by a manual reload:
  - a tab opened on a version that did not do this;
  - a change of page in the few seconds before the stream opens again and the status call answers, which still swaps;
  - a source checkout updated without its version string changing.
- **`ui/money.js`** (ADR-026 Phase 1) — shell-provided `window.formatMoney(value, currencyCode, opts?)`, loaded
  before `app.js` so it's ready before the first fragment script runs. ISO fiat (BRL/USD/MXN/COP) formats via
  `Intl.NumberFormat`'s currency style, each in its own market's locale (`pt-BR`, `es-MX`, `es-CO`; `en-US` otherwise); MXN and COP swap their bare `$` for the seed symbols `MX$`/`COL$` so neither reads as USD; a non-ISO code (USDC/BTC) falls back to that currency's own
  symbol + decimals instead — **not** via try/catch (a syntactically-valid-but-unrecognized 3-letter code like
  `BTC` never throws there; it silently mis-formats with a fiat-shaped 2 decimals and no real symbol), but via
  an explicit `Intl.supportedValuesOf('currency')` membership check. Symbol/decimals come from
  `window.__appCurrencies`, populated once at shell boot from `GET /api/currencies`
  (`app.js`'s `bootPromise`, sequenced before the first `loadDashboard()` call so the metadata is never missing
  on first paint). Every fragment that formats money calls this instead of its own `Intl.NumberFormat(...,
  {style:'currency', ...})`. It also exports `window.DEFAULT_CURRENCY` — the user's base currency (`app.js` reads `GET /api/preferences`
  after the currency metadata and, before the first fragment renders, calls `window.setBaseCurrency(code)`,
  which sets `DEFAULT_CURRENCY` and `BASE_CURRENCY` only for a code the metadata knows; a failed or unknown
  value keeps the last-resort `'BRL'` and never blocks the page) — and the currency-map arithmetic
  every dashboard's per-currency aggregation depends on (issue #174) — `addMultiCurrency(map, currency,
  amount)`, `valueIn(map, currency)`, `primaryCurrencyOf(map)` (the base currency when the map has it, else the
  most active currency — non-zero, then largest amount — else the first key alphabetically; an empty map gives
  `DEFAULT_CURRENCY`), `magnitudeOf(map)`, `mergeCurrencyMaps(...maps)`
  (additive; `Object.assign`/spread would silently drop a currency present in more than one input map instead
  of summing it), and `formatMultiCurrencyWith(map, formatFn, delimiter?)` (renders every currency in a map
  side by side via the caller's own `formatFn`; skips a zeroed-out currency only when a non-zero one is ALSO
  present — an all-zero map, e.g. a USD-only month whose income and expense net to exactly zero, still names
  its real currencies instead of silently falling back to a DEFAULT_CURRENCY-labeled zero, which would
  mislabel that USD zero as BRL). These are locale-independent operations (`addMultiCurrency` intentionally
  mutates its `map` argument in place — an accumulator, not a pure function — the rest don't mutate their
  inputs), so they're defined once here instead of copy-pasted into every fragment. A fragment that formats money
  keeps a thin local `formatCurrency` over `window.formatMoney`; `overview.html`, `pending.html` and
  `accounts.html` call the shell's `window.PATTY.formatMoney` instead, which already knows the PATTY language. A fragment that renders
  several currencies side by side adds a one-line `formatMultiCurrency(map, delimiter)` that delegates to
  `formatMultiCurrencyWith(map, formatCurrency, delimiter)`: this shell-loaded, load-once module has no access to
  the language, so the delegation is how a fragment reuses the shared sort/fallback logic without sharing that
  dependency.
- **`ui/dashboards/*.html`** (ADR-027 Phase 2) — the default dashboard fragments, one file per default (plus its
  `<name>.js`), git-versioned and read-only at the install location; bootstrap reconciles the
  `.html` files into `source: 'file'` rows. So `GET /api/dashboards/:name`, and the Dashboards page's "View code" and
  "Download", give a bundled page's markup without that script. Saving that markup back is refused (see Management
  flows); a copy already saved keeps showing as it is, and deleting it brings the built-in back.
  `accounts.html` and `budget.html` render an opt-in converted grand total where the backend already exposes
  one — `accounts.html` reads `get_account_balances`'s `consolidatedNetWorth` (`{ baseCurrency, total,
  excluded }`) as-is, no `displayCurrency` param needed; `budget.html` requests `get_budget_status` with
  `?displayCurrency=<baseCurrency>` and reads its `converted` block (`{ displayCurrency, total, stale, asOf,
  excluded }`, Feature Design 021). `budget.html` takes the expense total and each category's spending from the
  month's expense transactions, each counted once, per currency, and the limits and the spending they cover from the
  status lines: a sub-category limit is part of its category's in the same currency and counts on its own only where
  the category has none. A row's amount and its Effective and Pending show all its spending; its percentage, bar,
  over-budget mark and Remaining measure the covered part, with a note when that is less than the spending in a
  currency that has a limit. The Committed and Usage figures and the comparison chart's unused limit use covered
  spending only. The comparison chart is incomes against all expenses, and the trend chart draws from the same two
  reads as the rest of the page. A read that fails shows an error and no figures. `budget.html` shows the limits of
  the month on screen, with a note under a category for each line whose budget has an end ("only in December" for a
  one-month temporary one, otherwise "until June", with the year when it is not the one on screen);
  a note names the sub-category, and the currency when its target has more
  than one. A fragment flags an old quote from the API's own flags, never by comparing `asOf` dates (a fiat rate or market price ages by weekday hours, holidays not covered): `priceStale` is "cotação antiga" and `rateStale` "câmbio antigo" on a position or holdings block, `stale` either one (`ui/guides/dashboard-building.md`). `overview.html` follows `accounts.html`'s pattern: its own
  `/api/accounts/balances` call already returns `consolidatedNetWorth`, so the "Net worth (home currency)"
  badge on the Bank Accounts widget needs no extra fetch — same `window.PATTY.formatMoney(total, baseCurrency)` +
  excluded-count note rendering, with an "n.a." fallback when the field is absent (e.g. the balances fetch
  failed) rather than showing a fabricated number — unaffected by the issue #174 fix below. `budget.html`,
  `overview.html`, `comparative.html`, and `projections.html` compute their other KPI, calendar/day,
  category, and heat-map totals client-side from raw `/api/transactions`, bucketed per currency (issue #174
  fix) via `ui/money.js`'s shared `addMultiCurrency`/`valueIn`/`primaryCurrencyOf`/`magnitudeOf`/
  `mergeCurrencyMaps`/`formatMultiCurrencyWith` (originally defined once per fragment — `budget.html` first —
  then consolidated into `money.js` so the four fragments share one implementation instead of four copies):
  every accumulator is a `{currency: amount}` map rendered with each fragment's own local
  `formatMultiCurrency` (a thin delegate to the shared `formatMultiCurrencyWith`, never a single blended
  number), a row/cell's own percentage or bar width compares same-currency amounts only (`primaryCurrencyOf`
  picks that row's representative currency), and Chart.js series (needing one numeric series) render the
  primary currency only, labeled via a tooltip/axis-tick callback calling `formatCurrency(value, currency)`
  (matching `budget.html`'s existing chart-formatting pattern) so a USD/BTC-only chart isn't shown as bare
  unitless numbers — the KPI/table text above them already shows every currency
  correctly. `overview.html`'s compact calendar day cells (no room for multiple currency lines) resolve
  income/expense/transfer as three independent `primaryCurrencyOf` picks — never one shared currency for
  the whole day, which would silently zero out (and hide) a real flow whenever it happened to be in a
  different currency than whichever flow dominated that day — and render each via `formatCurrencyNoSymbol`;
  the full per-transaction, per-currency breakdown is one click away in the day-details drawer.
  `comparative.html`'s category sort order and `projections.html`'s heat-map cell/row/column totals combine
  a category's effective + pending (or a cell's own transactions) with `mergeCurrencyMaps` rather than
  `Object.assign`/spread, which would silently let one currency's pending amount overwrite that same
  currency's effective amount instead of summing them. The heat map's color-intensity scale (opacity) also
  tracks its running max **per currency** rather than one shared max across the whole matrix — comparing a
  0.05 BTC cell's raw units directly against a 10,000 BRL cell's would always crush BTC toward the opacity
  floor regardless of its own relative size, so each currency's cells are only ever compared against that
  same currency's own max. `comparative.html` and `projections.html` take the language from `window.PATTY.i18n` and every amount,
  percentage and date from the `window.PATTY` formatters; neither fetches the locale. Each load takes
  `window.PATTY.current()` and a load counter, and writes into the page only if it is still the latest load on screen.
  None of the four fragments convert across currencies client-side (that would duplicate the backend's
  `consolidateInCurrency` rate/staleness logic in JS); a converted grand total for
  `comparative.html`/`projections.html`, matching `budget.html`'s `displayCurrency` pattern, would require
  moving their aggregation to a server endpoint first and is deferred as a follow-up (issue #193).

## Shared component classes across fragments (issue #164)

`ui/app.css` owns the base rule for nine component classes independently reused across the nine default
fragments (`.spinner`, `.loading-overlay`, `.toast-container`/`.toast`, `.modal-overlay`/`.modal-box`/
`.modal-title`, `.panel`, `.form-group label`/`.form-control`/`.form-control:focus`, `.kpi-card`,
`.btn-action-primary`, `.net-worth-summary`/`.nw-label`/`.nw-total`/`.nw-excluded`) instead of each fragment
defining its own full copy. What each fragment kept locally, and why, follows one rule:

**A property is only moved into the shared base if every fragment that uses the class declares that
property at all** — either with the identical value everywhere (safe outright), or with the most common
value becoming the base default while every fragment whose value differs (whether that's a true majority or
just a plurality) keeps a small local override for just that one property (in the fragment's own `<style>`
block, injected into `#content` after `app.css` in DOM order, so it wins the cascade for anything it
declares). A property a fragment never declared for that class is **never** centralized,
even when most fragments agree on it — centralizing it would make that fragment silently inherit a property it
never asked for. This is why, for example, `.modal-overlay`'s `background`/`z-index` are shared with per-file
overrides (every user sets both, just to different values) while its `width`/`height` stay fully local
(`dashboards.html`'s modal uses `top/right/bottom/left` insets instead and never declared them at all).

Several components turned out too structurally divergent to share a *full* base safely under this rule:
`dashboards.html`'s `.modal-card`/`.modal-header`/`.btn-close-modal` (a different markup shape from every
other fragment's `.modal-box`, sharing only `.modal-overlay`/`.modal-title`'s name with the lifted base). The
messages of `cards.html`, `budget.html`, `tags.html`, `dashboards.html`, `overview.html`, `pending.html`,
`accounts.html` and `categories.html` come from the shell's own toast container (`PATTY.toast`, below), styled by
`app.css`; no fragment carries a toast of its own.

One property was deliberately kept local everywhere despite passing the rule above: `.btn-action-primary`'s
`display` is declared by all six of its consuming fragments (three `flex`, three `inline-flex`), which
technically qualifies for a majority-default-plus-override lift like every other divergent property — but it
was left fully local to each fragment instead, favoring the simplicity of "every fragment's own rule is
self-contained for this one property" over chasing the base-vs-override split for a single, cheap-to-repeat
declaration. State-modifier rules the original issue also named as candidates (`:hover`/`:disabled` on
`.btn-action-primary`, and `pending.html`'s richer `.kpi-card` variants — `:hover`, `.income`/`.expense`/
`.net`) never shared enough structure across fragments to lift safely either, and stay fragment-local.

`.net-worth-summary`/`.nw-*` joined the shared base later, once `overview.html` reused `accounts.html`'s
net-worth badge (see the `ui/dashboards/*.html` bullet above): `.net-worth-summary`, `.nw-label`, `.nw-total`,
and `.nw-excluded` are identical in both, so they moved to `ui/app.css`; `.nw-total.na` (the "n.a." fallback for
a missing `consolidatedNetWorth`) is declared only by `overview.html` — `accounts.html` hides the block
outright instead — so it's never centralized and stays local to `overview.html`'s own `<style>` block.

Verified with zero visual regression: for every fragment, `getComputedStyle` was captured (as a single hash
over the full property set of every one of these selectors) before and after the refactor and confirmed
byte-for-byte identical — not just spot-checked.
[#164](https://github.com/RafaelFCarneiro/patty/issues/164) tracked this as deferred work when the
fragments were first converted to files.

## The fragment's shell API

What a saved fragment can rely on without declaring it (the dashboard guide names exactly this; a test checks
every guide class against `ui/app.css`):

- **Classes** (`ui/app.css`, "Fragment component layer"): `.panel` (section box), `.cards-grid` + `.card` with
  `.card-label`/`.card-value`, `.chart-box` (fixed height, `position: relative`), `.table-wrap` + `.data-table`,
  `.state` + `.state-error`, `.muted`, `.visually-hidden`, `.dashboard-header` + `.header-actions` (title row with
  actions), `.dashboard-container` (page wrapper with the shell's column layout: flex, column, 1.5rem gap) and `.header-title-area` (title + subtitle block). Every
  fragment opens with the same page header, which the guide shows and a test pins against the bundled
  dashboards: `<div class="dashboard-container"><header><div class="header-title-area"><h1><i class="fa-solid
  fa-…"></i> Title</h1><p>Subtitle</p></div><div class="header-actions">…</div></header>…</div>` (Font
  Awesome comes from the shell). Only `overview`, `tags`, `categories` and `dashboards` open on the bare
  `<header>` without the wrapper (their spacing comes from their own margins); a test names them. Layout specific to one dashboard goes in a short `<style>` block in the fragment. The bundled
  dashboards keep their own `<style>` blocks and never declare a selector for one of these classes, except
  the ones a test lists as locally extended (`LOCALLY_EXTENDED`): `.panel`, whose base predates the layer;
  `.controls-area`, which `budget.html` widens and wraps; `.select-custom`, which `overview.html` styles more
  plainly; and `.btn-action-primary`/`.btn-action-secondary`, whose padding, radius and display differ per
  fragment (`pending.html`'s own chart wrapper is `.pending-chart`).
- **Header controls**: `.controls-area` (a labelled group of selectors: panel background, border, 14px radius),
  `.select-custom` (`.select-native` is the same look on a native select, for the bundled dashboards),
  `.btn-action-primary` and `.btn-action-secondary` (inline-flex, `0.6rem 1.25rem`, 10px radius: a button is
  complete from the shell alone). The header's `.header-actions` holds a `.controls-area` with a `<label>` and
  its controls, and buttons carry a `btn-action-*` class — a bare `<button>` renders as the browser default.
- **Overflow**: `main#content` has `min-width: 0`, so a wide table scrolls inside its `.table-wrap` instead of
  stretching the page. `.card` is an inline-size container and `.card-value` is sized to it
  (`clamp(1.1rem, 11cqi, 1.6rem)`, `white-space: nowrap`, tabular numerals), so a figure shrinks and never
  wraps; one still too long for a very narrow card scrolls sideways (`overflow-x: auto`) so every digit stays
  reachable.
- **Language**: once `/api/status` answers, the shell sets `<html lang>` to the BCP-47 tag of the resolved UI
  locale (`pt` → `pt-BR`, `es` → `es`, `en` → `en-US`; `en-US` if the call fails) and
  `window.PATTY = { locale, baseCurrency, formatMoney, formatNumber, formatDate, formatDateTime, i18n, errorCode,
  refusal, escapeHtml, toast, current, definePage, delegate, listenWhileOnScreen, deleteAfterPreview }` — the shell's,
  for the bundled dashboards that run in it (the `PATTY` of an agent-saved dashboard's frame is described in
  § Sandboxed dashboards); the formatters are all `Intl` with that tag.
  - `baseCurrency` reads `window.BASE_CURRENCY` and falls back to the default currency.
  - A missing value (`null`, `undefined`, `NaN`, an invalid date) formats as `—` (`EMPTY_VALUE`), never 0.
  - `formatMoney(value, code, opts)` wraps `window.formatMoney` (`ui/money.js`, crypto-aware precision and symbols) with
    the UI locale as default; `opts.maximumFractionDigits` keeps up to that many digits after the point when that is
    more than the currency's own, as for a unit price.
  - `formatDate` renders a `YYYY-MM-DD` day as that calendar day. A date or time component option (`year`,
    `month`, `hour`, …) replaces the default `dateStyle`/`timeStyle`; any other option (`timeZone`, `hour12`, …)
    merges over them.
  - Every member reads the current locale and base currency when called. A `userSettings` event re-reads `/api/status`
    and `<html lang>`; if the language changed, the shell **reloads the current dashboard** (`loadDashboard`) instead of
    forwarding the event (except in a tab left open during an update, which keeps the page and forwards the event), so a
    fragment reads `window.PATTY.locale` once at render and needs no refresh logic. A base-currency-only change is
    forwarded to `window.onAppDataChanged` as before. History navigation before the shell is ready is ignored: boot
    loads whatever the URL names by then, and only the latest dashboard load renders.
  - `window.PATTY.current()` returns a function that stays true only while the dashboard load that took it is still
    the one on screen (the shell bumps a load counter in `loadDashboard`). After an `await` a fragment checks that
    function before touching the page, which a reload of the same dashboard has replaced (`cards.html` does in its
    initial load, default-bill check and bill load).
  - `window.PATTY.delegate(root, { type: { action: handler } })` puts one listener per event type on `root`, an element
    of the page, so it goes away with the page. A control names its handler in `data-action` and the nearest one to the
    event's target wins, if it is inside `root` (one outside it runs nothing); the handler gets `(control, event)` and
    reads the control's values from its `data-*`. A page's roots must not be nested in one another, or one event would
    run a handler in each. A disabled control runs nothing.
  - `window.PATTY.listenWhileOnScreen(type, handler)` listens on `document` for what no element of the page hears
    (Escape, a click outside a menu); the shell removes the listener as soon as another page starts to load.
  - `window.PATTY.i18n(table)` returns `{ t(key), fill(key, values), translate(root = document) }` bound to that
    table and to the shell language at the call (`en`, `pt` or `es`, `en` when the table has none). `t` returns the
    key itself for a key the table lacks; `fill` replaces each `{name}` of the text with its value, verbatim (`$&`
    stays literal); `translate` writes `data-i18n` as text (escaped when a leading icon is kept), `data-i18n-placeholder`,
    `data-i18n-title` and `data-i18n-aria-label` inside `root`. A request that outlives its page still reads that
    page's own table, whatever dashboard is on screen by then.
  - `window.PATTY.escapeHtml(text)` escapes `& < > " '`; `null` and `undefined` read as empty text. `text.fill` does
    not escape, so wrap its result in `escapeHtml` before putting it into HTML.
  - `window.PATTY.toast(message, kind = 'success')` shows an escaped message (kind `success`, `error` or `info`) in
    the shell's one toast container (`#shell-toast-container`, styled by `app.css`; a silent no-op if the page has no
    such container) and dismisses it after a few
    seconds, so it shows whichever dashboard is on screen when a write completes.
  - `window.PATTY.refusal(res, { words, fallback })` returns a Promise of the text for a refused request. The reply is
    `{ error: { code, … } }` and has no `message`; the text is the page's words for `error.code` (`words` maps
    `window.PATTY.errorCode.<name>` to a function of the error, so the values it fills stay in the page), else the
    server's issues followed by its hint, else `fallback` (already translated). A word function that answers `undefined`
    has no words for that error, and the reply is read as if the page had none for the code (`dashboards.html` words
    only the refusal of a built-in page's copy, and shows the server's reasons for any other invalid upload).
    `window.PATTY.errorCode` names the codes a page keys its words by: a page never spells a code
    (`test/unit/ui/shell-page-helpers.test.ts` fails on a quoted one), and a code the shell names must be one the API
    sends.
  - `window.PATTY.deleteAfterPreview(url, { method, body }, approve)` runs a delete in its two steps (ADR-040 §8). It
    sends the request with `body` as JSON (`{}` when none, and without any `confirmation` it carries); a reply other than `428` is returned as it is (a refusal,
    or `{ deleted: false }` for a record already gone). On `428` it calls `approve(preview.wouldDelete)`, which shows
    what would go in the page's confirmation dialog (`confirm`) and answers yes or no, or a promise of it (only `true`
    sends); on yes it sends the request
    again with `confirmation` added to its body and returns that reply, on no it returns `null` and nothing is
    deleted. `tags.html`, `dashboards.html`, `pending.html`, `cards.html` (a charge, a bill payment's revert),
    `accounts.html` (a transaction) and `categories.html` (a category or sub-category) delete this way; the dialogs
    show the preview's counts (a tag's transactions, a category's merchant rules, the payment's amount and date). A revert of a paid bill with
    no payment deletes nothing and only reopens the bill, so `cards.html` asks for that in its own dialog first.
  - A refused confirmation (`confirmation_invalid`, `confirmation_expired`, `confirmation_other_record`,
    `record_changed`, all in `window.PATTY.errorCode`) reads in the shell's own words, in en, pt and es, through
    `refusal`, unless the page's `words` name the code: nothing was deleted, try again.
- **A dashboard's script** runs inside one function, so its tables, state and functions stay private to that load. In a
  script file, controls carry `data-action` and `data-*` values (escaped as HTML) and the page's `ACTIONS` table, given
  to `PATTY.delegate`, says what each runs: no `on…=` attribute or `javascript:` URL, in markup or in built HTML
  (`test/unit/ui/dashboard-no-inline-code.test.ts`).
- **Chart.js**: `Chart.defaults.color`, `borderColor` (grid), `font.family` and `plugins.legend.labels.color` are
  read from `:root` (`--text-muted`, `--chart-grid`, `--font-family`), so a fragment's charts read on the dark
  background, and `Chart.defaults.locale` is the PATTY language (`PATTY.locale`), so numeric axes and tooltips
  format their numbers the way the rest of the page does. A chart sits in a `.chart-box` with
  `maintainAspectRatio: false`.

## Sandboxed dashboards (ADR-041, Feature Design 029)

An `inline` (agent-saved) dashboard never runs in the shell: `loadDashboard` mounts it with `PattyBridge.mountFrame`
(`ui/bridge.js`) in `<iframe sandbox="allow-scripts">`, without `allow-same-origin`, so the frame has an opaque origin
and no cookie, storage or `/api` of its own. A `file` dashboard is unchanged.

- **The shell** sends `Cross-Origin-Opener-Policy: same-origin`, so a page that opened it keeps no handle a dashboard
  could post what it reads to (browsers honour it only on https or a loopback address such as `127.0.0.1`; elsewhere the
  shell sets `window.opener = null`, so a dashboard finds no opener, but the page that opened it keeps its own handle). It also sends `frame-ancestors 'self'; frame-src 'self'`: another site
  cannot embed it, navigate the frame inside it before PATTY's script runs and offer its own port, and the frame can
  navigate only to PATTY itself.
- **The frame page** `GET /ui/frame/:name` (`routes/ui-frame.ts`, `frame-page.ts`): session required (a plain 401, not
  the login redirect), main port only, inline dashboards only (a `file` one is 404). It is PATTY's fixed head (vendor
  tags, `app.css`, `money.js`, `patty-core.js`, a `patty-init` JSON block of settings only — locale, base currency,
  currency codes, symbols and decimals, never a record — then `patty.js`) plus the fragment as saved. Its CSP is
  `sandbox allow-scripts` with `connect-src 'none'`, `form-action 'none'`, scripts, styles and fonts from
  `/ui/assets/` only (under the request's own origin, and `PUBLIC_URL` when it is set), images `data:`/`blob:`, and `frame-ancestors 'self'`; `no-store`, `nosniff` and
  `no-referrer` too. The shell's query string is passed through to the frame URL.
- **The handshake.** The frame's `patty.js` makes a `MessageChannel` and posts `ready` to its parent with one end of
  it; the shell accepts it only from the iframe it created (`event.source`), with origin `'null'`, carrying exactly one
  port, and once. It posts nothing to the iframe's window, so the channel dies with the document that made it, and a
  page the frame navigated to never holds it. Everything goes over that port, with request ids, and each message is
  checked against a table in `ui/patty-core.js` (the shell JS cannot import zod; `models/dashboard-bridge.ts` pins the
  protocol version). The bridge answers `get` and `storage.*` only after the iframe's first `load`: a request that
  lands earlier waits. A second `load` means the frame navigated away: the shell closes the host, removes the
  frame and the banner says so. The shell's `frame-src 'self'` lets no navigation reach an outside address: before the
  first `load` the browser's error page is left in the frame with no banner, and after it that error page is the second
  `load`. No HTTP request leaves either way. No CSP directive covers
  WebRTC or `<link rel="preconnect">`, so the frame page also sends `Connection-Allowlist: (response-origin)`. Chromium
  152 and later then block both; in Safari, Firefox and older versions a dashboard script can still send data out
  through either, through a blocked navigation's host name or through a `<link rel="prerender">`. `confirm`, `toast`, `navigate` and `setQuery` move no data and are not held.
- **The client API** (`ui/patty.js`, `window.PATTY` in the frame): `get(path, query)` resolves `{ ok, status, body }`;
  `storage.get/set/remove`, `confirm` (the shell's dialog: its text starts with a fixed shell line, "A dashboard asks:" in the shell's
  language, then the dashboard's text capped at 300 characters, and only one is open at a time: a request while
  one is open answers `false`, which `patty.js` enforces because the dialog blocks the shell (a script that goes around `patty.js` can still queue
  questions that open one after another); the browser's `confirm()`
  is blocked in the sandbox),
  `onChange`, `navigate`, `setQuery`, `toast`, plus the formatters, `i18n`, `refusal` and `escapeHtml` that fragments
  already use. A dashboard reads only: there is no send. A `get`, `storage` or `confirm` request the shell could not read (a key
  over 200 characters, say) is rejected in the frame with `invalid_request`, and a `navigate`, `setQuery` or `toast`
  one is dropped; unset query values are left out, and `confirm` and `toast` text is cut to 1000 characters.
- **The read allowlist** is `READ_ALLOWLIST` in `models/dashboard-bridge.ts` (GET routes in OpenAPI `{param}` form),
  rendered as `bridge-allowlist.json`, which also carries the sandbox tokens (`FRAME_SANDBOX_TOKENS`) the shell sets on
  the iframe. `test/integration/http/bridge-allowlist.test.ts` classifies every GET route of
  the OpenAPI document as allowed or excluded by name, so a new read route fails until someone decides. The shell
  checks a path is canonical, then matches it; anything else is answered `not_allowed`.
- **Storage** lives in the shell's `sessionStorage` under `patty.<encoded name>:<key>`, at most 64 KB per dashboard
  (`quota_exceeded` beyond it), and the sign-out wipe of every `patty.` key clears it
  (the shell closes the frame first, so it cannot save again while the sign-out is on its way).
- **The banner.** Above the frame, a "needs updating" banner (shell i18n, en/pt/es) lists a blocked API a script seems
  to use (`FRAME_API_RULES`, the same rules `save_dashboard` refuses; a hint, the sandbox is the guard), a CSP violation
  the frame reports, or that the frame left its page.
- **`test/fixtures/sandbox-canary-dashboard.html`** is a dashboard that attempts the escapes a page can observe; its header comment
  holds the live check. `test/unit/ui/dashboard-guide-reads.test.ts` holds the guide's `PATTY.get` examples to the
  allowlist and to the route schemas.

## Routes

- **`GET /ui` and `GET /ui/:name`** (`registerUiRoutes`, `diplomat/http/routes/ui.ts`) both serve the **same
  shell file**, always `200`, `cache-control: no-cache`. There is **no server-side existence check** on
  `:name` — the shell resolves it client-side and shows a not-found state inside `#content` if the fragment
  fetch 404s; `overview` is the default for bare `/ui`.
- **`GET /ui/assets/dashboards/<name>.js`** — a bundled page's script, only for the `.js` files listed in
  `ui/dashboards/` at startup (the request is matched against that list, never joined into a path); anything else is
  `404`. Headers and caching as `app.js`. It needs a session and answers a `401` with the Bearer challenge without one
  (never a redirect to the sign-in page); the sandboxed frame never loads it, and the proxy listener does not serve it.
  The shell keeps a page's script for the life of the tab (see "A tab left open during an update").
- **`GET /ui/assets/app.css` / `app.js` / `money.js` / `patty-core.js` / `patty.js` / `bridge.js` / `setup.js`** —
  fixed routes reading fixed files (not a general static server), also `no-cache`; `bridge-allowlist.json` is the
  read allowlist and settings the shell fetches (`diplomat/http/bridge-config.ts`).
- **`GET /ui/assets/favicon.ico` / `patty-icon-180.png`** — the PATTY icons, copies in `ui/icons/` of the originals in
  `docs/assets/brand/`, public and `no-cache`. Every full page under `ui/` names both in its `<head>`
  (`rel="icon"`, `rel="apple-touch-icon"`), a test holds a new page to it; the sidebar mark is the 180 px one.
  Dashboard fragments and the sandboxed frame name neither.
- **`GET /ui/assets/vendor/…`** — the vendored packages at fixed paths (`diplomat/http/vendor-assets.ts`): `chart.js/`,
  `flatpickr/` (with `themes/dark.css` and `l10n/{pt,es}.js`), `fontawesome/css/all.min.css` plus `webfonts/:file`,
  `plus-jakarta-sans/{300,400,500,600,700}.css` plus `files/:file`. Served from `node_modules` with the right content
  type, `no-cache` and `access-control-allow-origin: *`.
- **`GET /ui/frame/:name`** — the page of an inline dashboard (next section).
- **`GET /ui/events`** — the SSE live-update stream (see below).
- **Sessions (auth `required` only).** Every `/ui*` route except the sign-in pages needs a session cookie; without
  one a browser is redirected to `/ui/setup` (owner unclaimed) or `/ui/login?next=…`, except the frame page and a
  bundled page's script, which answer `401` instead. Only the sign-in pages
  (`GET`/`POST /ui/login` and `/ui/setup`), `/ui/assets/app.css`, `setup.js`, the two icons and the files a dashboard
  frame loads (`money.js`, `patty-core.js`, `patty.js`, `/ui/assets/vendor/…`) are public — a sandboxed frame sends no
  cookie; `POST /ui/logout` is an authenticated route like the rest. Login and logout live in `diplomat/http/routes/auth.ts`, setup in `routes/setup.ts`;
  the pages render the standalone templates `ui/login.html` / `ui/setup.html` (with `setup-connect.html` and
  `setup-done.html`; shell palette via `app.css`, no third-party loads, `Content-Security-Policy` locked down). Only the
  setup page runs a script, `setup.js` (`script-src 'self'`): it moves the codes from the URL fragment into the form and
  clears them. The setup page takes its language from `Accept-Language` (`setup-text.ts`), not `window.PATTY`, and so
  does `ui/sign-out-failed.html` (`sign-out-page.ts`, no script), which a sign-out that fails answers: still signed in,
  with a retry. `ui/shell.html` reserves `<!--patty:auth-controls-->`: `registerUiRoutes`
  replaces it with the access-tokens link and the logout form (bottom of the sidebar) when auth is `required` and with nothing otherwise — the
  shell is the same bytes either way except for that one marker. An open `/ui/events` stream re-checks its session
  every 30 s and closes when the session is gone (logout, expiry, disabled user). **`/ui/access/tokens`** (auth `required` only; `routes/tokens.ts`, templates `ui/tokens.html` / `ui/token-created.html`) lists, creates and revokes personal access tokens — session-only, a bearer token is never accepted on any `/ui` path; the plaintext of a new token appears once, on the response to the create `POST`. See `docs/auth.md`. **`/ui/access/history`** (auth `required` only, session-only; `routes/history-clearing.ts`, template `ui/history.html`) clears the change history after the password is given again; its words are `history-text.ts`'s table, in the signed-in person's language. The Activity page links to it, only when the shell shows its session controls.
- These are browser-facing routes, **not** `RouteDefinition`s, so `/ui*` is deliberately excluded from the
  `/api` OpenAPI document (that document exists to give agents the request and response shapes of the JSON API, which a
  dashboard reads with `PATTY.get`). Dashboard
  *management* (list/get/save/delete/rename) has full REST parity under `/api/dashboards*` and is documented
  there like every other route.

`GET /api/dashboards/:name` returns a dashboard as JSON (`{ name, html, updatedAt, source }`) with
`cache-control: no-cache` (file-backed content can change on disk); absent name → `unknown_dashboard` (404).

## Bootstrap reconciliation

`seedDashboards` (`diplomat/db/bootstrap.ts`) **reconciles rows to the files present** under `ui/dashboards/`
on every boot (`listDefaultDashboardFiles`): every `*.html` there becomes a `source: 'file'` row named after
its filename (`overview.html` → `overview`), via `onConflictDoNothing` on the `name` UNIQUE constraint —
**dropping a new default file in that folder needs no code change**. A `save_dashboard` override (which detaches
the name to `inline`) survives future restarts, because bootstrap never re-seeds over a name that already
exists; the file's own name re-seeds only if it becomes free again (e.g. after `delete_dashboard`).

## Management flows (`controllers/dashboards.ts`, all FC/IS)

- **`save_dashboard` / `POST /api/dashboards`** — an upsert by name. Before persisting, `saveDashboard` runs
  `findHtmlValidationIssues` (`logic/dashboard.ts`, pure) and rejects with `validation` (422) on: empty
  content; a full `<!doctype>`/`<html>` document root (the shell owns that now — inverted from the pre-ADR-027
  check); an external `<script src>` reference (fragments carry zero external references); a start tag carrying
  `data-patty-page`, in any case and with any quoting (a bundled page saved without its script; the words in a text, a
  comment, another attribute's value or an element the browser reads as text, such as a script or a `noscript`, are not
  the attribute; this is a scan for tags, not an HTML parser, and a copy downloaded while
  the attribute was still `data-page` is accepted); a script that visibly uses a name the sandbox
  blocks (`fetch`, `XMLHttpRequest`, `EventSource`, `WebSocket`, `sessionStorage`, `localStorage`, `document.cookie`,
  `window.parent`, `window.top`; `FRAME_API_RULES`): the issue names the call and the hint names the `PATTY` call that
  replaces it, and the refusal is a hint, since the sandbox is the guard; or an inline `<script>` that fails to
  *compile* (via Node's `vm.Script` — checked, never executed). This is a narrow render-ability check, **not**
  sanitization (full sanitization stays out of scope for this local single-user app, ADR-013). Always builds
  `source: 'inline'`, `path: null`.
- **`delete_dashboard` / `DELETE /api/dashboards/:name`** — idempotent (mirrors `delete_tag`): absent →
  `{ deleted: false }`, no write and no preview; present → without a confirmation the preview (REST `428`), with its
  confirmation a version-guarded `remove`, `{ deleted: true }`. A refused confirmation is one of the
  [delete errors](mcp-tools.md#deletes-preview-then-confirm).
- **`rename_dashboard` / `POST /api/dashboards/:name/rename`** — the capability the surrogate `id` unlocks
  (Feature Design 013 Phase 3): guards `newName` is free (`dashboardErrors.duplicateName` if taken), then emits
  a version-guarded `update` carrying the same `id`/`html` and the entity's `source`/`path` **unchanged** — so
  a renamed default stays file-backed under its new name.

## The eleven default dashboards

All eleven ship as `ui/dashboards/*.html` (ADR-027 Phase 2 completed the original nine — `overview` first, the
remaining eight joined in a follow-up conversion, all file-backed the same way; `budget` joined later, same
mechanism), and `activity` last: `overview`, `accounts`, `activity`, `budget`, `cards`, `categories`, `comparative`, `dashboards` (a management UI
for dashboards themselves), `pending`, `projections`, `tags`. Each is registered as a `source: 'file'` row by
bootstrap's directory scan, so `GET /api/dashboards/<name>` resolves and `GET /ui`/`GET /ui/<name>` render on a
fresh install before the agent generates anything. `overview` (income/expenses/balance, spending-by-category,
accounts & balances, upcoming bills, recent transactions) is the default for bare `/ui`; the rest cover one
functional area each, reachable from the shell's nav menu.

Every default's script fetches its data same-origin from `/api/...` (accounts, categories, credit cards, bills,
transactions, tags, budgets, dashboards themselves, …) and renders whatever returns with the localized labels
the API already provides (`typeLabel`, `categoryName`, `periodLabel`, …); date inputs call the shell-provided
`flatpickr(...)` global rather than loading their own picker. Every section has its own loading/empty/error
state, so a slow or failing endpoint degrades one card, not the page.

**Every fragment embeds zero financial data or secrets** — the ADR-013 non-negotiable, held equally across all
eleven. These guards cover the bundled `file` dashboards, which run in the shell: an `inline` dashboard is held by its
frame, the read allowlist and `test/unit/ui/dashboard-guide-reads.test.ts` instead.
`test/integration/http/dashboard-template.test.ts` is the regression guard, parameterized over all eleven
names: each page (the fragment and, where it has one, its script file) must contain a `fetch()` call, match no
inline-data-blob pattern, carry no full document
root, reference no external host, fetch only `/api` paths that exist in the
live OpenAPI document, and — checked independently of that OpenAPI-membership check, so a fetch target that
isn't a documented `/api` path fails loudly instead of silently passing through unchecked — target only a
same-origin `/api/*` path when expressed as a literal or template literal (no `/mcp`, no other origin; a
`fetch(someVariable)` call is opaque to this static check either way and stays uncovered); a companion test
asserts `GET /ui` (the shell itself) references no external host and loads exactly the served vendor files.

`ui/guides/dashboard-building.md` is the guardrail checklist an MCP client follows to build or adapt a
dashboard, from any client: `get_dashboard_guide` returns it and `get_api_contract` the routes (the index, then each
route used), so a session that receives tools only can build one too; `skills/dashboard-building/SKILL.md` is a pointer
to that tool (plus the one shared section for a server that did not start, design 026). The guide: read the contract first, map each section to a real endpoint, start from the
baseline fragment, and self-check (fragment not full page; no embedded data; same-origin `/api` only; no own
`<script src>`; per-currency grouping; localized labels; loading/empty/error states) before calling
`save_dashboard`. Read from the installed package (never rewritten), shipped in the npm package and the image.

## The Activity page (Feature Design 031)

`activity` shows the change history from `GET /api/changes`, newest first; it writes nothing.

- **A line** has the time (today, yesterday or the date), who (the caller's name, "on this computer" for the owner) and
  what. A single change is a sentence with its old and new values (a new or deleted record: its main values); several
  are counts by type. Changes made on the way (a bill, a learned merchant) are marked, and do not lead the line.
- **Opening a line** reads the action (`action=`) and shows every change and field, a page at a time. Under a type or a
  record filter it asks for the action with that filter, so it shows the changes the line counted. An action cleared in
  the meantime says that it is no longer in the history.
- **Filters**: who (from the answer's `callers`), from and to days, record type. Choosing a record's name shows that
  record's history, with a way back to the filters it left. The filters are kept in the page's address; a caller named
  there and not in `callers` stays chosen. Each day can be cleared alone.
- **Live update**: any write is activity, so it has no tag list. Events in a row are one read of the first page, made
  once they pause (at the latest 2 seconds after the first), never two at once. Every read of the page is given up when
  not answered in 15 seconds. If that page differs from what is on screen (an action is new, has grown or is gone), it
  replaces the list while no line is open and no older page was loaded or is being read, and otherwise offers it with a
  button, so nothing the person opened is lost.
- **Months**: a budget's start and end months are written as the month's name and the year in the person's language.
- **Numbers**: a unit price and a unit cost keep up to 8 digits after the point, other amounts their currency's own.
- It says that history starts on the day PATTY was updated to a version that records it, and links to
  `/ui/access/history` to clear it (not with sign-in off, where that page does not exist).
- Every record type, change kind, field, way in and stored enum value has a text in en, pt and es
  (`test/unit/ui/activity-page.test.ts` checks the tables against the models and the schema's enum columns). Currency
  codes, names, notes, merchants and a price's source are shown as stored, escaped.

## Live update — SSE, entity-tagged (ADR-027 Phase 3)

**The change bus** is a `ChangeBus<ChangeEvent>` (ADR-033 §5, ADR-036), `ChangeEvent` = `{ userId,
entities }`: `publish(event)` after a commit, `subscribe(listener)`; publish-failure isolation is `@rfc0/effect-runner`'s
`createChangeBus`, which `createRelayedChangeBus` wraps for local delivery (§ Across processes below). The
composition root (`runtime.ts`) builds it once and hands `subscribe` down as a parameter — the same crossing pattern as
`RunEffects`. `GET /ui/events` is the session user's stream: it forwards only the events whose `userId` is that user's
(instance bookkeeping carries `null` and reaches no one), and refuses to open at all without a principal. A subscriber
that throws is isolated by the bus and reported to its `onError` (a shared stderr reporter — never stdout, which carries
the stdio MCP protocol, ADR-007); it can't fail the write that triggered it. No external broker: within a process the bus is
in-memory; between processes the database is the transport (§ Across processes).

**The post-commit publish** is the package's (`runEffects`/`runEffectsSequence` publish the entity tags of a committed
batch that wrote; see its [change-notification
section](https://github.com/RafaelFCarneiro/effect-runner/blob/v0.4.0/docs/architecture.md#change-notification)). PATTY
only subscribes: the tags in each SSE message are those the engine published.

**`GET /ui/events`** (`registerUiEventsRoute`) is the shell's `EventSource` target. The handler calls `reply.hijack()`
(an SSE stream never ends like a normal response), `reply.raw.writeHead()` + `reply.raw.flushHeaders()` (Node doesn't
put headers on the wire until the first write, so without the flush a client with nothing yet to publish would hang),
and writes `data: {"entities":[...]}\n\n` on every publish for as long as the client stays connected.
`reply.raw.on('close', unsubscribe)` cleans up per connection; the publish callback checks `reply.raw.destroyed` before
writing (a publish can race a disconnect not yet seen by the close handler). `buildHttpApp`'s Fastify instance sets
`forceCloseConnections: true` so `app.close()` doesn't hang forever on a long-lived SSE stream at shutdown.

**The shell forwards, the fragment decides.** `ui/app.js` opens exactly one `EventSource('/ui/events')` for the page's
whole lifetime (fragment swaps never reopen it) and, on each message, calls `window.onAppDataChanged(entities)` if the
loaded fragment defined it — the shell knows nothing of a fragment's internal sections, only this one well-known global
slot. The slot is cleared when a dashboard load starts, so the outgoing fragment hears nothing while the next one is
fetched, and again before the new fragment's script runs (`renderFragment`), so a stale closure can't fire. The two globals a dashboard may touch, `window.onAppDataChanged` and
`window.__appCurrencies`, are deliberately brand-neutral: dashboards are stored in the database and call them, so a
future rename of the product can never break a saved dashboard. A dashboard saved before the rename (ADR-035) used
differently named globals and is re-saved once. The baseline `overview.html` implements the contract: it installs
`window.onAppDataChanged` as soon as its script runs (the shell opens its stream right after) and refetches the whole
dashboard when a published entity is one its `/api` calls read, `currency_rate` and `userSettings` included, so the
net-worth badge follows a rate or a base-currency change. A fragment that never sets the hook simply has no live
update, same as before this phase.

**The tag lists are tested; the stream recovers and resyncs (ADR-036 §4).** Each bundled dashboard's tag list names
every entity its `/api` calls read (`test/unit/ui/dashboard-entity-tags.test.ts` parses each list, a page's
`const ENTITY_TAGS` or the inline array of the older fragments, and checks it against the `*_ENTITY_TAG` constants, so
a renamed or missing tag fails the test). `activity` is the exception: it has no list and reads again on every event.

| Dashboard | Entity tags |
| --- | --- |
| `accounts` | `account`, `transaction`, `category`, `tag`, `currency_rate`, `userSettings`, `asset_price`, `investment_event` |
| `categories` | `category` |
| `overview` | `transaction`, `account`, `category`, `recurring`, `currency_rate`, `userSettings`, `creditCard`, `bill`, `asset_price`, `investment_event` |

`asset_price` and `investment_event` are only on `accounts` and `overview`: they read `/api/accounts/balances`, where
holdings are valued; no other bundled dashboard reads balances. The other dashboards' lists are in the test. The shell recovers its own stream: when
`EventSource` gives up (`readyState` CLOSED, e.g. a 401 after the session lapsed) `onerror` makes one request to
`/api/status` — a 401 goes to `/ui/login?next=<current path>`; anything else reopens the stream after
`RECONNECT_DELAY_MS`, never more than one reconnect pending. After any reopen following an error (the shell's own or the
browser's retry) the shell calls the current `window.onAppDataChanged` once with `ALL_ENTITY_TAGS` (`ui/app.js`, a list
the test keeps a superset of every dashboard's), so a gap in events costs one refetch.

**Across processes (ADR-036).** Every MCP client starts its own PATTY process on the same database, and only the first
binds the dashboard port, so a write made through another process must still reach the dashboard. The processes share
one thing, the database file, and a small infrastructure table carries the news: `change_events` (`id`, `user_id`,
`entities` — a JSON array of entity tags, never data —, `origin` — the writing process's id —, `created_at`). Every
process's bus is `@rfc0/effect-runner`'s relayed bus: it delivers locally first (a browser on the writing process
updates at once, as before) and then appends a row, through PATTY's SQLite store and the write runner: queued behind
this process's writes, never waiting inside SQLite for a lock, a busy append retried after
`CHANGE_EVENT_APPEND_BACKOFF_MS` ([ADR-036 §2](adr/036-cross-process-live-update.md)). A database still busy after
that, or closed, costs one missed refresh and never fails or delays the write. A process that serves a dashboard (stdio
with the sidecar bound, or the HTTP transport)
runs the package's relay: it starts at the newest row (no replay) and every `CHANGE_RELAY_POLL_MS` (about a second)
reads SQLite's `PRAGMA data_version` — which moves only when another connection committed — and, only then, reads the
rows from other origins past its cursor, in id order, and publishes them on its local bus alone (never appended again,
so rows do not echo). `/ui/events` is unchanged: it already forwards only the stream's own user's events and the shared
tags. So a cross-process change reaches the dashboard within about one poll interval; same-process changes stay
immediate (a process's own writes also move its relay's `data_version`, costing one read that finds only its own,
excluded, rows). A row that does not decode is skipped and reported on stderr; rows older than
`CHANGE_EVENT_RETENTION_MS` (ten minutes) are deleted by the relay, so the table stays a few rows long. A process
without a sidecar (`PATTY_HTTP=false`, or the port is still taken) runs no relay but still appends; a sidecar
that opens late starts its relay then (in HTTP mode the relay runs from boot, even while the main port is still
taken); every process prunes
expired rows once at startup, so the log does not grow across sessions. Any gap — a lost append, a relay that started
after a write, a stream that dropped — is covered by the resync above: the shell refetches everything it shows after a
reconnect.

## Currency in `pending.html` and `cards.html`

No dashboard names a currency. `pending.html` takes its primary currency from `primaryCurrencyOf` over its own
period's data: the KPI cards show it first and every other currency as a secondary line, and the category and
top-5 charts show one currency at a time — the primary by default, with a currency selector (hidden when the
period has expenses in a single currency) to switch; the chart titles interpolate the selected code
(`{currency}` in the `chart_by_category` and `chart_top_expenses` translations). `cards.html` builds its add/edit
currency `<select>`s from `window.__appCurrencies` (sorted, code plus symbol): the add form preselects
`DEFAULT_CURRENCY`, the edit form (read-only) shows the card's own currency, and every fallback is
`DEFAULT_CURRENCY`.

## Write attempts in `cards.html`

A write whose outcome can be unknown carries a token (`discriminator`) so a resend is the same write. An unfinished
bill payment is kept per bill (`window.pattyCardsPay`, `sessionStorage` key `patty.cards.payAttempts`). An added
purchase is kept per card in its own namespace (`window.pattyCardsPurchase`, key `patty.cards.purchaseAttempts`): the
attempt is the token plus the submitted values, saved before the request is sent. Only a reply that says what happened settles it: a 2xx, or a 4xx refusal other than 409 and 429 (the status decides
first, whatever the body says) whose error is deterministic (`validation` without a remedy hint, `duplicate_name`, `category_kind_mismatch`, any `unknown_*`
or `ambiguous_*`); the next opening of the form then mints a new token. Everything else keeps it: no reply, a 5xx, a 409
(`conflict` or any other code), a 429 and a `validation` that carries a hint (another operation fixes it, e.g. a paid
bill, so it depends on state). The next opening of the form for that card restores the values, reuses the
token and notes that the last attempt may already be recorded and sending it again will not duplicate it, naming the
bill it stays on (for example "August 2026"). A kept purchase is read-only until "New purchase". An automatic bill cycle is resolved on the client, with the server's rule and the card's closing day as loaded at the
first send, and pinned at the first send, so a changed closing day cannot move a resend to another bill. The form for another card, or the "New purchase" button of a restored form, starts empty with a new token.
A kept purchase names its card by the name the card has at the resend, since the server keys it by card id. Kept attempts hold what was typed, so the shell's logout form clears every `patty.` key of `sessionStorage` when it is submitted; a tab that leaves without signing out (an expired session) keeps them until the tab closes. Storage that is unavailable falls back to memory, which survives the page being navigated away from and back.

## Dashboard text and the PATTY language

Every visible string of a bundled dashboard comes from its i18n table (`data-i18n`, `data-i18n-placeholder`, or
`text.t(...)`/`text.fill(...)` in script, with `{placeholders}` filled by `text.fill`), where
`const text = window.PATTY.i18n(TRANSLATIONS)` binds the table to the shell language once, when the page renders; a
language change reloads the dashboard, so there is no in-place refresh and no locale fetch of its own. A message goes
through `window.PATTY.toast`, so a write that completes after the person moved to another dashboard still reports in
its own page's words.
`test/unit/ui/dashboard-i18n.test.ts` fails on hard-coded element text, labels, option text, placeholders and
titles, on literals passed to `toast`/`confirm`/`alert` or assigned to `textContent`/`innerHTML`, and on
Portuguese-only words or accents outside the table. Every bundled dashboard passes it.

A page words a refusal of its own writes through `window.PATTY.refusal` (the `window.PATTY.refusal` bullet of the shell section).

### The API-contract guard

`test/unit/ui/api-contract.ts` runs each bundled dashboard against the route definitions the server mounts. Every
request a page sends is checked against its route's input schema (body with no extra field and no missing required
one, query, path parameters), every field a page reads from an answer against the route's output schema, and every
refusal is built from the real error schemas, so a test never restates the API. A read of an error body is held to the
shapes that parse that very body (`error.query` on a `conflict` is a violation). Each page's test asserts
`violations()` is empty after the actions it drives; fixtures are parsed from the output schemas
(`test/unit/ui/api-examples.ts`).
