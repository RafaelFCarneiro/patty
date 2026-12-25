# Building a PATTY dashboard

PATTY dashboards are data-less content **fragments** stored server-side and rendered live at `GET /ui/:name`. A fragment
is `<section>`s + one inline `<script>` — no `<!doctype>`, `<html>`, `<head>` root (a short `<style>` block for layout
specific to the dashboard is allowed, rule 10).

A dashboard you save runs in a **sandboxed frame**. PATTY builds the page around your fragment: the
document, `ui/app.css`, Chart.js, Flatpickr, Font Awesome, Plus Jakarta Sans and `window.PATTY`. But the frame has
**no network, no cookie, no storage of its own and no access to the app shell**: it reads PATTY's data only through
`PATTY.get`, which the shell answers for a fixed list of read routes, and it **writes nothing**. The non-negotiable
rule behind everything below: **a dashboard never contains data — it reads it.** The fragment you write is layout,
styling and `PATTY.get(...)` calls; every number, name, or row the user sees comes from a `PATTY.get` answer read
after the fragment loads, every time it loads.

`save_dashboard` rejects content that can't render as a fragment at all (empty content, a full `<!doctype>`/`<html>`
document root still present, an external `<script src>` reference, or a `<script>` syntax error) and a script that
visibly uses a name the frame blocks (`fetch`, `XMLHttpRequest`, `EventSource`, `WebSocket`, `sessionStorage`,
`localStorage`, `document.cookie`, `parent`, `top`): the message names the `PATTY` call that replaces it. That check is
a hint, not the guard — the sandbox and the frame's content security policy stop those calls whatever the code hides
them behind, and a saved dashboard that tries shows a "needs updating" banner in the app. It does **not** check for
embedded data. Following this checklist is what keeps the dashboard data-less; the save endpoint won't catch a
violation for you.

## The client: `PATTY` in the frame

`window.PATTY` is ready before your script's first line. Reads go through the shell, which answers only the
`GET /api/...` routes a dashboard may read (the data routes of `get_api_contract`; never auth, users, tokens, sessions
or another dashboard's content):

```js
const res = await PATTY.get('/api/transactions', { month: 3, year: 2026 });
if (!res.ok) throw new Error(await PATTY.refusal(res, { fallback: text.t('load_failed') }));
const rows = res.body.items;
```

- `PATTY.get(path, query)` → `Promise<{ ok, status, body }>`. `path` is a relative `/api/...` path (no query string in
  it); `query` is an object of strings, numbers and booleans (an array repeats its key). A path off the list rejects.
  A refused read is `ok: false` with the API's error body, not a rejection.
- `PATTY.onChange(fn)` calls `fn(entities)` when PATTY's data changed (the entity tags the live-update stream carries,
  e.g. `"transaction"`, `"account"`). It returns a function that removes the handler. Refetch what `entities` feeds.
- `PATTY.storage.get(key)`, `.set(key, value)`, `.remove(key)` keep strings for this dashboard in the session
  (64 KB in all, gone when the person signs out); each returns a promise. `localStorage`, `sessionStorage` and cookies
  do not exist in the frame.
- `PATTY.confirm(text)` → `Promise<boolean>`, from the shell's confirm dialog (the browser's; `confirm`, `alert` and
  `prompt` are blocked in the frame). The dialog first says, in the person's language, "A dashboard asks:", and
  shows at most 300 characters of your text. A second `confirm` answers `false` while one is open, so wait for the answer before you ask again.
- A `get`, `storage` or `confirm` call the shell cannot read (a path or storage key over 200 characters, more than 50
  query keys, a query that is not a plain object of text, finite numbers, booleans or arrays of them) rejects with
  `invalid_request`; an unset query value is left out. `navigate`, `setQuery` and `toast` calls it cannot read are
  dropped, and a `toast` is cut to 1000 characters.
- Other rejections: `not_allowed` (a path off the read list), `quota_exceeded` (over 64 KB of storage) and
  `unavailable` (the browser blocks session storage). A `get` answered by something that is not JSON has `body: null`.
- The frame cannot submit forms (use `<button type="button" onclick>`, and `onkeydown` for Enter), open windows,
  download files or run `eval`. Never navigate it (no link to another page, no assigning or reloading `location`): use
  `PATTY.navigate` or `PATTY.setQuery`.
