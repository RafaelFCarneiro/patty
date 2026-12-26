# Feature Design 023: Investment holdings and market valuation

**Type:** Feature design · **Design status:** Accepted · **Implementation status:** In progress — steps 1 (#281)
and 2 (#318) done; step 3 next · **Date:** 2026-11-17 (accepted 2026-11-18) · Extends ADR-026 (agent-sourced
external data, read-time valuation) from currencies to assets. Keeps ADR-002 (transfers are one row, same
currency), ADR-028 (read-side correlation in controllers) and ADR-029 (domain-derived idempotency).

## Context

Investment accounts ("Nu Holdings (NYSE:NU)", "Nubank FII", "Itaú TD / Selic") are plain accounts with a static
balance. A position's value is **quantity × market price × FX rate**, but PATTY only knows the balance, so market
moves are posted as fake "Rendimentos" income or expense. That inflates the cash-flow reports with unrealized gains
and loses what matters: how many units are held, what was paid, and what they are worth now.

What exists and is reused:

- **ADR-026:** `currency_rates` is agent-refreshed (the backend never fetches), valuation happens at read time
  (`logic/currency-rate.ts`: `convert`, `consolidateNetWorth`), every converted figure carries `asOf`/`stale`, and a
  missing rate is reported, never fabricated. `user_settings.base_currency` is the valuation target.
- **Summaries read only `transactions`** and exclude `type: 'transfer'`; balances are derived
  (`initialBalance + income − expenses ± transfers`), never stored.
- **`CurrencyCode` is a fixed enum** (BRL, USD, MXN, COP, USDC, BTC). BTC and USDC are already currencies: a BTC wallet
  is an account in BTC, valued through `currency_rates`.

## Decision

### 1. Three new concepts, and what stays as it is

- **Asset:** something with a price. `symbol` (e.g. `NU`, `KNCR11`, `TESOURO-SELIC-2031`), `exchange` (e.g. `NYSE`,
  `B3`; unique with the symbol), `name`, `assetClass` (`stock`, `etf`, `reit` (FII), `bdr`, `fixed_income`),
  `currency` (the quote currency, a `CurrencyCode`), and `pricing`: `market` (a public quote exists) or `manual` (the
  agent posts the value, e.g. a CDB).
- **Price:** `asset_prices(asset_id, price, as_of, source)`, the price of **one unit** in the asset's currency,
  agent-supplied exactly like rates. Unlike `currency_rates` it keeps **history** (unique per asset and `as_of`; the
  latest is the newest `as_of`), because period performance needs a price at the start of the period (§7).
- **Investment event:** what changes a position, owned by a user and an account: `opening`, `buy`, `sell`, `split`.
  Dividends are not events: they are income transactions (§3).
- **Crypto stays a currency.** A BTC or USDC wallet keeps working as an account in that currency, valued by
  `currency_rates`. No `crypto` asset class: two ways to hold BTC would value it twice.

Assets and prices are **shared reference data**, like currencies and rates: one `NU@NYSE` and one price series for
the instance, readable by every user, and `asset_price` joins `SHARED_ENTITY_TAGS`. Events are **owned** (`user_id NOT
NULL`, scoped repo and applier, a row in the tenancy isolation suite).

### 2. Positions are derived from events, never stored

A position (account × asset) is a **pure fold of its events in date order** (`logic/`), with the **average-cost**
method:

| Event | Quantity | Average cost (asset currency) | Realized P&L |
|---|---|---|---|
| `opening` (qty, avgCost) | set | set | — |
| `buy` (qty, price, fees) | + qty | (q·avg + qty·price + fees) / (q + qty) | — |
| `sell` (qty, price, fees) | − qty | unchanged | qty·price − fees − qty·avg |
| `split` (ratio n:m) | × n/m | × m/n | — (value unchanged) |

Bonus shares (*bonificação*) are a `buy` with price 0 or the declared cost. Like balances, positions are never
stored, so editing or deleting a past event recomputes everything after it. A write that would make any point of the
timeline negative (selling more than held, at that date) is refused with the date and the shortfall. An opening
sets the state outright, so it must be the first event of its position: a buy, sell or split dated before it, or an
opening recorded or moved after one, is refused with both dates (an earlier trade's cash leg would still have moved
cash while the fold erased its units). Quantities are `real` like amounts (ADR-026 §2; fractional shares allowed).

### 3. Money movements keep cash flow clean by construction

- **Buy / sell** carry a **cash leg** on a cash account (`cashAccountId`; it may be the investment account itself,
  which then holds broker cash): a buy takes `qty·price + fees` out, a sell puts `qty·price − fees` in. The cash leg
  lives on the event, **not** in `transactions`, so no summary, budget or correlation can ever count it, the same way
  transfers are excluded today. The balance rule gains one term: `… ± transfers − buy legs + sell legs`. The cash
  account's currency must equal the asset's (cross-currency trades wait for FX conversion, like ADR-002 transfers).
- **Dividends / distributions** (KNCR11's monthly yield, stock dividends) are **real income**: an `income`
  transaction on the cash account, with a new nullable `transactions.asset_id`, category "Investments" by default.
  They count in cash flow, and yield per asset comes from that link.
- **Price changes never create transactions.** Mark-to-market exists only at read time.

### 4. Valuation at read time (ADR-026 extended)

Per position: `marketValue = qty × latestPrice` (asset currency), converted to the base currency with `convert`;
`costBasis = qty × avgCost`; `unrealized = marketValue − costBasis`, both in asset and base currency. Every valued
figure carries `asOf` and `stale`; prices use their own threshold `PRICE_STALE_HOURS` (default 24 weekday hours — Saturday and Sunday UTC do not
count, so a Friday close is still fresh on Monday; holidays are not covered) and `MANUAL_PRICE_STALE_DAYS` for manual
assets (default 31 elapsed days). `stale` is `priceStale` or `rateStale`, and a position says which input is old. **A missing price never
becomes zero:** the position is listed with quantity and cost and `value: null, noPrice: true`, and is excluded from
totals with the exclusion listed, as `consolidateNetWorth` already does for a missing rate.

Correlating events, prices, rates and balances crosses aggregates, so it is **controller-orchestrated** (ADR-028):
each repo reads only its table, and pure `logic/` folds, values and consolidates.

### 5. Manually valued assets use the same machinery

A CDB or a pension fund is an asset with `pricing: manual`, usually held as quantity 1 at the invested amount
(`opening` or `buy`). The agent posts its current value with the same price tool. A contribution is a `buy`, a
redemption a `sell` (realized P&L included). A valuation update is a price, so it is never cash income. Treasuries
(Tesouro Selic, IPCA+) can be `market` with their unit price (PU) when the agent can source it.

### 6. Reports, separated

- **Cash flow** (`get_spending_summary`, budgets, correlations): unchanged code, and by §3 only real money: dividends
  are income; trades are invisible; prices never appear.
- **Net worth** (`get_account_balances`): every account's cash balance (the new balance rule) **plus** holdings
  market value, all in the base currency. An investment account reports `cashBalance`, `holdingsValue` and `total`.
- **Investment performance** (new): per position and per account, for a period: invested (cost basis), current
  value, unrealized P&L, realized P&L in the period, dividends in the period, and allocation % by asset class and by
  currency.

### 7. Moving existing accounts

`open_position` converts an account: the agent gives asset and quantity (and average cost, defaulting to the current
price when unknown, with a warning that P&L starts from there). The default cost is in the opening's own units: the
quote is divided by the ratio of each split of the asset dated after the quote's UTC date and before the opening's
date (the fold places an opening before the splits of its own date, so those are not applied again), and, for a
backdated opening, multiplied back across the splits dated from the opening's date through the quote's date. It is the
same rule as valuation, bounded by the opening's date instead of today; the decision is
`logic/investment/opening.ts`'s `costQuote`, over the asset's events the gather read, and the warning says the price is
split-adjusted when it is. `remainingCash` (default 0) is the account's cash
balance **after** the conversion: the account's `initialBalance` is set to `remainingCash` minus the net movement of
the transactions the account already has (income − expenses ± transfers), **in the same batch**, so the computed
balance equals `remainingCash` and the old static value and the new holdings are never counted together. Existing
activity is offset, not erased: the response reports it (`existingActivity`) and warns, because entries that only
recorded market moves are not money and should be deleted before converting, or they stay in cash-flow reports.
The remembered cash (below) is the previous `initialBalance`, so deleting the last event restores the account exactly.
Accounts that are not converted keep today's balance-only behavior.

The conversion is **reversible**, and its state belongs to the **account**, not to any one opening: `accounts.cash_before_holdings` remembers the `initialBalance` the account held before it held positions (null when none was remembered). `open_position` always writes the account (an update, so its version moves even when the cash stays) and, when `cash_before_holdings` is null and the opening changes `initialBalance`, remembers the balance it is replacing; later openings keep what is remembered. Deleting an opening is allowed in any order and always writes the account too; only when the deleted event is the account's **last** investment event does `initialBalance` become `cash_before_holdings` (if not null), which is then cleared, in the same batch — the response says so with `restoredCash`. Because every opening and every deletion updates the same account version, a concurrent sibling opening and a deletion conflict and retry, so the remembered cash can never be given back while a position it stood for is still held. Deleting the last event does overwrite a later edit of `initialBalance` with the remembered value — the agent adjusts it afterwards with `update_account` if needed. Every investment event deletion writes the account too, and the account's last event of any type restores `cash_before_holdings` (step 2). (An earlier cut stored `replaced_cash` per opening and refused deleting an opening that had replaced cash while others remained; it could deadlock two openings that both changed the cash, and it left a race with a concurrent sibling, so the state moved to the account.) The account's `type` and `currency` are pinned while it has investment events, since the remembered cash and the holdings are tied to them. **One opening per position is enforced by the database**, not only by the flow's pre-check: a partial unique index on `(user_id, account_id, asset_id) WHERE type = 'opening'`; a concurrent second `open_position` that loses the race is retried by the engine (`VersionConflict`) and re-reads the winner's opening: an identical request is answered as the same opening (`created: false`), a different one gets the ordinary "already has an opening" validation error, never a 500.

### 8. Trades and dividends — decisions of step 2

- **Fold.** Buy, sell and split fold at average cost. A buy raises the units and blends its cost in: its fees are part
  of that cost, so the new average is (held cost + `qty·price + fees`) ÷ new units. A sell keeps the average cost and
  realizes `qty·price − fees − qty·avgCost`. A split multiplies the units by `ratioTo/ratioFrom` and divides the
  average cost by it. Within one date the order is opening, split, buy, sell, then by id, so a same-day sell never
  precedes the buy that funds it and a split applies to the day's trades. A quote dated before a split is multiplied
  by `ratioFrom/ratioTo` at read time, unrounded, and reported unrounded (for each split of the asset that counts
  today and falls after the quote's UTC date, counted once across the user's accounts and as often as one account
  records it), so the value is unchanged. Units fold unrounded (units within the fold's tracked rounding-error bound
  count as zero; the bound grows with each event, scales with splits and resets when the position is emptied or an
  opening restarts it). Any write whose timeline is negative at any date (create, update or delete) is refused with
  that date and the shortfall.
- **Fees and cash account.** A trade stores `fees` (asset currency, default 0) and `cash_account_id` (default the
  investment account). The cash account must be an owned account that is not a credit account, in the asset's
  currency; another user's account is "unknown", like any reference.
- **Split storage.** `ratio_from` and `ratio_to` are integers. The event's quantity and unit cost hold neutral
  placeholders (1 and 0) so the columns stay NOT NULL, and views show `null` for them. A split with equal ratios is
  refused.
- **Legs are dated.** A leg is derived, never a row: the investments repo returns the buys and sells settling on
  an account up to a date, and a pure rule (`logic/investment/legs.ts`) turns them into `buyLegs` and `sellLegs`.
  Today's balance counts the legs through today, `projectedAsOf` also those up to that date, and a balance as of a
  past date ignores later legs, the way a pending transaction is dated. The same rule gives the cash of a buy or
  sell to the fold, so the formula lives once. Holdings follow the same dates: an event counts toward current
  holdings when it is dated through today, so a buy dated tomorrow neither adds units before its cash leaves nor does
  a future sell or split change units early. An opening converts the account's cash at once, so it can't be recorded or
  edited with a date after today. "Today" is the date on the computer running PATTY (its time zone).
- **Every event write writes its accounts** (create, update, delete): the investment account, and every cash
  account whose balance the write changes (both the old and the new one when an edit moves a trade), each as a
  version bump with no field change. Two concurrent writes on one account, or a trade and a rewrite or deletion of
  its cash account, therefore conflict; the loser re-reads, and the fold or the references check refuses what no
  longer fits.
- **Idempotency.** The key of a buy, sell or split hashes account, asset, type, date, quantity and price (the price
  rounded to 8 decimals), the gcd-reduced ratio for splits only (2:4 after 1:2 on one day is a replay), and the
  optional discriminator. Fees and the cash account are not
  part of the identity. A replay answers the stored event with `created: false`. An edit keeps the key the event was
  inserted with (the persistence contract carries a key on insert only), so after an edit a new write identical to the
  event's pre-edit identity is answered as that event with `created: false`. Known limit: pass a discriminator to
  record it as a new trade. An opening is looked up by its fields, not by a stored key.
- **Known limits.** The same split recorded on different dates in two accounts applies twice. A same-UTC-day quote
  counts as post-split. Stored prices are not rewritten; the adjustment is read-time only. A position held through a
  split must record that split in its own account; the asset's splits normalize the quote for every position, so an
  unrecorded split undervalues it.
- **Replay and delete race.** A replay of a sell can be falsely refused if an identical sell is deleted during the
  gather; the window is one gather and a retry answers correctly.
- **Dividends.** `record_dividend` is `add_account_income` with `transactions.asset_id`. The description defaults to
  `Dividend EXCHANGE:SYMBOL` and the category to "Investments" (`cat-investments`). The asset enters the transaction's
  key, so two assets paying the same amount on one day stay two transactions, and an income with no asset keeps the key
  it had. The cash account follows the same rule as a trade's (owned, not credit, asset currency). A dividend is edited
  or deleted with the account-transaction tools; moving it to another account re-applies the cash-account rule. The
  default description holds the asset's label and is part of the key, so to repeat a dividend recorded before the
  asset's symbol or exchange changed, pass its original `description`.
- **Surface.** `buy_asset`, `sell_asset`, `record_split` and `record_dividend` each have a REST route
  (`POST /api/investment-events/{buy,sell,split}`, `POST /api/dividends`). `update_investment_event` and
  `delete_investment_event` accept every type and have routes too (`PATCH` and `DELETE /api/investment-events/:id`).
  `open_position`, `register_asset` and `set_asset_prices` have routes as well
  (`POST /api/investment-events/open`, `POST /api/assets`, `POST /api/asset-prices/bulk`). The accounts dashboard
  already listens to the `account`, `transaction` and `investment_event` tags, which trades and dividends emit.
- **Compatibility.** Migration 0033 is additive and nullable (`fees`, `cash_account_id`, `ratio_from`, `ratio_to` on
  `investment_events`, `asset_id` on `transactions`): no backfill and no manual step. `list_investment_events` changes
  shape: `avgCost` is the unit price of a buy or sell, `quantity` and `avgCost` are `null` on a split, and `fees`,
  `cashAccount`, `ratioFrom` and `ratioTo` are added. `update_investment_event` refuses a field the event's type does
  not store. Account balances carry `buyLegs` and `sellLegs`. An opening already saved with a date after today is not
  rewritten: it counts from its date, and until then repeating it, or any edit that leaves it future-dated, is refused.
  Its cash was already converted, so net worth reads lower until that date; moving its date to today fixes it.

### 9. Editing and deleting the catalog

`update_asset` changes the symbol, exchange, name, class and pricing; events and prices point to the id and follow. The
currency never changes, since every saved price and cost is in it. `delete_asset` removes an asset and its prices in one
transaction, refused while the caller has events or dividends on it; one another user uses is kept by the foreign key
and answers `conflict`, so no query reads another user's records. `delete_asset_price` removes one price, by asset and
`asOf`; older prices are not listed, because only the latest is shown today (period performance, step 3, reads the
history), so an older price is deleted by the `asOf` it was posted with. The edit and both deletes are shared-data
writes with REST routes; the deletes are confirmed by their preview. Exchange rates have no delete, because one rate is
stored per pair and setting it again overwrites it.

## MCP surface

New tools (each a `defineTool` in a new `diplomat/mcp/tools/investment.ts`, documented in `docs/mcp-tools.md`):

| Tool | Kind | Input → output |
|---|---|---|
| `register_asset` | write | symbol, exchange, name, assetClass, currency, pricing → the asset (idempotent on symbol+exchange) |
| `list_assets` | read | filter by class / `staleOnly` → assets with latest price, `asOf`, `stale` |
| `update_asset` | write | asset (+ symbol, exchange, name, assetClass, pricing) → the asset; currency refused |
| `delete_asset` / `delete_asset_price` | write | asset (+ asOf), confirmation → preview, then deleted |
| `set_asset_prices` | write | `[{ asset, price, asOf, source? }]` → per-item result (bulk, like `set_exchange_rates`) |
| `open_position` | write | account, asset, quantity, avgCost?, date?, `remainingCash?` → the position (§7) |
| `buy_asset` / `sell_asset` | write | account, asset, quantity, price, fees?, date, cashAccount?, discriminator? → position + realized P&L |
| `record_split` | write | account, asset, ratio, date → position |
| `record_dividend` | write | cashAccount, asset, amount, date, description? → the income transaction |
| `list_investment_events` | read | account?/asset?/period → events |
| `update_investment_event` / `delete_investment_event` | write | id (+ fields) → recomputed position, refused if the timeline goes negative |
| `get_portfolio` | read | account? → positions with quantity, avg cost, price, value, unrealized P&L, `asOf`/`stale`/`noPrice`, allocation |
| `get_investment_performance` | read | period, account? → §6 performance |
| `reconcile_holdings` | read (dry run) | `[{ asset, quantity, value? }]` from a screenshot → matches, differences, unknown assets and **proposed** operations; never writes |

Changed: `get_account_balances` (cash/holdings split, holdings in net worth) and the balance rule (trade cash legs).
New resource: `patty://assets`, next to `patty://currencies`. A guided prompt (Design 019 style) `refresh_quotes` drives
"atualizar câmbio/cotações": list stale prices and pairs, source them, upsert, read the portfolio again, and report the
change split into price effect `qty·(p₁−p₀)·fx₀` and FX effect `qty·p₁·(fx₁−fx₀)`, from the values before and after.

Idempotency follows ADR-029: an event's key is derived from account, asset, type, date, quantity, price and the
optional `discriminator`; a dividend is a transaction and uses the existing derivation.

## Edge cases

- **Partial sell:** average cost unchanged; realized P&L only on the units sold.
- **Selling more than held, or an edit that makes an earlier point negative:** refused with date and shortfall.
- **A trade dated before the position's opening, an `open_position` after an earlier trade, or an edit moving either
  across the other:** refused (`validation`: a <type> of <asset> on <date> precedes the opening on <date>).
- **Missing price:** listed with quantity and cost, `value: null`, excluded from totals and named as excluded.
- **Stale price or rate:** valued, flagged; totals say `stale: true` if any part is.
- **Multi-currency:** each position is valued in its asset currency, then converted; a missing FX pair excludes it
  from base totals like a missing price (`noRate`).
- **Splits after buys:** the fold applies them in date order; the same date sorts splits before trades.
- **An asset whose quote currency is not in `CurrencyCode`** (e.g. EUR): cannot be registered until the currency is
  added (a seed migration, as MXN/COP were).
- **Deleting an account with events:** refused, like an account with transactions.

## Options considered

- **Stored positions updated by each event** (rejected): faster reads, but an edited or deleted past event would need
  every later position rewritten, and the stored state can drift. The fold is pure, testable and small at personal
  scale; balances already work this way.
- **Trades as `transfer` transactions** (rejected): a buy is not a movement between two accounts' cash, and recording
  it as a transaction would put investment detail into the cash-flow tables that every summary reads.
- **Price adjustments as income/expense** (today's workaround, rejected): the problem this design exists to remove.
- **Crypto as an asset class** (rejected): BTC/USDC are already currencies with rates; two models would double-count.
- **Latest-only prices like `currency_rates`** (rejected for prices): period performance needs the price at the start
  of the period. Rate history stays out of scope here (see Consequences).

## Consequences

- Cash flow stays truthful by construction, and net worth gains real positions.
- New tables: `assets`, `asset_prices` (shared), `investment_events` (owned); `transactions.asset_id`. The balance
  rule gains the trade cash legs, documented in `docs/architecture.md`.
- New configuration: `PRICE_STALE_HOURS`, `MANUAL_PRICE_STALE_DAYS`.
- Base-currency period performance uses today's rate for both ends of the period until rate history exists; the
  report says so (`fxBasis: "current"`). Exact FX attribution over time is a later design.
- Out of scope, not blocked: taxes (Brazilian capital gains, exemptions, DARF), options and derivatives, broker
  integrations, intraday prices, cross-currency trades.

## Plan

1. [x] **MVP — holdings, prices, valuation, net worth** (`feat/investment-holdings`, #281): `assets`, `asset_prices`,
       `investment_events` with `opening` only; `register_asset`, `list_assets`, `set_asset_prices`,
       `open_position` (with the §7 conversion), `list_investment_events`, `update/delete_investment_event`,
       `get_portfolio`; `get_account_balances` includes holdings; manual assets; the `refresh_quotes` prompt.
2. [x] **Trades and income** (`feat/investment-events`): `buy`/`sell`/`split` with cash legs and the balance rule,
       `record_dividend` (`transactions.asset_id`), realized P&L. Every investment event deletion updates the account;
       the account's last event, whatever its type, restores `cash_before_holdings`.
3. [ ] **Performance and reconciliation** (`feat/investment-performance`): `get_investment_performance`,
       `reconcile_holdings`, an investments dashboard.
- [x] **Editing and deleting the catalog** (`feat/investment-editing`): §9 (`update_asset`, `delete_asset`,
      `delete_asset_price`), openings dated today or earlier, and REST routes for the remaining writes.

## Implementation prompt

Implement this design in the steps of its Plan, one branch each, behind the full gate. Read
`docs/architecture.md`, `docs/write-path.md` and the canonical docs first (CLAUDE.md).

1. **`feat/investment-holdings`** — §1–§7 as the Plan's step 1: `assets`, `asset_prices`, `investment_events` with
   `opening` only; the conversion on the account (`accounts.cash_before_holdings`, one opening per position,
   `remainingCash` as the resulting balance); the MCP tools and the `refresh_quotes` prompt; `get_account_balances`
   with holdings; tenancy rows (shared assets and prices, owned events). Tests per behavior; `docs/mcp-tools.md`.
2. **`feat/investment-events`** — `buy`/`sell`/`split` with cash legs and the balance rule, `record_dividend`
   (`transactions.asset_id`), realized P&L; deleting any investment event updates the account, and the account's last
   event restores `cash_before_holdings`; an opening must be its position's first event. Touches the balance rule
   and the schema: also run /patty-review.
3. **`feat/investment-performance`** — `get_investment_performance`, `reconcile_holdings`, an investments dashboard.

Constraints throughout: positions are derived, never stored; a missing price or rate is `null` and excluded, never 0;
a price change never writes a transaction; effects are described by the flows and executed by the runner.

### Finish (every push)
Run the Definition of Done (CLAUDE.md): the self-review pass + the gate
(`lint && typecheck && test:all && build && format:check`), and report the result before pushing. Feature-sized: also
run /patty-review.
