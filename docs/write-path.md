# Write path: functional core / imperative shell (as built)

> **Project-specific, load-on-demand.** This is the full as-built mechanics of the write path — read it before
> writing or changing write-path code. It is *not* a canonical/agnostic doc: it names concrete entities, tables,
> and identifiers, and it may reference ADRs. The always-loaded **guardrails** (the few rules any change must
> respect) live in `docs/architecture.md` § Write path; the **rationale and migration history** live in
> **ADR-021** (functional core / imperative shell), **ADR-022** (the effect runner), and **ADR-023** (appliers
> decide nothing). Keep this file current-only, like `docs/architecture.md`.

Every write flow is converted. `deps` exposes **no write method at all** — controllers only decide and return
effects; the domain is structurally incapable of writing.

Per `docs/canonical/functional-core-imperative-shell.md`: a controller **decides** and returns the write as data; the
diplomat shell **applies** it. Organized below by concern — the core's contract, the boundary adaptation, the
engine wiring, appliers, outcomes, and the per-flow notes.

> **The engine is the external package `@rfc0/effect-runner` (ADR-031) and documents itself.** The `Persistable`
> / `PersistOutcome` / `FlowOutcome` data contract, the adapter port (`TransactionRunner`, `EntityApplier`,
> `ApplierRegistry`, `ReadBack`, `IsTransientContention`, `EngineContext`, `PublishChange`), and the engine
> semantics (one transaction per batch — an empty batch skips the transaction entirely — the version guard, the
> bounded retry loop, idempotency, `runEffectsSequence`, change publication) are specified in its
> [architecture doc](https://github.com/RafaelFCarneiro/effect-runner/blob/v0.4.0/docs/architecture.md), with its principle in its
> [FC/IS doc](https://github.com/RafaelFCarneiro/effect-runner/blob/v0.4.0/docs/functional-core-imperative-shell.md). The package docs are not in the npm tarball — read them
> on GitHub. **This file covers PATTY's side only**: the SQLite adapter, the composition-root wiring, and the
> per-flow notes. The package's public API (every `src/index.ts` export) is semver-governed;
> a port change lands there first.

### The core's contract — what a controller returns

- **A converted controller returns `ResultAsync<{ persist: Persistable[]; response: T }, AppError>`** (not
  `ResultAsync<T>`), composed with `safeTry` as before — it just builds `Persistable`s instead of calling
  `deps.<x>.create`. Builders: `logic/persistence.ts`'s `insert`/`update`/`remove`.
- **`Persistable` / `PersistOp`** come from `@rfc0/effect-runner` (see its architecture doc for the shapes).
  Each PATTY entity module owns its own tag constant (e.g. `models/account.ts`'s `ACCOUNT_ENTITY_TAG`).
- **`version`** — every mutable table carries `version INTEGER NOT NULL DEFAULT 0` (§ Relational schema): an
  optimistic-concurrency token, persistence-side only, never on the public model/wire shape. An `insert`
  `Persistable`'s model omits it (a new row is always `INITIAL_VERSION`, `@rfc0/effect-runner`); only
  `update`/`delete` carry the real read `version`, via the persistence-side type (`AccountEntity` = `Account`
  + `version`).
- **The managed-entity base.** Every entity's persistence-side type is built with the package's
  `withPersistenceMeta`: `XxxEntitySchema = withPersistenceMeta(XxxSchema)` adds the `version` field, so the
  token's shape is declared once, not per entity. `versionedTableApplier` (the SQLite adapter) stays in
  `diplomat/db`.
- **`idempotencyKey` — optional dedup metadata on the `insert` `Persistable` itself, not the model** (ADR-029
  Phase 2; envelope shape in the package's architecture doc). `logic/persistence.ts`'s `insert` builder accepts
  and carries it through unchanged; `TransactionSchema` carries no such field — only the wire/out read view
  does, since the key is engine bookkeeping, not a transaction business property. An entity with no idempotency
  config (dashboards, settings) never sets it.
- **The key is domain-derived, never caller-supplied** (ADR-029 Phase 2b). `logic/transaction.ts`'s
  `deriveIdempotencyKey(identity, decimals, discriminator?)` is the single derivation for every transaction
  insert — single-add (`addAccountExpense`/`addAccountIncome`/`addCardPurchase`/`createTransfer`) and bulk import
  alike, since bulk import's `flowFor` reuses those same single-line flows verbatim rather than deriving its own
  key. It hashes (`crypto.createHash('sha256')…digest('hex')`) a canonical composition of the write's full
  deterministic identity — funding source id (account or card id; `undefined` for an unattached movement),
  `counterpartyId` (a transfer's destination account; unset for a movement/purchase — omitting it would let two
  transfers sharing source/date/description/amount but different destinations collide), `billPeriodKey` (a card
  purchase's resolved `month-year` bill cycle; unset for a movement/transfer — an explicit `billMonth`/`billYear`
  override can target a different cycle than an otherwise-identical purchase, so it must be part of the identity
  too), `type`, `currency`, `date`, the description's identity text (`identityTextOf`), and the amount rounded to the
  currency's own `decimals` via `roundToDecimals` (never a raw `.toFixed`, which truncates rather than rounds at
  a float boundary like `1.005`) — plus the caller's optional `discriminator`. The canonical form is
  `JSON.stringify` of the ordered field
  array, not a plain string-joined concatenation: a caller-supplied `discriminator` is otherwise-unconstrained
  text, so concatenating it with a plain separator (even one chosen to look safe against the other, more
  constrained fields) risks two different field combinations serializing to the same string; `JSON.stringify`'s
  per-element quoting/escaping keeps every field boundary unambiguous regardless of content. Deterministic
  composition ⇒ pure ⇒ stays in `logic/` (no `randomUUID`, no clock read); a sha256 hash of a string is a pure
  computation like any other, unlike the id/clock reads that are barred from `logic/`.
  `CreateTransactionSchema`/`CreateTransferSchema` (wire/in) carry no whole-key field at all — only an optional
  `discriminator?: string`, the load-bearing escape hatch for recording a genuinely-distinct transaction that
  would otherwise derive an identical key (e.g. two identical purchases the same day). Each insert-shaped flow
  calls `deps.currencies.list()` itself to resolve `decimals` for the entity's own resolved currency, once it has
  the funding source and currency in hand; bulk import (`importAccountStatement`/`importCardStatement`) caches
  that call's promise onto the batch's `cachedDeps` the same way it already does for `deps.locale()`, so an
  N-line import performs one currency-list read, not N, while each line still independently resolves its own
  real account/card and currency (no batch-level account/decimals pre-resolution the way it used to). `recurringIdempotencyKey` (`rec-<ruleId>-<date>`, `controllers/recurring.ts`) and the
  legacy bill-payment `billpay-<billId>` keys (rows written before Feature Design 025) are unrelated, hand-built keys
  for internally-generated writes that never go through `CreateTransactionSchema` — outside this derivation. A bill payment's key
  is derived too (`logic/bill.ts`'s `billPaymentKey`, planned by `planBillPayment`): sha256 over `joinUnambiguously([bill id, date,
  amount rounded to the currency's decimals, discriminator?])`, so repeating a payment dedups and a `discriminator` separates two identical ones.
  **One-time key-format discontinuity**: a statement re-imported after this landed won't dedup against
  pre-existing readable-format keys (possible duplicates of previously-imported rows) — accepted at personal
  scale, no backfill (old single-add keys were arbitrary caller strings with no canonical mapping to a hash).

### From model to row — the boundary adaptation

- **Model→row adaptation happens once, at the diplomat handler — never inside `diplomat/db`.** A `Persistable`
  carries domain models; the MCP/REST handler maps the controller's `FlowOutcome` through the entity's own
  `outcomeToDb` *before* calling `runEffects` — e.g. `createAccount(deps, model).map(accountAdapters.outcomeToDb)`.
  `runEffects(flow)` still takes one argument.
- **`entityDbAdapter(entityTag, modelToDb)`** (`logic/persistence.ts`) builds an entity's `persistableToDb`/
  `outcomeToDb` pair from just its `modelToDb`, so each adapter module is one line; an entity whose model matches
  its row 1:1 (`tags`, `bills`) supplies the identity `modelToDb`.
- **Exception — the demo seeder is adapted once at the composition root too.** `composition/demo/seed.ts` runs one flow after
  another through one runner, so `adapters/demo.ts`'s `outcomeToDb` (every entity's `entityDbAdapter` pair applied in turn —
  each rewrites only its own tag) is applied to each flow's outcome there, exactly as for the auth flows below; the
  controllers are unchanged. The seeder holds no write method of its own: it only calls the flows and sets the clock
  `deps.clock()` reads. Marking the database a demo (`markDemoInstance`) and, as the seed's last step, recording that it finished (`completeDemoSeed`, writing `demo_seeded_at` and `demo_country`) are `instance_settings` updates through the auth runner.
- **Exception — the auth flows (ADR-033) are adapted once at the composition root.** `login`/`claimOwner`/
  `logout`/`authenticate`/`issueSetupCode`/`pruneExpiredSessions`, the CLI's `claimOwnerLocally`/`resetPassword`
  (`composition/cli.ts` binds its own runner the same way) and the access-token flows (`createToken`/
  `revokeToken`/`revokeSignInByHash`/`authenticateToken`, `controllers/auth/access-tokens.ts`) and the stdio sign-in
  flows (`startGrant`/`approveGrant`/`denyGrant`/`redeemGrant`/`pruneExpiredGrants`, `controllers/auth/grants.ts`) and
  the user-management flows
  (`inviteUser`/`reissueInvite`/`claimInvite`/`disableUser`/`enableUser`/`setRole`/`setSignInCap`,
  `controllers/auth/users.ts`, run from the users and invite pages and the `users` command) and the e-mail save flow
  (`controllers/auth/email.ts`: a session check in the batch, then the user update under the version read) are run from
  several shell sites (the auth hook, the sign-in and token routes, startup), none of which is "the" handler, and a
  single batch can mix three entities (`claimOwner`: user + setup code + session; `inviteUser`: user + invite). So
  `adapters/auth.ts`'s `outcomeToDb` (the seven entities' `entityDbAdapter` pairs applied in turn — each rewrites only
  its own tag) is applied in `composition/auth.ts`'s `bindAuthRunEffects`, which wraps the shell's `RunEffects` once:
  `runEffects(() => flow().map(outcomeToDb))`. Every auth call site then holds that bound runner, never the raw one.
  Still exactly once, still outside `diplomat/db`; the controllers are unchanged (`{ persist, response }`).

### The effect runner — PATTY's wiring

The engine's behavior (retry, version guard, idempotency, empty batches, `runEffectsSequence`, change publication
and its failure isolation) is the package's to document — see the pointer above. PATTY only does the following:

- **Composition-root binding** (`composition/runtime.ts`, `test/integration/app-builder.ts`). The `EngineContext` is bound to the
  SQLite adapter and PATTY's own error: `diplomat/db/driver.ts`'s `createTransactionRunner(db)` is `runner`,
  `diplomat/db/sqlite-errors.ts`'s `isSqliteBusy` is `isTransientContention` (`SQLITE_BUSY` and
  `SQLITE_BUSY_SNAPSHOT`, matched on the driver error's base `.code`), and `() => conflict` (`models/error.ts`) is
  `conflictError`. `E` is `AppError`.
- **Serialized writes, no wait inside SQLite (ADR-038).** `createTransactionRunner` wraps the runner in the package's
  `serializeTransactions`: one transaction at a time per process, in arrival order, on a write connection that never
  waits for a lock (`NEVER_BLOCK_IN_SQLITE_MS`; a busy failure retires that connection, see the ADR). A lock another
  process holds fails the transaction at once; the engine context's `contentionBackoffMs` (`CONTENTION_BACKOFF_MS`: 10,
  25, 50, 100, 250, 500, 1000 ms) then pauses asynchronously before each re-run of the flow, and once the pauses are
  spent the write ends as `conflict`. `VersionConflict` retries immediately under its own budget. A flow therefore
  starts its reads in the gather step and never starts a write from inside a transaction or an applier: it would wait
  for its own caller.