- `PATTY.navigate(dashboard, query)` opens another dashboard; `PATTY.setQuery(query)` updates the address of this one.
  `location.search` still reads the query the page was opened with.
- `PATTY.toast`, `PATTY.current`, `PATTY.escapeHtml`, `PATTY.formatMoney`, `PATTY.formatNumber`, `PATTY.formatDate`,
  `PATTY.formatDateTime`, `PATTY.baseCurrency`, `PATTY.locale`, `PATTY.i18n`, `PATTY.refusal` and `PATTY.errorCode`
  are as in rule 11.

## Process

1. **Read the API contract first — never guess a path or field name.**
   - Tools: call `get_api_contract` with no input for the index of every `/api` route (method, path, summary,
     query and body parameter names, response type), then call it again with `path` (and `method`) for each route
     you will use, to get its full request and response schema.
   - Alternatives: the `patty://openapi` resource (MCP) or `GET /api/openapi.json` (REST) return the whole document.
   A dashboard reads with `GET` only, so the routes that matter are the ones whose method is `GET`; a write route of the
   contract is not reachable from a dashboard.
   The contract is the source of truth for available routes, query params, and response shapes, including the
   localized labels (`typeLabel`, `categoryName`, `periodLabel`, `accountName`, …) the API already resolves
   for the user's locale.
   - **`search_transactions` / `GET /api/transactions` is paginated**: it returns a page
     `{ items, nextCursor?, total? }`, not a bare array. Read `items` for the rows; if you need every
     matching transaction (not just a preview slice), loop: pass the previous response's `nextCursor` back
     as the next request's `cursor` and stop when `nextCursor` is absent. `sort`/`dir` must stay the same
     across that loop — they're bound to the cursor, and changing them mid-walk is rejected. Only ask for
     `includeTotal: true` on the first call if you need the total count (e.g. for a "N transactions" label);
     it costs an extra query and every other page already omits it. Other list endpoints (`list_accounts`,
     `list_categories`, `list_tags`, `list_credit_cards`, `list_recurring`, a bill's `transactions`) are plain
     arrays — the envelope is specifically the signal that a collection can page.
   - **Month views: pass `month` + `year`, never compute the month's boundaries yourself.** `/api/transactions`
     and `/api/aggregate` take `month`+`year` **or** `from`/`to` — send one or the other (`/api/transactions`
     rejects both, and both routes reject a `month` without its `year` or the reverse). `to` is **exclusive**
     (`date >= from AND date < to`), so a hand-built `to` set to the
     month's last day silently drops every transaction dated on it. If you genuinely need an arbitrary range, `to` is the day *after* the last day
     you want included (a month is `[YYYY-MM-01, first-of-next-month)`, December → next year's `-01-01`).
2. **Discover the user's perspective — ask in personal-finance terms, not layout terms.** Different users
   (and the same user in a different financial moment) care about different views. If it isn't already clear,
   offer the common perspectives below (2–4 targeted questions max, with your recommendation) instead of a
   vague "which sections do you want?":
   - **Expense × income by month** [`expense-income-by-month`] (am I earning more than I spend? trend over
     N months) → `aggregate_spending` with `groupBy: month` per type, or per-month `get_spending_summary`.
   - **Where the money goes** [`where-the-money-goes`] (category breakdown, top categories, month over
     month) → `aggregate_spending` with `groupBy: category` (+ `month` for evolution), `get_spending_summary`.
   - **Cash flow / balances now** [`cash-flow`] (what do I have, per account/type) → `get_account_balances`
     (+ `type` filter), accounts list.
   - **Projection** [`projection`] (where will I land at end of month, counting pending/scheduled) →
     `get_account_balances` with `projectedAsOf`, pending transactions via `search_transactions`
     (`status: "pending"`).
   - **Committed / recurring obligations** [`recurring-obligations`] (subscriptions, fixed bills, what's due
     next) → recurring list; card bills via the bills endpoints (status, due dates).
   - **Credit card view** [`credit-card-view`] (current fatura, per-card spend) → the bills endpoint for
     status/dates/total; for the category breakdown, use the bill's own transaction list, not
     `aggregate_spending` — see the note below.

   **Why not `aggregate_spending` for a card's category breakdown**: it only counts `effective` transactions
   (never `pending`), so on a still-open cycle with pending installment legs the category total will be
   *lower* than the bill's own total shown right above it on the same page — a visible, confusing
   inconsistency, not just an edge case. The bill's transaction list already reflects everything counted
   toward that bill regardless of status, so group those rows by category client-side instead; the two
   figures then always reconcile.

   Also ask, when relevant: time range (current month vs last N months), which accounts/cards matter, and
   whether they think per-currency (BRL/USD) or mostly one.
   Map each chosen perspective to one real endpoint from the contract you just read. If nothing in the
   contract covers a perspective, say so — either drop it or add a clearly labeled "coming soon" placeholder
   (see the baseline template's Installment projections section). Never invent an endpoint or fabricate a
   number to fill a gap.
3. **Decide the save target.** `save_dashboard(name, html)` is an upsert — reusing an existing name replaces
   it immediately, with no version history to recover the previous content. Ask before overwriting a
   dashboard the user may still want, or default to a new name.
4. **Start from the baseline fragment as the structural pattern**, not necessarily its content: the seeded
   `overview` dashboard, viewable at `GET /ui/overview` when the HTTP sidecar is running, is `<section>`s +
   one inline `<script>` (no page chrome of its own), with one `Api` object mapping section → endpoint, a
   per-section loading/empty/error state machine, and per-currency grouping. Reuse that shape; change the
   sections/layout/endpoints to match what the user actually asked for. **One difference:** the bundled
   dashboards run in the app shell and call `/api` directly; yours runs in the frame, so every `fetch('/api/…')` of
   the pattern becomes `PATTY.get('/api/…', query)`, whose answer is `{ ok, status, body }` instead of a `Response`,
   and it has no write calls. The fragment's script runs its init immediately at the end of the file (it does **not**
   wait for `DOMContentLoaded`). If you can't view the seeded fragment (sidecar not running, or you're running from
   the published package with no local source to read), that's fine — the hard rules and self-check below fully
   specify a compliant fragment without it.

   **Optional: live update.** Call `PATTY.onChange(entities => …)` once, as the very last line of the script (after the
   initial `loadAll()`/equivalent): it runs on every change the person or their assistant makes, and `entities` is an
   array of changed entity tags (e.g. `"transaction"`, `"account"`, `"category"`, `"recurring"`, `"tag"`, `"budget"`).
   Map each section to the loader it already has and the entity tags that feed it, and refetch only the affected ones.
   This is optional — a dashboard that never registers simply has no live update — but skipping it means the user has to
   manually reload to see a change reflected. (`window.onAppDataChanged = fn`, which dashboards saved before frames set,
   still works.)
5. **Record the user's preferences in the dashboard itself** so the next change doesn't re-interrogate them:
   put a design-manifest comment at the top of the HTML. The manifest is **closed-shape only — no freeform
   text fields**, so it structurally cannot carry financial data:
   `<!-- patty:dashboard-manifest {"perspectives":["expense-income-by-month","cash-flow"],"range":"last-6-months","currencies":["BRL"]} -->`

   For a custom period, `range` takes the object form instead of a token — same key, not an extra one:
   `"range":{"from":"2026-01-01","to":"2026-06-30"}` (`YYYY-MM-DD`, matching PATTY's date convention).

   - `perspectives`: array of tokens from the fixed list in step 2 — `expense-income-by-month`,
     `where-the-money-goes`, `cash-flow`, `projection`, `recurring-obligations`, `credit-card-view`.
   - `range`: either one token — `current-month`, `last-3-months`, `last-6-months`, `last-12-months`,
     `year-to-date` — or the `{"from", "to"}` object above. Never both on the same manifest.
   - `currencies`: ISO codes (`BRL`, `USD`).
   The manifest has exactly these three keys — `perspectives`, `range`, `currencies` — and no others. Ad-hoc
   context ("user tracks X separately") does not go in the manifest — keep it in conversation instead.
   (`get_preferences` returns only `{ locale, localeSource }` today, no dashboard-view state; the manifest
   is where per-dashboard view choices live.)
6. **Save it**: call `save_dashboard(name, html)`. If it's rejected (`validation`, 422), the message names
   the render-ability problem (empty content, a full `<!doctype>`/`<html>` root still present, an external
   `<script src>` reference, or a script syntax error) — fix it and resave; the previously stored dashboard
   is untouched by a rejected save.
7. **Hand back the URL**: `/ui/<name>` on whatever host/port the user's PATTY HTTP sidecar is running on
   (see the "Manual config and HTTP mode" section of the project's `README.md` — shipped with this package
   — if unsure which). Tell them to open it in a browser.

## Hard rules (never violate these)

1. **Data-less.** No amount, name, date, or other fact from PATTY's data appears literally in the
   HTML/JS source. Every such value is read from a `PATTY.get('/api/...')` answer inside a callback, at
   runtime. Config constants (a row limit, a chart color palette, a static section title) are fine; a
   dollar amount, an account name, or a transaction description baked into the source is not.
2. **No secrets or tokens** of any kind in the file.
3. **`PATTY.get` only, for data.** Every read path is relative (`/api/...`) and names a `GET` route of the contract;
   the frame has no `fetch`, `XMLHttpRequest`, `EventSource` or `WebSocket`, and the shell answers only the read
   routes a dashboard may use. A dashboard **writes nothing**: to change data, the person asks their assistant.
4. **No external references of your own at all.** The frame already loads Chart.js, Flatpickr, Font Awesome and
   Plus Jakarta Sans from PATTY — a fragment just uses the global `Chart` it provides; do not add your own
   `<script src="...chart.js...">` or any other external host (fonts, icons, analytics, other CDNs): the frame's
   content security policy blocks them. A fragment's only "outside" references are `PATTY.get` reads.
5. **Never mix currencies in one figure.** Group and render per currency exactly as the `/api`
   summary/aggregate responses already do (a `currencies` array); never sum or display BRL and USD
   together.
6. **Use the localized labels the API returns** (`typeLabel`, `categoryName`, `periodLabel`,
   `accountName`, …) instead of hardcoding English vocabulary or deriving labels from raw enum values.
7. **Every read-driven section has its own loading, empty, and error state.** A slow or failing endpoint
   degrades that one section — it never blanks or crashes the whole page. Use `aria-live` regions for
   dynamic containers and `role="alert"` on error messages, as the baseline fragment does.
   A refused read answers `{ ok: false, status, body: { error: { code, … } } }`: read it with
   `window.PATTY.refusal(res, { words, fallback })`,
   which returns the words your page gives that `error.code` (`words` maps `window.PATTY.errorCode.<name>` to a
   function of the error, built from your own `text.t` / `text.fill`), else the server's `issues` and `hint`, else
   your `fallback`. Never read `error.message` — the API has none — and never send a query parameter the route does
   not take.
8. **Real-time, not cached.** The fragment is re-read (no-store) every time the shell loads it; freshness
   comes from reading on every load. Never inline a "data as of <time>" snapshot as if it were live — the
   only "as of" text allowed is a client-side "last updated" label set from `new Date()` at fetch time.
   To flag an old quote, read the flags the API returns — never compare `asOf` dates yourself, since a fiat rate
   or a market price ages by weekday hours: on a position or a holdings block, `priceStale` means the quote is old
   ("cotação antiga") and `rateStale` that the exchange rate is ("câmbio antigo"); `stale` is either of them.
9. **Accessible and responsive.** Label form controls, use semantic headings/landmarks, and keep the layout
   usable on narrow viewports (the shell classes reflow on their own; a grid of the fragment's own uses
   `repeat(auto-fit, minmax(min(<width>, 100%), 1fr))` or its own `@media`).
10. **A fragment, not a full page.** No `<!doctype>`, `<html>`, `<head>` or `<body>` — just the `<section>`s,
    one inline `<script>` and, only when needed, one short `<style>` block for layout specific to that
    dashboard — the same shape `save_dashboard` stores and the shell injects into `#content`. Shared shapes
    use the shell's classes (`ui/app.css`), never a re-declared copy:
    <!-- shell-classes -->
    `panel` (section box), `cards-grid` + `card` (+ `card-label`, `card-value`), `chart-box`,
    `table-wrap` + `data-table`, `state` + `state-error`, `muted`, `visually-hidden`, and
    `dashboard-header` + `header-actions` (a title row with its actions), `dashboard-container` (the page
    wrapper) and `header-title-area` (the title + subtitle block of the page header), and the header's
    controls: `controls-area` (a labelled group of selectors), `select-custom`, `btn-action-primary` and
    `btn-action-secondary`.
    <!-- /shell-classes -->

    **Page header.** Start every dashboard with the header the bundled dashboards use (Font Awesome is loaded
    by the shell, so `fa-solid fa-…` icons work without any reference of your own):

    ```html
    <div class="dashboard-container">
        <header>
            <div class="header-title-area">
                <h1><i class="fa-solid fa-chart-line"></i> Title</h1>
                <p>Subtitle</p>
            </div>
            <div class="header-actions">
                <div class="controls-area">
                    <label for="month-select">Month</label>
                    <select id="month-select" class="select-custom">…</select>
                </div>
                <button type="button" class="btn-action-secondary">Refresh</button>
            </div>
        </header>
        …sections…
    </div>
    ```
11. **Format and translate with `window.PATTY`; keep the script private.** The shell sets the page language from the
    user's PATTY locale and exposes
    `window.PATTY = { locale, baseCurrency, formatMoney, formatNumber, formatDate, formatDateTime, i18n,
    errorCode, refusal, escapeHtml, toast, current, get, storage, confirm, onChange, navigate, setQuery }`
    (`locale` is the BCP-47 tag: `en-US`, `pt-BR` or `es`; `baseCurrency` is the user's, kept current). Every
    displayed money amount, number and date goes through the formatters — never the page's or the browser's
    language, never a hard-coded `'en-US'`. `formatMoney(value, currencyCode)` handles crypto precision;
    `formatDate` takes a `YYYY-MM-DD` day. A missing value (`null`, `undefined`, `NaN`, an invalid date) renders as
    `—`, never as `0`: pass it through unchanged instead of defaulting it.

    A language change reloads the dashboard, so the page needs no refresh logic and no `/api/status` call. If the
    dashboard shows any text of its own, keep it in a table with `en`, `pt` and `es` entries and bind it once:
    `const text = window.PATTY.i18n(TRANSLATIONS);` gives `text.t('key')` (the key itself when it is missing),
    `text.fill('key', { name })` (replaces `{name}` with the value, verbatim) and `text.translate()` (writes
    `data-i18n`, `data-i18n-placeholder`, `data-i18n-title` and `data-i18n-aria-label` into the page). Show messages
    with `window.PATTY.toast(message, 'success' | 'error' | 'info')` and escape any data put into HTML with
    `window.PATTY.escapeHtml(text)` (`text.fill` does not escape, so wrap its result in `escapeHtml` before putting
    it into HTML); do not write your own toast container or escaping helper.

    A read that is refused shows why, in the page's language: `const message = await window.PATTY.refusal(res,
    { words: { [window.PATTY.errorCode.unknownAccount]: () => text.t('no_account') }, fallback: text.t('load_failed')
    });` then `window.PATTY.toast(message, 'error')`. A code without an entry in `words` shows the server's reasons.

    A dashboard has no delete, no save and no other write: `deleteAfterPreview` belongs to the app's own dashboards.
    If the person wants a button that changes data, say so plainly and offer to do the change in chat.

    Wrap the whole script in an IIFE (`(function () { … })();`) so its tables, state and functions stay private to
    this load of the page, and expose only what the markup or the HTML you generate calls (`onclick`, `onsubmit`,
    `onchange`, …) on one object named for the page: `window.myPage = { toggleRow }`, called as
    `onclick="myPage.toggleRow('…')"`. Then a request that outlives its page still reads its own table, and the
    next dashboard's script cannot replace it. After an `await`, a request that must not write into the page of a
    load that was replaced takes `const current = window.PATTY.current();` before the `await` and returns unless
    `current()` is still true afterwards.
12. **Charts: a `.chart-box` and `maintainAspectRatio: false`.** Put each `<canvas>` alone inside a
    `.chart-box` (fixed height, `position: relative`) and pass `options: { maintainAspectRatio: false }`. The
    shell already sets `Chart.defaults` (text, grid and legend colors for the dark theme, and the number locale from
    the PATTY language) — don't override them per chart.

## Overriding an existing dashboard

`save_dashboard` is a name-keyed upsert with no rebuild step and no version history: regenerate the full
fragment (steps 1–5) and call `save_dashboard` again with the same `name` to replace it. Once that save
succeeds, the previous content is gone — if the user is changing a dashboard they might still want, offer to
save under a new name instead of overwriting.

The HTML of the bundled `tags`, `dashboards`, `categories`, `comparative`, `projections` and `budget` comes without its
script. Never save it back as it is: it saves, and does nothing. Write the whole script yourself, reading with
`PATTY.get`.

**Before regenerating, fetch the current dashboard (`GET /api/dashboards/:name`) and read its
`patty:dashboard-manifest` comment**: preserve the recorded perspectives/range/currency choices unless
the user is explicitly changing them, and carry the (updated) manifest into the new fragment. A request like
"add a projections panel" changes one section — it should not silently lose the perspectives the user
already chose.

**If you can't fetch it** — the HTTP sidecar is on by default, so this should be the exception rather than the
norm: it happens when the sidecar was explicitly disabled (`PATTY_HTTP=false`) or failed to bind (e.g. the
port was already taken). `GET /api/dashboards/:name` is REST-only, there is no MCP tool that reads a
dashboard's HTML back (`save_dashboard` is write-only, `list_dashboards` omits HTML), so when the sidecar
isn't reachable there's no other way to read it. Do not silently rebuild from scratch and tell the user you
"kept everything the same"; that claim would be unverifiable. Say plainly that you can't read the dashboard's
current contents back, name the reason (sidecar disabled or not running), and either ask the user to start it
(see `README.md`'s HTTP-mode section) so you can fetch it, or ask what sections/manifest they currently have
so nothing gets silently dropped. This fallback works regardless of how PATTY was installed.

If you happen to be working from the PATTY source repository itself (not the published package — you
have a local `src/`/`ui/` to read) *and* the name is `overview` with no evidence it's been customized since
the seed, you may additionally treat `ui/dashboards/overview.html` (the file-backed default itself, ADR-027
Phase 2) as a verified stand-in for "the original" instead of asking: diff your new fragment against that
source before saving, and confirm the diff is purely additive (existing sections untouched, only the
requested change applied) — don't just assert it. Treat this as an optional shortcut available only in that
specific environment, not the general-purpose fallback.

## Self-check before calling save_dashboard

- [ ] Every displayed number/name is set from a `PATTY.get(...)` answer — not a literal in the source.
- [ ] No `const|let|var <name> = [...]`/`{...}` holding what looks like real spending, transaction,
      balance, or account data.
- [ ] Every read is `PATTY.get('/api/…')` of a `GET` route of the contract; no `fetch`, `XMLHttpRequest`,
      `EventSource`, `WebSocket`, `sessionStorage`, `localStorage`, `document.cookie`, `parent` or `top`; no other
      external reference at all (no own chart-library `<script src>` — the frame already loads one).
- [ ] Every currency-bearing section groups/loops by `currency` — nothing sums two currencies together.
- [ ] Every section has a loading, empty, and error branch.
- [ ] Money, numbers and dates are formatted with `window.PATTY.*`, the script runs in an IIFE and exposes only the
      handlers its markup calls on `window.<name>Page`, and messages go through `window.PATTY.toast`; each chart sits
      in a `.chart-box` with `maintainAspectRatio: false`; the only classes used are the ones in rule 10 plus the
      fragment's own `<style>` block.
- [ ] The content is non-empty, does **NOT** start with `<!doctype html>` or have an `<html>` root (the shell
      owns that), and every inline `<script>` is syntactically valid.
- [ ] The `patty:dashboard-manifest` comment is present, reflects the user's chosen perspectives, and
      contains ONLY the closed-shape keys (`perspectives` tokens, `range` token or from/to dates,
      `currencies` ISO codes) — no freeform text, no extra keys.