- **The `ApplierRegistry`** is assembled once there, one `EntityApplier` per PATTY entity tag.
- **Typed `Tx`.** `diplomat/db/effects.ts` re-exports the package's `EntityApplier`/`ApplierRegistry`/`ReadBack`
  specialized with PATTY's own `Tx`.
- **Change bus.** `composition/runtime.ts` builds the bus once through `composition/change-log.ts`'s `createChangeLog` — the package's
  `createRelayedChangeBus` over PATTY's SQLite `ChangeLogStore`: local delivery, then a queued best-effort `change_events` append so other
  processes on the same database hear it (ADR-036; appends and prunes are written through the same
  `createTransactionRunner`, the row never part of the flow's batch; the post-commit publish itself is unchanged and
  still the package's) — and gives each
  runner `publishFor(userId)` = `(entities) => bus.publish({ userId, entities })`, so every event says whose change it is (`null` for the identity runner). It hands `changeBus.subscribe`
  to the HTTP sidecar (SSE, `docs/ui.md`, which forwards only the stream's own user's events), and wires one shared
  stderr reporter (`reportChangeError`) as both the bus `onError` and the context's `onPublishError`. stderr only —
  stdout carries the stdio MCP protocol (ADR-007).
- **One runner per request, per user (ADR-033 §5).** `runtime.runEffectsFor(principal)` /
  `runEffectsSequenceFor(principal)` run the engine with an applier registry built for `principal.userId`
  (`applierRegistryFor`): nothing is bound once and shared. The identity flows use `runtime.authRunEffects`
  (`AUTH_APPLIERS` only), the one runner with no user.
- **`runEffectsSequence` use.** Bulk import (`importAccountStatement`/`importCardStatement`) runs its lines through
  it and reuses the single-line flows verbatim.
- **`RunEffects` is shell-only, never a field on `Deps`.** `controllers/deps.ts` exports the type, but only the
  `diplomat/mcp`/`diplomat/http` handlers hold an instance — a controller cannot reach it to apply its own
  writes. The handler gets it, with the caller's `Deps`, from `Scoped` (`scopedFor(tenancy, principal)`).
  `resetLocale` (`diplomat/db/locale-cache.ts`, keyed by user) is part of `Scoped` too, used by the one handler that
  needs it (`set_locale`), called only after the write commits.

### Recording the change history (ADR-042)

`composition/runtime.ts` gives each call of a scoped runner a recording: one action id, time and caller
(`logic/history.ts`'s `actionOf`), shared by every transaction of a sequence. `diplomat/db/history/recorder.ts` wraps
two ports, so neither the engine, the appliers nor any flow changes:

- **the applier registry**: before an `insert`, `update` or `delete`, the record it names is read once per transaction
  (`check` reads nothing and notes nothing). `entities.ts` says, per entity tag, which record that is: a transaction and
  its tags are one.
- **the `TransactionRunner`**: after the batch, inside the same transaction, each noted record is read again and
  `logic/history.ts`'s `worthRecording` keeps the differences. The action row is inserted with "do nothing when it
  exists", then the changes, in the order the records were first touched.

Noted records are kept per transaction handle, so an attempt that rolled back leaves nothing, and a re-run records the
values it really replaces. The difference is between what was stored, never what the flow asked for: a duplicate, a
preview, a refusal and an edit without a difference need no rule. `records.ts` describes each snapshot: every column of
its table is a field or `internal`, a column that stores a sentinel for a missing value is left out like an empty one
(`shown(field, absentAs)`), references are resolved to names (scoped to the user) and compared by id, a dashboard's
HTML is only compared, never copied.

Clearing the history is the one write that touches these tables outside the recorder: `controllers/history.ts`'s
`clear` returns one `delete` of the `history` entity, whose id is the number of the last change the page counted
(`history_changes.id` is `AUTOINCREMENT`, never given out twice). Its applier (`historyClearingApplier`) removes the
user's changes up to that number, then the user's actions left with no change; both statements are scoped to the user.
An action cleared halfway keeps its later lines, and a repeated submit finds nothing, which the applier reports as
applied so that it is not a conflict. `composition/runtime.ts` registers it beside the recorded appliers, outside the
recorder; `history` is not a `DomainEntityTag`. The session and user appliers sit there too, check-only: `clear`
checks both versions, and either one refuses to write.

### Reading without writing — the read-version check

A flow whose decision rests on a row it does not change (the admin acting, the admins left standing, the settings row a
cap was read from) makes that read part of the batch's conflict set with a `check` persistable (`persistence.check`, over
the package's `checkVersion`), never by rewriting the row unchanged. A check asserts the row is still at the version the
flow read; it writes nothing, bumps no `version` and publishes no change. A stale check conflicts exactly like a stale
update, and the engine re-runs the flow against the new world. The appliers in `diplomat/db/effects.ts` implement the
port's `check` (one `SELECT` by `id` and `version`, scoped to the owner for owned tables), registered for every entity a
flow checks. A flow lists its checks before its writes. See the `@rfc0/effect-runner` documentation for the contract.

A check only guards a read that stays true. Issuing a credential is not that: it changes the user's credential set, which
every revocation (disable, reissue, reset) read earlier and then ends. So an issuance WRITES the user row
(`users.credentials_changed_at`, a real field: when the set of ways in last changed) and a revocation writes it too;
with both sides writing the row's `version`, a revocation and an issuance conflict in either order and the loser
re-reads. A flow that merely relies on a row staying as it is (the acting admin, the admins left standing, the settings
row a cap was read from) keeps a check.

### Deletes — the confirmation step

A delete is two calls of the same flow (`controllers/deletion.ts`'s `previewOrDelete`, ADR-040 §8). The flow gathers
the record and what goes with it, then:

- **Without a confirmation** it returns `persist: []` and the preview as its response: `wouldDelete`, plus a
  confirmation sealed by `Deps.confirmations` (the shell's HMAC over the claims and the caller, keyed by
  `settings.confirmation_key`) and its `expiresAt`. Nothing is written, so the runner applies nothing.
- **With one**, `Deps.confirmations.open` reads it and the pure `logic/deletion.ts`'s `verifyConfirmation` decides
  against the subject the flow just read (target, id, version, digest of `wouldDelete` and of `boundUnshown`) and the clock: invalid
  (unreadable or another caller), other record, expired, changed — each a `ConfirmationError` whose `Remedy` is the
  same operation, to preview again. Verified, the flow's own removal runs with `persistence.check` of the record's
  version listed first, so an edit that lands between this read and the commit conflicts, the engine re-runs the
  flow, and the re-run sees the new version and refuses as `record_changed`.

What goes with the record (a tag's links, a card's bills and transactions, a category's merchant rules) is read at
the confirm call itself and bound through the digest as the preview shows it (counts, for those three), so a change
in how much goes with it before that read refuses, while a same-count swap does not (an asset's prices are the
exception: their `asOf`s are bound unshown, so a swap refuses and a revision does not). Between that read and the
commit the conflict set is the record's own row (its check, and its version-guarded remove) plus every other row the
batch names with its version: for example a card's bills and transactions, an asset's prices, or the account an
investment event is on. A flow that removes or changes other rows names each one that way. Deleting one asset price
also checks the latest of the asset's other prices (its fallback when it is the current one, else the current
price), since the preview's `isCurrent` and `becomesCurrent` rest on that row. Rows the database removes by itself
(a tag's links, a category's merchant rules) are not in the set. A preview reads its parts one after another, so
under concurrent writes its counts can briefly disagree with each other; the confirm call reads them again and
refuses on any difference, so it never removes more than the person saw. The confirmation names no caller: its MAC
does, so a value replayed by another token, grant or session never verifies.
The edges render the preview as a normal MCP result and as REST `428 Precondition Required`.

### Scoped appliers (ADR-033 §5)

Every applier of an owned entity is built for one user — `ownedTableApplier(table, userId)` (`diplomat/db/effects.ts`),
exported by each repo as `xApplier(userId)`. Appliers still decide nothing and read nothing about the domain; what the
scope adds is mechanical:

- **insert** stamps `user_id` with the runner's user (a `userId` on the model is discarded — a flow cannot choose an
  owner), and an idempotent insert conflicts on `(user_id, idempotency_key)`; the surviving-row read is scoped too;
- **update / delete** add `AND user_id = :me`, and an update never rewrites `user_id`. Another user's row — and a shared
  default, whose `user_id` is NULL — does not match, so the write fails exactly like a stale version
  (`VersionConflict`, three attempts, then `conflict`);
- hand-written appliers follow the same rule (`transactionTagApplier` is the one deliberate exception to "appliers read nothing": its two ownership SELECTs run inside the batch's transaction, because a link table has no owner column of its own to confine a write by): `userSettingsApplier` (keyed by `user_id`, no `id`),
  `merchantCategoryApplier` (writes only the user's `history` edge, conflicting only among their own edges),
  `transactionTagApplier` (the transaction and every tag must be the user's, else a no-op `applied: false`);
- reference data with no owner (`merchantApplier`, `currencyRateApplier`) is registered as it is.

The friendly refusals (`"default categories can't be changed"`) are the controllers', before any effect; the appliers are
the second line. `test/integration/tenancy/scoped-writes.test.ts` pins it.

### Appliers — the mechanical write

- **The invariant (ADR-023): an applier decides nothing and performs no reads at all.** Every value it persists
  was chosen by the core; every entity it touches was named by the core. Grep-able proxy: **an applier writes
  exactly one table** (the proxy is not the rule — a single-table applier could still smuggle in a decision or a
  read). All registered appliers satisfy it.
- **`versionedTableApplier(table, { readBack? })`** (`diplomat/db/effects.ts`) builds a complete `EntityApplier`
  from a drizzle table for any `id`+`version` table **that is not tenant-owned** (identity and instance tables, shared
  data — their flows act across users); a tenant-owned table of this shape uses `ownedTableApplier(table, userId)`
  instead, and one that lacks the shape keeps a hand-written scoped applier (§ Scoped appliers) (one `TableContext` — table, key column, owner scope, `readBack` —
  built once, and four named operations over it: `insertRow`, `updateRow`, `deleteRow`, `checkRow`; `insertRow` is
  `assertKeyMatchesTable`, `rowToInsert`, `conflictTarget` and `persistedIdAfter`) — `accountApplier(userId)` is `ownedTableApplier(accounts, userId)`;
  `transactionApplier` adds a `readBack`. It writes the next version computed in application code (never a
  SQL-side `version + 1`) guarded by `WHERE id = ? AND version = ?`. Dedup is by convention: the applier uses the
  table's fixed `idempotencyKey` column when it exists (only `transactions` today): the key is merged onto the row,
  the insert conflict-targets that column, and a duplicate no-ops with `applied: false` while a generic key lookup
  (`findSurvivingRowId`) resolves the surviving row for `readBack`. A key-less insert falls back to the id-scoped
  `onConflictDoNothing` (a structural same-id guard, not idempotency). Tables outside the `id`/
  `version` convention (`merchants`, `merchant_category`, `transaction_tags`) hand-write their `EntityApplier`.
- **FK violation on a versioned `delete` → `VersionConflict`.** A row acquiring a referrer between the flow's
  read and its apply is the same "world changed" race a stale version reports; `versionedTableApplier` catches
  `isForeignKeyConstraintViolation` (`diplomat/db/sqlite-errors.ts`) and rethrows `VersionConflict` so the flow
  retries. (Rationale: ADR-021.)
- **A write that loses to `delete_asset`** retries and answers `unknown_asset` instead of a 500:
  `investmentEventApplier` and `assetPriceApplier` use `referenceViolationAsConflict` (`diplomat/db/effects.ts`, FK
  violation → `VersionConflict`), and `record_dividend` puts a version check of the asset it read first in its batch.
- **Secondary-`UNIQUE` appliers.** `billApplier` (`diplomat/db/repos/bills.ts`; a bill is created by
  upsert-on-cycle, `UNIQUE(creditCardId, month, year)`), `tagApplier` (`tags.name`), `dashboardApplier`
  (`dashboards.name`), and `budgetApplier` (`UNIQUE(category_id, currency, period, kind, start_month, end_month)`)
  are wrapped in `uniqueViolationAsConflict` (`diplomat/db/effects.ts`, which covers `insert` and `update`) so an
  `isUniqueConstraintViolation` is rethrown as `VersionConflict` and the flow retries; the retry's own domain
  check then returns the clean error (`duplicate_name`, `duplicate_budget`) or touches the winning row.
  The `update` wrap matters for a dashboard rename, a claimed or invited e-mail and a saved one. `delete` stays plain.
  `currencyRateApplier` (`UNIQUE(from_code, to_code)`) has the opposite outcome: `set_exchange_rate` is
  upsert-latest, so a concurrent first insert retries into an **update** and both callers succeed. (Rationale:
  ADR-021.)
  `assetApplier` (`UNIQUE(symbol, exchange)`) and `assetPriceApplier` (`UNIQUE(asset_id, as_of)`, Feature Design 023) are wrapped the same way (`insert` and `update`): `registerAsset` is idempotent (a concurrent first registration retries into "already registered") and `setAssetPrices` is upsert-per-instant (a concurrent first price retries into an **update**, so both callers succeed), like `currencyRateApplier`. Both are shared reference data, so they are plain `versionedTableApplier`s with no owner scope.
- **The `merchant` entity** — key-only, hand-written `merchantApplier` (insert-only, `onConflictDoNothing`).
  Every flow whose decision implies a merchant emits its own `MERCHANT_ENTITY_TAG` `Persistable` ahead of
  whatever references it, via `logic/merchant.ts`'s `withMerchant` (transaction inserts) and
  `withMerchantLearning` (learning edges) — neither `transactionApplier` nor `merchantCategoryApplier` creates a
  merchant row anymore. `merchantCategoryApplier` (`MERCHANT_CATEGORY_ENTITY_TAG`) is single-table:
  `MerchantCategoryEdge` carries `weightDelta`/`origin` (`MerchantOrigin = Extract<ClassificationMethod, 'rule' |
  'history'>`) chosen by `resolveMerchantCorrection`; the applier applies `weight: weightDelta`/`origin` on
  insert and `weight = weight + weightDelta` on conflict, never touching `origin` on the conflict path
  (ADR-023 decision 2).
- **The `transactionTag` entity** — hand-written `transactionTagApplier` (`diplomat/db/repos/transaction-tags.ts`):
  no `id`/`version`, a **set-replace** addressed by the flow's own transaction id, zero reads. The core resolves
  names → ids in `logic/tag.ts`'s `resolveTagIds` (matches `input.tags` against `deps.tags.list()`, silently
  dropping misses — leniency by decision, with a test). `controllers/resolve.ts`'s `resolveTagLinks` builds the
  `TRANSACTION_TAG_ENTITY_TAG` `Persistable`: `input.tags` omitted → `null` (no read, no `Persistable`, existing
  tags untouched); provided (even `[]`) → appended after the transaction `Persistable` (its FK needs the
  transactions row). **Duplicate-replay is a no-op**: on a duplicate idempotency key the transaction insert
  no-ops, the tag set's FK miss becomes `applied: false`, and the surviving row's tags are left alone
  (first-write-wins). Because `readBack` runs before the tag set applies, each flow overlays `resolveTagLinks`'
  matched names via `logic/tag.ts`'s `overlayResolvedTags`, gated on the **tag set's own** outcome
  (`outcomeFor(TRANSACTION_TAG_ENTITY_TAG, outcomes).applied`) — not the transaction's. (Full reasoning:
  ADR-023 decision 3 / step 3.)

- **Auth entities** (`user`, `session`, `setup_code`, `access_token`, `client_grant`, `invite`, `instance_settings`;
  `diplomat/db/repos/{users,sessions,setupCodes,accessTokens,clientGrants,invites,instanceSettings}.ts`). `sessionApplier`
  and `accessTokenApplier` are plain `versionedTableApplier`s; `userApplier` and `inviteApplier` are too, except that they are wrapped in `uniqueViolationAsConflict`, so an `insert` or `update` rethrows a unique-constraint violation as `VersionConflict` (`users.username`, and the partial index that keeps one unclaimed invite per user): two people saving one e-mail, two admins inviting the same name, or reissuing for the same user, at once — the loser's retry re-runs the flow, which then answers `username_taken` or replaces the winner's invite; `instanceSettingsApplier` is a plain `versionedTableApplier` (the `settings` singleton row is inserted by a migration, so it is only ever checked or updated). `clientGrantApplier` is wrapped in `uniqueViolationAsConflict` like the others (`insert` and `update`),
  so a unique-constraint violation is rethrown as `VersionConflict`: `user_code` is unique among PENDING grants (a partial index),
  so two requests drawing the same free code at once collide there, and the retry re-runs `startGrant`, whose
  `freshUserCode` sees the committed row and draws another code (the shape `tagApplier` uses for `tags.name`).
  `setupCodeApplier` wraps `insert` the way
  `settingsApplier` does: `setup_codes` holds ONE fixed row (`SETUP_CODE_ID`), so an id collision on insert is the
  concurrent-first-issue race — it is rethrown as `VersionConflict` and the retry updates the winner's row in place
  rather than silently no-oping (a lost insert would leave a process printing a code that was never stored).
  `claimOwner` emits only an owner `update`, a setup-code `update` (consumed) and a session `insert` — never a user
  `insert`; the CLI's `claimOwnerLocally` emits the same owner `update` (one shared `claimedOwner`) plus a consuming setup-code `update`
  only when a code is still outstanding, and no session; `resetPassword` emits the user's hash `update`, a session `delete` per
  session of that user and a `revoked_at` `update` per live access token of that user and an `expired` `update` per approved, unredeemed sign-in request, in one batch (the shared rule: `endedCredentials` in `logic/auth/revoke.ts`); `authenticate` writes nothing unless the session is stale (`SESSION_TOUCH_INTERVAL_MS`) or must be
  deleted. The token flows: `createToken` emits one `access_token` `insert` (hash + display prefix; the plaintext
  exists only in the flow's response), `revokeToken` one version-guarded `update` setting `revoked_at` (nothing when
  already revoked — idempotent), and `authenticateToken` writes nothing unless `last_used_at` is stale
  (`SESSION_TOUCH_INTERVAL_MS`); a concurrent touch loses the version race and the retry re-reads a fresh row.
  The stdio sign-in flows (ADR-034): `startGrant` emits one `client_grant` `insert` (hashes only; the device code is in the
  response); `approveGrant`/`denyGrant` one version-guarded `update` of the pending grant (approval writes the approver, scopes,
  duration and `approved_at`); `redeemGrant` emits, for an approved grant, an `access_token` `insert` (`kind: stdio`) **and** the
  grant's `redeemed` `update` in ONE batch — the version guard on that `update` is what makes the device code single-use: a
  second redeem built from the same stale read cannot commit, and the engine's retry re-reads a spent grant — plus, for an
  approved grant past its window, the `expired` `update` that settles it (terminal, written once); `pruneExpiredGrants` one
  `delete` per unredeemed grant past its window and per redeemed grant superseded by a newer approval for the same user, profile and client (never a live pending/approved one, never the newest redeemed per key); `approveGrant` writes the chosen duration clamped to `settings.max_sign_in_duration`.
  The user-management flows (`controllers/auth/users.ts`): `inviteUser` emits a user `insert` (no password) and its invite `insert`; `claimInvite` the user `update` (password, first login), the invite `update` (`used_at`) and a session `insert`, in ONE batch — the version guard on the invite makes it single-use; `reissueInvite` emits the previous unclaimed invite's `delete`, the new invite's `insert` (in that order, the partial unique index would otherwise refuse the insert) and, for a claimed user, the `update` clearing the password and `endingCredentials` (a session `delete` and a `revoked_at` `update` per live token, personal access tokens and stdio sign-ins alike); `disableUser` the user's `disabled_at` `update` plus the same `endingCredentials` — every credential ends in the SAME batch that disables, so no instant exists in which the user is disabled but a credential works; `disable`, `reissue` and `resetPassword` also expire the user's approved-but-unredeemed `client_grant`s (`UserPlan.expiredGrants`), so a request approved earlier cannot mint a sign-in after an enable or a re-claim; an unclaimed reissue writes the target row (`credentials_changed_at`, so a racing claim or revocation conflicts); `createToken`, `approveGrant` and `redeemGrant` write the acting/approving user's row the same way, so a disable or reset racing an issuance conflicts and retries — into a refusal, or into a revocation that includes the new credential; `enableUser` only the `disabled_at` `update`. Every one of these also checks the admitted acting admin's row (`Admitted.acting`, or `UserPlan.checks`), `redeemGrant` also checks the instance settings row it read the cap from, so a cap lowered meanwhile conflicts and the retry applies it, and `approveGrant` writes the approving user's row and checks the session it was asked through (`createToken` does too, taking the `Principal` rather than a bare user id; every user-management flow does the same for the admin's session: `admit` re-reads it each attempt and each batch carries its check) (the `Principal` carries `sessionId`; every attempt re-reads that session, so a retry after a password reset that deleted it is refused), so a change to the author of a request that lands between its authorization and its commit conflicts and the retry is refused. **Checks:** an action that takes an active admin away (a disable, a demote, a reissue of a claimed admin) also emits a `check` of every admin it leaves standing (`logic/auth/user-plans.ts`) — the guard read "another admin stands", and checking that admin puts its `version` in the batch, so two such actions racing from the same stale read conflict instead of both committing; the engine re-runs the loser, whose fresh read refuses it. `setSignInCap` emits one version-guarded `instance_settings` `update` after the actor's check; `login`/`claimOwner` also `update` the user's `last_login_at`.

### Outcomes and responses

- **`PersistOutcome`** is the package's per-`Persistable` report (`applied`, `read`, `entity` — see its
  architecture doc). A `FlowOutcome.response` is normally the plain core-derived value; an idempotency-aware flow
  instead returns a **pure, sync** function of `PersistOutcome[]` (`response` never performs I/O — rule 1). First
  users: `add_account_expense`/`add_account_income`/`create_transfer`'s `created` flag; bulk import reuses the
  same contract per item. Response-shaping helpers live in `logic/transaction.ts` (`viewFromOutcome`;
  `buildUpsertResult` → `UpsertTransactionResult` / `ClassifiedUpsertResult`), `purry`'d so that e.g.
  `buildUpsertResult(classification, locale)` **is** the `(outcomes) => T` a flow assigns directly.
- **Outcomes are addressed by entity tag, never by batch position** (ADR-023): `logic/persistence.ts`'s
  `outcomeFor(tag, outcomes)` (asserting exactly one match) — needed because a merchant insert is *prepended*
  ahead of the transaction that FKs it. Exception: `applyDueRecurring` slices `outcomes`
  positionally (`R.zip`), safe because nothing is ever prepended ahead of its transaction inserts.
- **Idempotency key placement** (ADR-023 decision 4, ADR-029). The key rides the `insert` `Persistable`'s own
  optional `idempotencyKey` — envelope metadata, never a field of the domain model (`TransactionSchema` doesn't
  carry it). `logic/persistence.ts`'s `insert` builder and every flow that mints one
  (`add_account_expense`/`add_account_income`/`add_card_purchase`/`create_transfer`, `pay_bill`'s transfer,
  `apply_due_recurring`, and bulk-import lines reusing the single-line flows) set it alongside `model`.
  Read-first-dedup entities (dashboards, settings) carry none. A table that physically has the `idempotencyKey`
  column is a promise every insert into it keeps: `versionedTableApplier.insert` rejects a keyless insert (and a
  keyed insert into a table without the column) up front rather than surfacing an opaque `NOT NULL` violation.
- **The `readBack` deviation** (ADR-023 decision 4; the `ReadBack` type is the package's). An entity may register
  a post-write projection — `transactions` reads the display-joined view via `fetchTx` — landing on
  `PersistOutcome.read`. This is a projection read executed **inside the engine's unit of work**, **capped at one
  hook**, and is *not* sanctioned by FC/IS (rule 6 permits an outcome-dependent response, not an in-engine
  read) — recorded here as the project's deliberate deviation. A second such hook is the signal to switch to ADR-023 option D (the core builds the full
  response itself). `investment_event` registers a second hook, `readBack: async (_tx, id) => id`, which performs **no read**:
  it only hands the persisted id (the surviving row's id after an idempotent duplicate) to the outcome, so
  `open_position`'s response can name the stored event; it is the id-echo form of the hook, not a projection.

### Per-flow notes

- **Simple CRUD.** `update_account`/`delete_account` reuse `accountApplier` (just a version-carrying read,
  `accountsRepo.findRawById`). `categoryApplier` (shared by category and sub-category, one `CATEGORY_ENTITY_TAG`)
  and `recurringRuleApplier` are plain `versionedTableApplier`. `deleteTag`/`deleteAccountTransaction`/
  `deleteDashboard` are idempotent-by-design: a missing id (or, for `deleteDashboard`, name — resolved to an id
  via `findRefByName`) returns `{ deleted: false }` on an empty `persist` batch, no write. `renameDashboard`
  is a version-guarded rewrite of the whole row under a new `name`, same `id` — its own `duplicate_name`
  pre-check is the fast path, but it's the first flow whose `update` changes `dashboards.name` to a value it
  doesn't already hold, so `dashboardApplier.update` also wraps `isUniqueConstraintViolation` into
  `VersionConflict` (the same treatment `insert` already had), and the retry's own pre-check is what turns
  that into a clean `duplicate_name` rather than an uncaught exception. A same-name rename is a no-op (empty
  `persist`), skipping the guard entirely — renaming something to what it's already called can't collide.
- **Holdings** (`controllers/investment/*`, Feature Design 023 steps 1 and 2). `registerAsset` (idempotent on symbol + exchange: an `insert`, or a version-guarded rename `update`, or nothing) and `setAssetPrice` (one flow per item; the bulk tool runs them through `runEffectsSequence`, partial success like `set_exchange_rates`: an `insert` at a new instant, an `update` of the row at the same instant) emit shared `asset`/`asset_price` entities. `openPosition` reads the stored account ONCE (`findRawById`, with its version) and plans from that single snapshot — the investment-type check, `cash_before_holdings` and the write all use it — then emits a **two-entity batch**, `[account update, investment_event insert]` (the account's `initialBalance` = the cash that remains and, the first time it changes, `cash_before_holdings` = the balance replaced — always a version-guarded update, even when the cash stays, so a concurrent change to the account, including a sibling opening or a deletion, conflicts and the flow retries; the event second, since it references the account), so the old static balance and the holding are never both counted and a failure of either rolls back both; the handler adapts it with `investmentAdapters.outcomeToDb`, which applies the account and the event adapters in order. The event is an owned, idempotent insert: `ownedTableApplier(investmentEvents, userId)` takes the key from the envelope (`logic/investment/idempotency.ts`'s `deriveKey`, ADR-029: account, asset, type, date, quantity and the unit cost rounded to the asset currency's decimals — never a model field) and dedups on `(user_id, idempotency_key)`. The same opening recorded again is safe by design (ADR-029): `plan` recognizes a request whose derived key equals the stored opening's and answers it with an empty batch, the stored event's id and `created: false` (a sequential repeat, and the retry of a concurrent twin that lost the partial unique index race); otherwise the response is a function of the insert's outcome (`opening.resolveResponse`: the persisted id, `created` = `applied`). The decision is `logic/investment/opening.ts`'s `plan` (pure: investment account, no earlier opening, cost from the call, or the latest price split-adjusted to the opening's unit basis (`costQuote`, from the asset's events the gather read, so a replay recognizes the same cost) with a warning, or a refusal). `updateInvestmentEvent` is a version-guarded rewrite that also writes the accounts it touches (empty `persist` when nothing changes); `deleteInvestmentEvent` is idempotent-by-design like `deleteTag` (`{ deleted: false }` on an empty batch). `deleteInvestmentEvent` of any event is the mirror batch, `[account update, the cash accounts' version bumps, event remove]`: it reads the account FIRST and the account's other events after (so a sibling opened in between conflicts on the version) and the update restores `initialBalance = cash_before_holdings` and clears it only when no other investment event remains (`logic/investment/conversion.ts`'s `afterDeletion`); it always writes the account, so two flows touching one account's holdings always conflict. `investmentEventApplier(userId)` wraps `insert` like the other secondary-`UNIQUE` appliers: a violation of the partial `UNIQUE(user_id, account_id, asset_id) WHERE type = 'opening'` (two concurrent openings of one position) is rethrown as `VersionConflict`, and the retry's own `opening.plan` pre-check answers the ordinary `openingExists` error. No flow writes a position: it is derived on read.
- **Asset edits and deletes** (`controllers/investment/assets.ts`). `updateRegistered` is one version-guarded `update` of the shared asset (nothing when the edit changes nothing); a symbol and exchange taken by a concurrent write is a unique violation, rethrown as `VersionConflict`, and the re-run's own `findByKey` answers `duplicate_name`. `deleteWithPrices` and `deletePrice` go through `previewOrDelete`. The asset's batch is `[price removes…, asset remove]` (each with the version read), so a price, an event or a dividend added after the read trips the foreign key, which is a conflict and a re-run: a new price changes the preview (`record_changed`), a new event or dividend of the caller's answers `in_use`. An asset another user holds trips the foreign key every time, so the whole batch rolls back and the flow ends as `conflict`; the caller's repos never read the other user's rows.
- **Trades and dividends** (`controllers/investment/{trades,dividends}.ts`, Feature Design 023 step 2). `buyAsset`, `sellAsset` and `recordSplit` follow the opening's shape: gather (the investment account's and the cash account's stored snapshots with their versions, which are also the facts the rules decide from, the asset, the position's events and the stored event of the derived key, `findByIdempotencyKey`), decide (`logic/investment/trades.ts`'s `decide`: the rules — investment account, cash account owned and in the asset's currency, no no-op split — then the pure timeline fold, which refuses a negative position with the date and shortfall, or recognizes a replay (a split's key hashes the gcd-reduced ratio, so an equivalent ratio on the same day is one) and answers the stored event), persist `[investment account update (`accountWrites` in `logic/investment/events.ts`: a version bump, nothing else), cash account update when it is another account, investment_event insert]`. The account writes are what make two concurrent sells on one account conflict: the loser retries, re-reads the events, and is refused by the fold. A replay writes nothing but carries a version check on the investment account (`replayChecks`): its answer was read in pieces, and a write of the original in between bumps that version, so the flow re-runs with consistent reads. The opening's replay carries the same check. The cash leg is not a row: it is derived from the event's `cash_account_id`, quantity, price and fees by the balance flow (the investments repo's `tradesSettlingOn` plus the pure `logic/investment/legs.ts`, dated), so no second write exists to fail. `updateInvestmentEvent` re-runs the same rules and timeline over the edited event set and persists `[account updates (investment and every cash account involved), event update]`. An edit keeps the event's stored idempotency key, like every edit of an insert-keyed row (the persistence contract carries a key on insert only); `deleteInvestmentEvent` re-folds the remaining events and refuses a deletion that would leave a later sell short. `recordDividend` is `addAccountIncome` with the asset on the transaction (`refs.assetId`, and the asset in the key's counterparty slot), so it is an ordinary idempotent income insert emitting a `transaction` entity; its description and category default in `logic/investment/dividends.ts`. `updateAccountTransaction` re-applies the cash-account rule when it moves a dividend to another account.
- **Budgets** (`controllers/budgets.ts`, Feature Designs 015 and 030). `createBudget` resolves the target by name or id
  (`resolveCategoryRef`/`resolveSubCategoryRef`, `controllers/resolve.ts` — the same resolvers transactions
  resolve through), guards it is expense-eligible, reads every budget of that target, currency and period with its
  version (`budgetsRepo.listByTarget`) and hands the month and those siblings to the pure `planCreate`
  (`logic/budget.ts`): an `insert`, plus an `update` ending each running ongoing budget the month before, or
  `duplicate_budget`. `updateBudget` reads the budget only to learn its target, then decides from the one read of that
  target's budgets (the budget itself included), and `planUpdate` applies the new months, then the limit: a
  version-guarded `update`, or an `update` ending the budget plus an `insert` carrying the new limit; a patch that
  changes nothing persists nothing. In both, the siblings the decision rested on and the batch does not write are listed
  first as `check`s; two creates of one budget meet at the unique index, and the re-run answers `duplicate_budget`.
  `deleteBudget` removes one row behind its preview and is idempotent like `deleteTag`.
- **Cascades live in the schema or the domain, never the applier.** `merchant_category.category_id` and
  `transaction_tags.transaction_id` are `ON DELETE CASCADE` in the schema (association rows with no independent
  meaning once their owner is gone). The credit-card cascade is a **domain decision**: `deleteCreditCard`
  (`controllers/credit-card/credit-card.ts`) reads every correlated bill and transaction (`billsRepo.findAllByCard`,
  `transactionsRepo.findAllCorrelatedToCard` — the `correlatedToCard` predicate lives in the transactions repo,
  reused by `creditCardsRepo.countCorrelated`) and emits their `Persistable`s in FK-safe order:
  `[...transaction removals, ...bill removals, remove creditCard, remove account]`. Every payment transfer of every bill
  is among the correlated transactions (it pays into the card's account), so nothing needs clearing first: a bill row
  no longer points at its payment. `createCreditCard` is the mirror two-entity insert `[account, creditCard]`.
  (History — why the applier no longer cascades: ADR-021 / ADR-023.)
- **`updateCreditCard`** (`controllers/credit-card/credit-card.ts`, Feature Design 014 phase C, mirrors
  `updateAccount`) — a rename (`newName`) is a two-entity `update` batch, `[account, creditCard]` (same order as
  `createCreditCard`'s insert): the card's internal account is re-read via `accountsRepo.findRawById` and re-emitted
  under `Card: {newName}`, alongside the card's own version-guarded update. A non-rename update (`limit`/
  `closingDay`/`dueDay`/`paymentAccount` only) emits just the card update; an update that changes nothing emits an
  empty `persist` (`R.isDeepEqual` against the freshly-read entity, same idiom as `updateAccount`). The
  account-name-availability guard only runs for a genuine (more-than-case-only) rename — `logic/credit-card.ts`'s
  `isCardRename` type-predicate decides this the same way `updateAccount` already does for the card's own name —
  because a case-only rename's target internal-account name always case-insensitively matches the account's
  *own* current name, and would otherwise self-collide against itself in `findByName`.
- **`payBill`/`revertBillPayment`** (`controllers/credit-card/bill.ts`, Feature Design 025) — plain `response` (both mint and read
  everything the response needs before building the batch). `loadBillContext` reads the bill's version first (`findByCycle`), then the bill with its transactions (`get`), so a payment landing in between conflicts instead of passing the amount guard on stale data;
  the pure `logic/bill.ts` derives the payments and the settlement from them. `payBill` = `[transfer insert, bill update]`:
  the transfer carries the chosen `amount` and its derived key, and the bill is **always written** — `status: paid` when the
  payment brings `remaining` to 0, otherwise unchanged — because the bill's derived state (`paidAmount`) changes with every
  payment and the update's version guard is what makes two concurrent payments conflict, so the loser re-reads and
  cannot overpay (a `persistence.check` would not: it bumps nothing, so two payments checking one version both pass,
  the same reason a card purchase touches its bill). A call whose derived key is already among the bill's payments
  answers the settled bill with an empty batch (checked before the amount guard, so a repeat is a no-op even when
  it would now exceed `remaining`); a non-positive `remaining` on an unpaid bill is just `[bill update to paid]`.
  `revertBillPayment` = `[bill update, transfer remove]` for the chosen payment (version read off the bill's own
  transactions), the update flipping `paid → closed`. `guardTotalCoversPaid` is the same read for the card-transaction
  flows: a purchase refund, an edit or a delete is refused when the bill's new total would fall below `paidAmount`.
  `BillsRepo` is read-only like every repo.
- **`confirmTransaction`** (`controllers/transaction/core.ts`, Feature Design 014 phase B) now routes an edit
  (`amount`/`date`) plus the status flip through a single version-guarded `update`, instead of hand-rebuilding the
  entity with only `status` overridden. It stays a thin core flow, not a delegation to
  `updateAccountTransaction`/`updateCardTransaction` — this module must never import the aggregates (dependency
  table), so their guards (`assertAccountOwnedLegs`, `guardTransferMutability`, the bill-payment block) are
  unreachable from here. Immutability is enforced directly instead, via the core-visible `isTransfer`
  (`logic/transaction.ts`, `type === 'transfer'`, ADR-002): an edit is rejected when the transaction is a
  transfer or bill-payment (`transactionErrors.confirmEditNotAllowedForTransfer`) or when it changes the `amount` of a
  transaction on a bill (`confirmBilledAmountNotAllowed`: the core cannot apply the bill rules, so the card update does; an amount equal to the stored one is accepted),
  but a plain status-only
  confirm of one still goes through — this is marginally stricter than `update_account_transaction` (which
  permits editing a *regular* transfer's amount), a deliberate trade documented in the design rather than a gap.
  The future-date guard (`transactionErrors.cannotConfirmFutureDated`, invariant 20 in `docs/architecture.md`)
  resolves `date` as `input.date ?? existing.date` and applies unconditionally — so a plain confirm (no edit at
  all) of a transaction whose *existing* date already sits in the future is rejected too, not only an explicit
  future `date` edit. `entityFromExisting` (`logic/transaction.ts`) is the `RawTransactionView` →
  `TransactionEntity` field mapping confirm already inlined before this phase, extracted as a pure logic
  function — not a controller-local helper, since it's a plain data transform with no I/O — so the
  `amount`/`date`/`status` overrides on top of it read as the diff they are.
- **Recurring** (Feature Design 017 adds the merchant). `createRecurring` resolves `merchantKey`: an explicit
  `merchant` (normalized, stored as-is — no candidate lookup, since the user is naming it directly); otherwise the
  same name a transaction gets (`logic/recurring.ts`'s `ruleMerchantKey` → `logic/merchant.ts`'s `nameOf` over
  `deps.merchants.matchCandidates(normalizedDescription)`): the longest matching built-in brand, else the
  normalized `description` (empty-string guarded). Either way the key is emitted via `withMerchant` — a
  `MERCHANT_ENTITY_TAG` insert *prepended* ahead of the rule insert (rule 5, composition), same pattern transactions
  use. `applyDueRecurring` reads every due rule, computes each rule's occurrences
  (bounded `MAX_RECURRING_OCCURRENCES_PER_RUN = 36`) and `nextDue` in the domain, and emits **one atomic batch** —
  every occurrence (`TRANSACTION_ENTITY_TAG` insert, `refs.merchantKey` copied straight from the rule — the
  `merchants` row already exists from rule creation, so materialization emits no merchant `Persistable` of its
  own, preserving the positional-`R.zip` exception above) plus each rule's version-guarded `advance` — retried
  whole on any conflict, safe because `rec-<ruleId>-<date>` idempotency keys make re-materialization a no-op. A
  deliberate atomicity granularity, in contrast to bulk import.
- **Bulk import** (ADR-022) — a **sequence of independent units** (partial success): one bad or conflicting line
  must not roll back the rest. `import_card_statement`/`import_account_statement` default each line via `bulk.ts`
  and return a `StatementImportPlan` (lines + a `flowFor` binding each line to the aggregate's own single-line
  flow — `addCardPurchase`, or `addAccountExpense`/`addAccountIncome` by the line's `type` — unchanged); the
  handler runs it through `runEffectsSequence` and shapes the `SequenceOutcome[]` into `BulkResult` (`bulk.ts`'s
  `buildBulkResult`; `needs_review` from each line's own classification confidence). No within-batch cycle dedup —
  line *i+1* reads the bill line *i* just committed.
- **No more batch-level currency pre-resolution** (superseded by ADR-029 Phase 2b — was ADR-026 Phase 1b).
  `importCardStatement`/`importAccountStatement` used to resolve the account/card ref and `deps.currencies.list()`
  once for the whole batch purely to round each line's idempotency key to the right precision. Now that the key
  is derived inside `addCardPurchase`/`addAccountExpense`/`addAccountIncome` themselves (each `flowFor` line just
  calls those same single-line flows), each line resolves its own real card/account, currency, and decimals
  independently — no pre-plan step, and the batch-level `CurrencyCode.enum.USD` fallback (and the known gap it
  had: an unattached statement's per-item currency override wasn't consulted for it) is gone along with it. An
  unattached statement's per-item `currency` now correctly drives that line's own decimals rounding.
- **Merchant key is always stored, matched or not** (`logic/transaction.ts`'s `planNewTransaction`, so card
  purchases and account movements alike): the key is `logic/merchant.ts`'s `nameOf(description, matches)` (a
  built-in brand, else the normalized description, absent when nothing is left), whether the category was matched
  or chosen, so a later category correction (`resolveMerchantCorrection`) has that shop to attach to. The matches
  are therefore read for every new transaction; with no category chosen, `logic/classify.ts`'s
  `pickClassification` ranks them: what was learned for that merchant, then the longest key, a learned edge over
  a built-in one, weight, and the key. On an expense, an income-only category comes last; an income, refunds
  included, uses the order as is (which edges count: `docs/architecture.md` Invariant 5). The key plays no
  part in the idempotency key. Missing merchants are filled and the ones PATTY named itself are repaired at startup
  (`diplomat/db/merchant-repair.ts`), outside the effect runner: it bumps `version`, so an edit in flight
  conflicts and retries, and it teaches nothing. It appends its own `change_events` rows in the same transaction.
- **Plan functions — the decide step** (function-shape series). The flows that build a transaction share their
  decision in `logic/`, so a controller only gathers and persists: `logic/transaction.ts`'s `planNewTransaction`
  (`addAccountExpense`/`addAccountIncome` via `planAccountMovement`, `addCardPurchase` via `planCardPurchase`: status
  by date, classification, entity, idempotency key) and `mergePatch` (`updateAccountTransaction`/
  `updateCardTransaction`: the patch laid over `existing`, with the account or bill the aggregate decided on);
  `logic/account.ts`'s `planTransfer` (`createTransfer`) and `mergeAccountPatch`/`guardPinnedFields`
  (`updateAccount`); `logic/bill.ts`'s `planBillPayment` (`payBill`: the transfer entity and its derived key).
  Persist order is the controllers' and is unchanged: `payBill` is `[transfer insert, bill update]`, a card add leads
  with its bill, and merchant learning rides the same batch via `withMerchantLearning`.
