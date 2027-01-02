# PATTY v2 — Architecture (as built)

> **This file describes the system as it IS.** Update it in the same change that alters architecture.
> Decisions + rationale: `docs/adr/`. Agent instructions: `CLAUDE.md`.
> Layer concepts: `docs/canonical/diplomatic-architecture.md` (where the layers are) and
> `docs/canonical/functional-core-imperative-shell.md` (what crosses the write-path boundary between them — ADR-021,
> mandatory reading alongside the Diplomat doc for any write-flow change).
> Write-path mechanics: `docs/write-path.md`. Browser `/ui` surface: `docs/ui.md`. Operator guide to authentication: `docs/auth.md`. Running from source: `docs/setup.md`.

## Stack

TypeScript (ESM, Node 22) · Fastify 5 · zod 4 · neverthrow · remeda · libSQL (encrypted, local-first) · Drizzle ORM.
Surfaces: **MCP (primary)** at `POST /mcp` (streamable HTTP, stateless) and REST at `/api`.

## Diplomat layers

```
diplomat/http (Fastify)   diplomat/mcp (tools)        ← thin edges: parse, delegate, translate
            └────────┬────────┘
              controllers/                            ← effect composition: safeTry pipelines,
            (ResultAsync<T, AppError>)                  shared resolvers (resolve.ts)
        ┌────────────┼────────────┐
   logic/ (pure)  adapters/   diplomat/db (SQL/Drizzle) ← logic: no I/O ever; db: parameterized only
            models/ (zod = single source of truth)
            @rfc0/effect-runner (external package: effect engine + data contract; diplomat/db is its SQLite adapter)
```

FP stack (ADR-001, ADR-003): zod = schemas/decoding · neverthrow = fallible control flow (`safeTry` + `guard`/`okOr`) · remeda = data reshaping in logic/adapters. One concern per library.

## Diplomat alignment in this project

This section records how PATTY applies Diplomat core concepts in the current codebase.
If any generic concept is ambiguous, this file is the source of truth for implementation choices.

1. Schema stack: zod 4 (`zod ^4.6.6`, imported from `'zod'`; no `zod/v3` subpath, ADR-037) is the schema system used for models and boundary decoding. Style: custom messages go in the `error` option (never `message`, `required_error`, `invalid_type_error` or `errorMap`); `ZodError.issues` (never `.errors`); `z.strictObject` / `z.looseObject` (never `.strict()` / `.passthrough()`, except `parseBody` and `jsonBody` in `diplomat/http`, which close a route's existing body schema without losing its refinements); `.extend` (never `.merge`); `z.url()` / `z.iso.datetime()` (never `z.string().url()` / `.datetime()`); generics are `ZodType<Output, Input>` (no `ZodTypeDef`, no `ZodTypeAny`); a transform that reports an issue pushes to `context.issues`. `.default()` applies to the output and skips the inner schema (`.prefault()` keeps the zod 3 behavior): every default here is already in its output form, so it is `.default()`, pinned by `test/unit/wire/in/defaults.test.ts` — and a `.default()` inside `.partial()` would now apply, so an update schema restates the field as plainly optional (`UpdateAccountSchema.initialBalance`). zod 4's built-in messages follow zod 4 (the contract is the list of issues, not zod's phrasing); a message shown to a person that must stay specific is the schema's own `error` (`pathOption`, `flagValueError` in `wire/in/cli.ts`). MCP tool arguments are registered as `z.strictObject` (`diplomat/mcp/register.ts`): an unknown argument is refused (§ Boundary schemas and adapter naming). CI fails on a high or critical advisory in what the package installs (`npm audit --omit=dev --audit-level=high`).
2. Controller dependency style: controllers orchestrate through injected deps interfaces (`controllers/deps.ts`) and must not import `diplomat/` modules directly. **Documented exception**: `import type` of repo contracts from `diplomat/db/repos` is allowed (type-only imports erase at runtime; the contracts live next to their implementations until a dedicated ports module is warranted).
3. Diplomat role: `diplomat/http` and `diplomat/mcp` remain thin edges (parse/delegate/translate), while side effects are composed in controllers via deps. **PATTY restriction**: unlike the generic Diplomat pattern, controllers here must NOT import `diplomat/` modules — they interact exclusively through injected deps interfaces (`controllers/deps.ts`). The generic dependency table in `docs/canonical/diplomatic-architecture.md` lists `diplomat.*` as a valid controller dependency; that does not apply here.
4. Adaptation boundaries: adapters are pure translators for all boundary crossings, not only db. They convert `wire/in -> model`, `model -> wire/out`, and `model <-> wire/db`.
5. Persistence adaptation: controllers hand repos **domain drafts** (models — e.g. `TransactionDraft` with nested `classification`); `diplomat/db` may use adapters internally to flatten model→db and decode db→model. Controllers never build db-wire shapes and never call adapters.
6. Edge flow contract: `diplomat/http`, `diplomat/mcp`, and other diplomats adapt external payloads with wire schemas + adapters before calling controllers, then adapt controller results back to wire/out.
7. **Read-side cross-aggregate correlation lives in controllers, not repos (ADR-028).** A repo queries only its own aggregate's table, including aggregations over that aggregate's own dimensions (ADR-011 still governs how the SQL itself is composed) — it never `JOIN`s another aggregate's table to correlate or measure it. A repo may still `LEFT JOIN` a reference table purely to fetch a label (e.g. a category's `name`/`names` for display) — the test is whether the repo is encoding another aggregate's business rule or matching two aggregates' rows (governed, move to the controller) versus merely resolving a foreign key's display label (acceptable). When two aggregates' data must be correlated, each repo returns its own read and the **controller** fetches both, handing them to **`logic/`** to correlate and shape the response — the matching rule is pure, unit-testable domain code, not SQL. Transaction "what counts" predicates (effective/pending/committed/expense/non-transfer) are single-sourced as named composable fragments (`diplomat/db/queries/tx-predicates.ts`) rather than re-authored as raw SQL per repo. **Query-composition helpers live in `diplomat/db/queries/`** (`tx-predicates.ts`, `filters.ts`, `transaction-select.ts`, `aggregate-whitelist.ts`, `fts.ts`) — the one place to audit what SQL-shaping machinery exists outside `repos/`'s own per-aggregate queries, distinct from `diplomat/db`'s infra plumbing (`driver.ts`, `effects.ts`, `schema.ts`, …). This groups the *shared* composition helpers; it does not by itself capture every raw join/WHERE still authored inline inside a `repos/*.ts` file — auditing that inline SQL is a separate, ongoing exercise.

### Dependency direction (enforced)

| Namespace | Can depend on |
| --- | --- |
| `controllers/` | `logic/`, `models/`, `common/`, `@rfc0/effect-runner` (the `Persistable`/`FlowOutcome` data contract), injected deps interfaces |
| `logic/` | `logic/`, `models/`, `node:path` (string-only joins: `logic/export-destination.ts`; `logic/service/units.ts` with explicit `posix`/`win32`), `common/net.ts` (pure host/origin string helpers — `isLoopbackHost`, `hostnameOfHostHeader`, `LOOPBACK_HOST`; no I/O — used by `logic/auth/origin.ts`'s `isLoopbackRequest`, `logic/hosting.ts`'s arrival check and `logic/service/units.ts`'s unit environment), `@rfc0/effect-runner` (the `Persistable`/`PersistOutcome`/`FlowOutcome` data contract — `logic/persistence.ts`'s builders), `node:crypto`'s `createHash` (deterministic sha256 only: `logic/idempotency.ts`'s `keyOf`, which `logic/deletion.ts`'s digest reuses) only |
| `models/` | zod/schema helpers, `models/error.ts` (shared error primitives), `@rfc0/effect-runner` (`withPersistenceMeta` — the version-token nucleus). Each model defines its own error union and payload builders (ADR-012); models never import the composed `AppError`. |
| `@rfc0/effect-runner` (external, MIT, npmjs.com — own repo) | The effect engine and its data contract; its public API is semver-governed and PATTY imports only that. No database driver, ever; it knows nothing of PATTY. Behavior is documented in the package. |
| `models/credit-card.ts` | Same base `models/` rule, **plus** it may depend on `models/transaction.ts` (ADR-016: the aggregate model may depend on the core model, never the reverse) — `AddCardPurchaseSchema`/`UpdateCardTransactionSchema` `.extend` the core's minimal `CreateTransactionSchema`/`UpdateTransactionSchema` (ADR-019 step 1) with credit-card-only vocabulary the core no longer carries at all: `AddCardPurchaseSchema` adds `card` (required) plus `billMonth`/`billYear`; `UpdateCardTransactionSchema` adds `billMonth`/`billYear` (bill reassignment — there is no `card` field on update, a transaction's card can't change) plus `account`, kept reachable only so `cardErrors.accountChangeRejectedForCard` can fire (see invariant #18). Same for the errors: `cardErrors.paidBillImmutable`/`cardErrors.accountChangeRejectedForCard` are raised exclusively by the credit-card aggregate (`controllers/credit-card/transaction.ts`), never the core, so their payloads live here — and, since ADR-019 step 1, so do `cardErrors.billPeriodIncomplete`/`cardErrors.billAssignmentRequiresCard` (moved from `models/transaction.ts`'s `transactionErrors`, where the core used to raise them itself before the minimal-core change removed the fields that made that necessary). This mirrors the controller-layer arrow at the schema/error-vocabulary layer: hosting an aggregate-exclusive schema or error inside the "core" model file would be the same bounded-context leak the ADR exists to prevent, even without a literal import cycle — the test is not "is this ValidationError-shaped" (both sides are) but "who is the only caller." |
| `models/investment/{core,asset}.ts` | Same base `models/` rule; `core.ts` imports `asset.ts`, `DISCRIMINATOR_DESCRIPTION` from `models/transaction.ts`, and type-imports `models/account.ts`. |
| `controllers/investment/*`, `controllers/valuation.ts` | Same base `controllers/` rule; `controllers/account/account.ts` may import `controllers/investment/portfolio.ts` and `controllers/valuation.ts`. `logic/investment/*` imports `logic/{account,balance,currency-rate,money,resolve,bulk-item,staleness,timestamp,idempotency,persistence}.ts` and `models/` only. `controllers/investment/dividends.ts` may import `controllers/account/transaction.ts` (a dividend is an account income). `controllers/account/account.ts` may also import `logic/investment/legs.ts` (a balance counts the legs of the trades settling on the account, `movementsOf`), and `controllers/investment/events.ts` may import `controllers/account/account.ts`'s `movementsOf` (the opening reads the same cash movements). A controller file holds flow handlers. Documented exception: `movementsOf` (`controllers/account/account.ts`) and `valueHoldings` (`controllers/investment/portfolio.ts`) are gathers shared with another flow and stay beside the flow that owns them; in the investment and account flows every other shared gather lives today in `controllers/resolve.ts` (the transaction core's `resolveCategorySelection` and `resolveUpdateCategory`, shared by the account and card update flows, are the ADR-016 aggregate-core gathers). Account writes and the event-to-view join are pure functions in `logic/investment/events.ts`, the cash-account id rule is in `logic/investment/legs.ts`; a flow reads a stored account or asset by id inline in its own gather, `okOr(await deps.accounts.findRawById(id), notFound(...))`, and `controllers/resolve.ts` holds reference resolution plus the shared gathers (`resolveDecimals`, `matchCandidatesFor`, `resolveLegAccounts`, `resolveTagLinks`); it is frozen pending #345, and new shared steps follow the CLAUDE.md rule. `controllers/account/transaction.ts` may import `logic/investment/trades.ts` (`guardCash`) and `logic/investment/dividends.ts` (`isMoved`): a dividend moved to another account keeps the cash-account rule. |
| `models/account.ts` | Same base `models/` rule, **plus** it may depend on `models/transaction.ts` (ADR-016 step 3: same aggregate-may-depend-on-core rule as `models/credit-card.ts` above) — `AddAccountMovementSchema`/`UpdateAccountTransactionSchema` `.extend` the core's minimal `CreateTransactionSchema`/`UpdateTransactionSchema` (ADR-019 step 1) with `account`, the one field this aggregate owns (card/bill vocabulary never reaches the core at all, so there's nothing left here to omit). `accountErrors.creditPostRejected` (raised only by the account aggregate, `controllers/account/transaction.ts`) already lived here before this split, consistent with the same rule. `CreateTransferSchema` moved here at ADR-016 step 4 (from `models/transaction.ts`, which never had a `createTransfer` entry point of its own) for the same reason: a transfer request is account-context vocabulary, even though `transfer.ts` persists it via the core's `TransactionType.enum.transfer` row shape. |
| `common/errors` | `models/` (composes `AppError` as the union of per-model error types; ADR-012) |
| `adapters/` | `models/`, `wire/*`, `@rfc0/effect-runner` (`INITIAL_VERSION`/`PersistOp` — e.g. `adapters/bills.ts`'s hand-written `persistableToDb`) |
| `diplomat/*` | `controllers/`, `adapters/`, `models/`, wire schemas, runtime clients |
| `diplomat/http`, `composition/http.ts` → `@rfc0/effect-runner`, `models/tenancy.ts` | **Type-only**: `ChangeBus<ChangeEvent>['subscribe']` (`ChangeEvent` = `{ userId, entities }`) for the SSE route's parameter; the bus is the package's `createRelayedChangeBus` over PATTY's SQLite `ChangeLogStore` (`composition/change-log.ts`, built in `composition/runtime.ts`, ADR-036) and passed in, never constructed inside `diplomat/*`. |
| `diplomat/http`, `diplomat/mcp` → `controllers/deps.ts` (`Tenancy`, `Scoped`, `scopedFor`) | The factories that turn the request's `Principal` into that user's `Deps`/`RunEffects` (ADR-033 §5). HTTP asks per request through `ScopeOf` (`openapi.ts`'s `mountRoutes` binds it to `req.principal`); MCP through `McpContext.as(extra)` (the scope guard puts the gate's principal on `extra`). Both throw without a principal — fail closed. Neither edge ever holds an unscoped repo or runner. |
| `diplomat/db/repos/*`, `diplomat/db/queries/*` | Every repo is built for one user — `xRepo(db, userId)` — and every query on an owned table filters `user_id = :me` (`queries/scope.ts`: `ownedBy`/`visibleTo`); no method gained a `userId` parameter. The factory only binds a `RepoScope` (`{ db, userId }`, `queries/scope.ts`): each query is a named module-level function over it, so the tenancy filter reads in the query itself. |
| `diplomat/db` | Same base `diplomat/*` rule, **plus** `@rfc0/effect-runner` — it is the SQLite adapter implementing the port the package's engine defines (`versionedTableApplier` builds an `EntityApplier`, including its read-only `check`; `driver.ts`'s `createTransactionRunner` implements `TransactionRunner`; `sqlite-errors.ts`'s `isSqliteBusy` implements `IsTransientContention`). Imports the package, never the reverse. `bootstrap.ts` and `merchant-repair.ts` also import `logic/merchant.ts`, for the one merchant normalization and naming rule. |
| `diplomat/db/history/` (the recorder) | The base `diplomat/db` rule, **plus** `logic/history.ts` (the pure comparison and the choice of what is worth keeping) |
| `diplomat/auth/credentials.ts` | `controllers/deps.ts` (type-only: the `AuthSecrets` shape it implements), `models/auth/token.ts` (`TOKEN_PREFIX`), `@node-rs/argon2`, `node:crypto` — the real hashing/randomness behind the injected `AuthSecrets`. Loaded lazily (`composition/auth.ts`) so a run with auth disabled never loads the native argon2 module. |
| `diplomat/auth/confirmations.ts` | `controllers/deps.ts` (type-only: the `DeleteConfirmations` port it implements), `models/deletion.ts` (the claims schema), `models/auth/principal.ts`, `node:crypto` — the HMAC that seals and opens delete confirmations for one caller; the key reaches it as a function (`diplomat/db/repos/instance-settings.ts`'s `confirmationKeyOn`, wired in `composition/runtime.ts`). |
| `diplomat/auth/setup-launcher.ts` | `controllers/deps.ts` (type-only: the `BrowserLauncher` port it implements), `models/auth/setup-launch.ts` (`LAUNCHER_STALE_AFTER_MS`), `models/export.ts` (`FILE_EXISTS_CODE`), `models/package.ts`, `node:child_process`, `node:crypto`, `node:fs`, `node:os`, `node:path`. The only place a process is spawned for the setup page, and the only place the setup code is written to disk (ADR-039). |
| `diplomat/auth/sign-in-store.ts` | `controllers/deps.ts` (type-only: the `SignInStore` port it implements), `models/auth/sign-in.ts` (`KEYCHAIN_SERVICE`), `@napi-rs/keyring` (loaded lazily, like `diplomat/db/driver.ts` loads it for the database key), wrapped exactly once (`useEntry`): `load` answers `ResultAsync<string | null, KeychainFailure>` (`models/auth/sign-in.ts`) — an unreadable keychain is an error, not "nothing saved" — while `save` answers whether it kept the secret and `clear` never fails. The only place a saved stdio sign-in touches the OS keychain. |
| `diplomat/mcp/stdio-session.ts`, `gate.ts`, `scopes.ts` | The base `diplomat/*` rule — `controllers/deps.ts` (type-only: the `SignInInterpreter` port `stdio-session.ts` is handed), `logic/auth/sign-in-flow.ts`'s `pendingOf` and `logic/auth/message.ts`'s `notSignedInMessage` (the pure decisions an edge may read), `models/auth/sign-in-flow.ts` (states, observations, presentations), `wire/in/auth.ts` (`clientInfoOf`). `stdio-session.ts` is the stdio channel's identity edge and a thin presenter: it feeds one observation at a time to the interpreter, runs the poll timer exactly while a request is open, and turns what the protocol said into a `GateOutcome`; it decides nothing, runs no effect, and imports no other `diplomat/*`. |
| `diplomat/db/version-guard.ts` | `diplomat/db/migration-journal.ts` (`lastAppliedMillis`, `readJournal` — the one module that knows both what a build ships and what a database applied; `safety-copy.ts` uses it too), `logic/migration.ts` (`isDatabaseAhead`), `models/database.ts` (the message). Read-only; `bootstrap` calls it before anything is copied, migrated or seeded. |
| `diplomat/cli/` (inbound edge) | The base `diplomat/*` rule, **plus** `models/auth/password.ts`' `PasswordSchema` (the very schema `/ui/setup` uses), `wire/out/client-config.ts` (`ServersKey`, where a client keeps its MCP servers), `wire/in/cli.ts` (the CLI's argv grammar: the commands and subcommands, their flag schemas and how many positionals each takes; also a new login's e-mail, which is `EmailSchema`'s rule with the terminal's own messages; the exit codes are `io.ts`'s, the edge's outcome translation), `models/database.ts` (`databaseAheadMessage`, which a refused `openShell` is printed with), `models/demo/core.ts` (`DemoFailureCode`, the demo's constants — `commands/demo.ts` words each refusal), `logic/export-destination.ts` / `models/export.ts` (the pure rule for where an export may be written, via `export-file.ts`), and `logic/key-import.ts` / `models/key-import.ts` / `models/encryption-key.ts` (the pure rules for what a key file holds and whether a key may be imported, via `import-file.ts`). `commands.ts` is the argv router (a thin aggregator, like `diplomat/http/routes.ts`); `commands/{auth,db,demo,key,login,service,setup,users}.ts` are the handlers — parse flags, prompt, call a controller or the injected `Shell.signIn` interpreter, print, return an exit code; `export-file.ts` resolves where an export may be written (real paths; the pure rules are `logic/export-destination.ts`'s) and `import-file.ts` what an import may read (a real file; the key file decoded by `logic/key-import.ts`; a snapshot that is not the live database, with nothing yet at `DB_PATH`); `io.ts` declares the `CliIo`/`Shell`/`Exporter`/`Importer`/`DemoShell` ports the handlers are written against (and the exit codes) and `messages.ts` the operator wording (`service-messages.ts` and `service-output.ts` the service's). `terminal.ts` is the only place that touches `node:readline` and stdin/stdout for prompting (a prompt answers a `ResultAsync<string, PromptEnded>`: Ctrl-C is `interrupted` — the handlers end with `EXIT_INTERRUPTED` — and Ctrl-D is `cancelled`, a failure with the one-line "cancelled" message, or "not now" at the sign-in offer; nothing under `diplomat/` ends the process — `process.exit` is for `main.ts` and `src/composition/`); `prompt.ts` holds the retry/confirmation rules over an injected `Terminal`, so they are tested without a pseudo-terminal. Expected-failure types live in `models/` when they cross layers (`DatabaseAhead`, `KeychainFailure`, `ClientConfigFailure`), and in the edge's own module when only that edge uses them (`terminal.ts`'s `PromptEnded`/`InvalidAnswer`); each carries a `code` from a zod enum, used via `.enum.*`. A handler imports no other `diplomat/*`: the database, the keychain and the client config files reach it through `CliIo`. |
| `controllers/service.ts` → `ServiceHost`, `ServiceStore` (`controllers/deps.ts`) | **Documented exception** to "a controller returns its writes as data": the background service's steps are operating-system and file effects (register, start and stop a unit; write the manifest), not database writes, so they cannot go through `@rfc0/effect-runner`. The controller orders them over these two effect ports and decides nothing itself: every decision (refuse an install, the state, whether npm publishes a newer version) is `logic/service/state.ts`'s. The ports are implemented only by `diplomat/service/*` and faked in tests. |
| `diplomat/service/*` | The base `diplomat/*` rule — `controllers/deps.ts` (type-only: the `ServiceHost` and `ServiceStore` ports it implements), `models/service.ts`, `models/package.ts`, `models/export.ts` (the private modes), `common/time.ts`, `node:child_process` (`exec.ts`, `execFile` without a shell), `node:fs` and `fetch` (`health.ts`, given the probe's URL by `composition/service.ts`). `npm.ts` runs `npm view` through an injected `Exec`. |
| `diplomat/client-config/` | The base `diplomat/*` rule — in practice `controllers/deps.ts` (type-only: the `ClientConfigs` port it implements), `models/auth/sign-in.ts` (`DEFAULT_PROFILE`, `PROFILE_ENV_VAR`), `models/package.ts` (`PACKAGE_SPEC`) and, for the `patty-demo` entry, `models/demo/core.ts`; the demo database path arrives as an argument (`addDemo(databasePath)`, from `CliIo.demo`) — the module never reads `config.ts`. Never exits the process and never prints: each client's `run` returns a `Result<ClientSetupReport, ClientConfigFailure>` (`controllers/deps.ts`, `models/client-config.ts`) — the lines and warnings to print, or why a file could not be read or written — which the `setup` command prints and turns into an exit code. The throwing `node:fs` calls are wrapped once, at the top of `clients.ts`. A client that installs PATTY as a plugin (Claude Code, Copilot CLI, VS Code, Codex; Feature Design 026) also carries a `ClientPlugin` port: `install` is data (its CLI and install verb, or VS Code's link; `plugin.ts`) that `SETUP_MESSAGES` words with the marketplace names in `models/package.ts`, `findLeftovers` a look that never fails and `removeLeftovers` a removal, both answering data (`LeftoverFinding` / `LeftoverRemoval`, `models/client-config.ts`) rather than lines; `skills.remove` answers the same. Ownership: an entry is PATTY's own when it equals what `setup` writes (`merge.ts`'s `isPattyOwnEntry`: no `env` or only `PATTY_PROFILE`), a skill when it carries the pointer marker; A look and a removal read a JSON client file as JSONC (`jsonc.ts`) and remove the entry in place, keeping comments; Codex's `$CODEX_HOME/config.toml` (default `~/.codex`) is parsed with `smol-toml` and only read, and any `patty` server there is the person's. Copilot CLI and VS Code are two clients: `copilot --config` writes Copilot CLI's own `$COPILOT_HOME/mcp-config.json` (default `~/.copilot`), and `vscode --config` writes `.vscode/mcp.json`. Claude Code's `claude mcp add` entries in `~/.claude.json` (user scope, and the current project's local scope) are only read, and reported with their scoped `claude mcp remove`. Outbound adapter for the MCP clients' own configuration files (Claude Code, Claude Desktop, Copilot CLI, VS Code, Antigravity, Codex, OpenCode): `merge.ts` holds the pure merge helpers and the entry shapes (`ENV_KEY` names where a client keeps its environment: `env`, or OpenCode's `environment`), `jsonc.ts` the pure JSONC editing for OpenCode (`jsonc-parser`: layout detection, in-place insert/remove that keeps comments; a file that is unparsable, not an object or in OpenCode's V1 layout is refused, never replaced), `clients.ts` the file reads/writes (`node:fs`, `node:os`) and the per-client instructions. |
| `src/composition/*` — composition root, per flow | The only code that imports across `diplomat/*` submodules to wire edges to controllers, deps and the effect runner; `main.ts` only dispatches (CLI, stdio, http) and each flow's module is loaded lazily, only when that flow runs. Nothing under `diplomat/`, `controllers/`, `logic/` or `models/` imports it: edges receive what they need by injection (`RunEffects`, `SignInInterpreter`, `StdioAuth`, `CliIo`, `ClientConfigs`). `composition/sign-in/interpreter.ts` is the shell capability that executes the sign-in protocol's effects — through the controllers, the injected `RunEffects`, `SignInStore` and a page — and decides nothing (every rule is `logic/auth/sign-in-flow.ts`'s); it is not a controller (a controller returns `{ persist, response }` and never executes an effect) and imports no `diplomat/*` itself. |
| `diplomat/mcp/route.ts` → `diplomat/http/{bearer,principal,respond}.ts` | **Documented exception**: `POST /mcp` is also an authorization point, so its route reads the request's `principal` (type-only), answers a short token with the same `rejectWithChallenge` the auth hook uses (`bearer.ts`, so the two can never word a `WWW-Authenticate` differently), answers a write on a read-only listener with the same error envelope as every route (`replyError`, `respond.ts`) and names the read scope for its route config (`READ_SCOPE`, `models/auth/scope.ts`). Decisions stay in `logic/auth/`. |
| `diplomat/http` → `logic/auth/`, `diplomat/mcp` → `logic/auth/` | **Documented exception**: the edges may call the pure *edge decisions* in `logic/auth/` — credential parsing (`bearer.ts`'s `credentialOf`, `acceptsBearer`), scopes (`scope.ts`: `hasScope`, `requiredMcpScope`, `scopeOfTool`), origins and challenges (`origin.ts`'s `resourceOrigin`, `bearer.ts`'s `bearerChallenge`), the metadata document (`bearer.ts`'s `protectedResourceMetadata`), and — for the stdio session — `sign-in-flow.ts`'s `pendingOf` and `message.ts`'s `notSignedInMessage`; for the setup page and the failed sign-out page, `owner.ts`'s `setupRefusalOf`, `grant.ts`'s `resubmittedConsent` (the form shown again as it was posted) and `logic/locale.ts`'s `fromAcceptLanguage` — because they decide at the boundary what to read from headers and body (or which words to say) and never touch I/O. Everything else stays behind a controller. |
| `composition/demo/shell.ts` | `logic/demo/database.ts` (the pure reset/refusal plan), `logic/demo/plan.ts` (`resolveDemoCountry`), `composition/demo/seed.ts`, `config.ts` (`demoConfig`, `DEMO_DB_PATH`, `osLocale`), `diplomat/db/{database-files,driver,bootstrap}.ts` (the files, the probe and the seed's database), `composition/http.ts` (`runHttp`, loaded lazily) — implements the `DemoShell` port the CLI is handed; never opens the real `DB_PATH` |
| `composition/demo/seed.ts` | `logic/demo/plan.ts` (the pure plan), `diplomat/db/seed/demo` (the country packs), the write controllers, `adapters/demo.ts`, `composition/runtime.ts`/`auth.ts` — runs the plan through the real flows with a per-step clock; the domain never imports the packs |
| `diplomat/http/hooks/` | The base `diplomat/*` rule, which in practice also allows the pure `logic/` predicates a route module may call (`routes/currency-rates.ts` does too) — no I/O. `hooks/` holds cross-cutting request interceptors (today `hooks/auth.ts`), registered by `composition/http.ts` before any route; `routes/` holds the per-domain handlers. |
| `diplomat/db/seed/` | `models/` (types and runtime enums) — nothing outside `diplomat/db` imports `seed/`, except `composition/demo/seed.ts`, which imports the `seed/demo` packs to hand to the pure planner |
| `diplomat/mcp` → `diplomat/http/{routes,openapi}.ts` | **Documented exception**: `buildRouteDefinitions`/`buildOpenApiDocument` are deterministic, no-business-logic wire-schema-driven builders (their only module-scope effect is a one-time, idempotent `extendZodWithOpenApi(z)` zod-prototype patch) reused verbatim by both the REST route and the `patty://openapi` MCP resource — including under stdio transport, which never touches Fastify — so the two surfaces can't drift (ADR-013 Phase A). |

**Composition map** (`src/composition/*`, one module per concern; `main.ts` only dispatches):

| File | Wires |
| --- | --- |
| `runtime.ts` | Repos (`Deps`), the applier registry, the history recorder of each engine call and the change bus over an open `Db` — shared by `boot.ts` and the temporary sign-in server |
| `change-log.ts` | ADR-036's wiring over `@rfc0/effect-runner`'s relayed bus and relay: `createChangeLog` (the bus over the SQLite store; its `publishLocal`, `settled`, `close`), `startServingRelay` (the relay with PATTY's intervals, only where a dashboard is served; a relay that cannot start is reported and skipped) and `reportChangeError` |
| `auth.ts` | `prepareAuth` (HTTP `auth`, the stdio `signIn(profile, origin)`, setup-code announcement), `createAuthDeps`, `AUTH_APPLIERS`, `bindAuthRunEffects` |
| `boot.ts` | Open the database → bootstrap → runtime → `prepareAuth`: what every server start shares |
| `stdio.ts` | The stdio start: `StdioAuth` for `connectStdio`, the HTTP sidecar (loaded lazily), setup-code announcement, shutdown |
| `http.ts` | The HTTP surface — `buildHttpApp`, `registerHttpApp`, `startHttpSidecar`, and `runHttp` for `MCP_TRANSPORT=http`; the only place Fastify is imported |
| `proxy.ts` | The proxy listener: `buildProxyApp` (MCP, its discovery documents and the health probe) and `openProxyListener` |
| `service.ts` | `serviceDeps` for the `service` commands (this OS's host, the store, the key-file guards), `serviceObserver` for `check_hosting` and `serviceManifestReader` for the stdio sidecar's held-port check |
| `web-page.ts` | `holdWebPage`: where this process's web page stands, written by whatever serves it and read by status |
| `service-watch.ts` | The background service's watch: the database and npm checks that hand over to its unit with the restart code |
| `cli.ts` | The command mode: `defaultCliIo` and the `Shell` (database, auth deps, per-profile sign-in) |
| `export.ts` | The `Exporter` behind `key export` / `db export`: resolves the key as the server does, opens the database with it (no migration, no seed) and reads once, writes the snapshot through `diplomat/db/safety-copy.ts`'s `snapshotTo` and counts its rows; also reads the users (`users`, decoded, unmigrated) and loads the password check (`stepUpSecrets`, argon2 on demand) for `key export`'s step-up |
| `import.ts` | The `Importer` behind `key import` / `db import`: reads which key sources are set and whether the keychain holds a key, proves a key (or a snapshot) on a private copy through `diplomat/db/database-files.ts`'s `countRowsOnCopy`, stores the key through `diplomat/db/driver.ts`'s keychain helpers, resolves the key without generating one (`findEncryptionKey`), and publishes the snapshot at `DB_PATH` through a `0600` staging file and an atomic hard link |
| `sign-in/interpreter.ts`, `sign-in/server.ts`, `sign-in/wiring.ts` | The sign-in executor; the temporary `/ui/connect` page; `createSignInFor`, the one factory that derives the keychain account, opens the store and lazily starts that page |
| `sign-in/setup-page.ts` | The `SetupPage` a stdio process opens while the owner is unclaimed (ADR-039): `startSetupPage` builds the launcher for this machine (`browserFactsOf` → `canOpenBrowser`), removes stale launchers, and `createSetupPage` issues the code, rate-limits and opens |

| `controllers/transaction/{core,read,bulk}.ts` | **Narrower than `controllers/` above (ADR-016)**: same base rule, but additionally must NOT import `logic/bill.js`, `deps.bills`, or anything from `controllers/credit-card/*`/`controllers/account/*`/`models/credit-card.ts`/`models/account.ts` — not even a type-only import (enforced: `rg "logic/bill\|deps\.bills" src/controllers/transaction/` and `rg "creditCard|controllers/account" src/controllers/transaction/ src/models/transaction.ts` each match only the header comments that document this rule — no actual import or usage) — this is the shared transaction core (row integrity, category resolution, generic patch/delete primitives, cross-cutting reads) that aggregates depend on, never the reverse. `bulk.ts` (ADR-017 step 2, ADR-022 step 3) makes **no** ownership decision at all — unlike its predecessor `createTransactionsBulk` (which delegated the account-vs-card dispatch to a composition-root router), single-source statement imports fix ownership by construction: whichever aggregate importer (`importCardStatement`/`importAccountStatement`) built the plan already knows which one card/account every line belongs to. `bulk.ts` is pure: `defaultStatementLines` defaults each line's `date` and stamps on the whole import's `rawInput` (the idempotency key is no longer defaulted here — each line's own single-add flow derives it, ADR-029 Phase 2b); `buildBulkResult` shapes the shell's per-line `SequenceOutcome`s back into the `BulkResult` contract. Both are typed purely against the core's own generic `StatementLine`/`ClassifiedUpsertResult`, with no card- or account-shaped field baked into either signature. `bulk.ts` never runs anything itself — each aggregate importer hands the shell a `StatementImportPlan` (defaulted lines + a `flowFor` closure factory), and the MCP/REST handler runs it through `runEffectsSequence` (see `docs/write-path.md`). |
| `controllers/credit-card/*` | Same base `controllers/` rule, **plus** it may depend on `controllers/transaction/{core,read,bulk}.ts` — the credit-card aggregate owns card CRUD (`credit-card.ts`), the bill lifecycle (`bill.ts`), and card-transaction policy (`transaction.ts`: `addCardPurchase`/`updateCardTransaction`/`deleteCardTransaction`/`importCardStatement`), validating (account-type ownership via its own `assertCreditAccountLeg`, built on `controllers/resolve.ts`'s neutral `resolveLegAccounts` — ADR-020; paid-bill immutability; cycle resolution) before delegating row persistence to the core. Never calls `guardTransferMutability` — the one transfer it ever sees (the bill-payment transfer) is blocked outright by its own bill-process guard, not transfer-immutability policy (ADR-020 §3). `importCardStatement` (ADR-017 step 2, ADR-022 step 3) defaults each line via `bulk.ts`, then binds every line to `addCardPurchase` — the same single-line flow `add_card_purchase` calls, unchanged — bound to the ONE card named in the request, and returns the `StatementImportPlan` for the shell to run. |
| `controllers/account/*` | Same base `controllers/` rule, **plus** it may depend on `controllers/transaction/{core,read,bulk}.ts` — the account aggregate owns account CRUD + balances (`account.ts`), account-movement policy (`transaction.ts`: `addAccountExpense`/`addAccountIncome`/`updateAccountTransaction`/`deleteAccountTransaction`/`importAccountStatement` — namespaced as `controllers/account/*` already, so the file doesn't repeat "account" in its own name), and transfers (`transfer.ts`: `createTransfer`, folded in from the former top-level `controllers/transfers.ts` at ADR-016 step 4 — a transfer request is account-context vocabulary even though it persists via the shared core primitive), validating (non-credit account, category/sub-category exclusivity, currency match, distinct legs) before delegating row persistence to the core. `updateAccountTransaction`/`deleteAccountTransaction` assert account-type ownership via their own `assertAccountOwnedLegs` (built on `resolveLegAccounts`, testing membership in `logic/account.ts`'s `isAccountOwnedType` — its own positive scope, not a negation of the credit-card aggregate's test, ADR-020) before delegating to the core's generic patch/delete; `updateAccountTransaction` additionally runs `guardTransferMutability` (`logic/account.ts`, ADR-020 §4) — the only place a regular, mutable transfer is ever reached. `importAccountStatement` (ADR-017 step 2, ADR-022 step 3) defaults each line via `bulk.ts`, then binds every line to `addAccountExpense`/`addAccountIncome` (picked per item by the item's own `type`) — the same single-line flows the individual tools call, unchanged — bound to the ONE account named in the request, and returns the `StatementImportPlan` for the shell to run. |

### Boundary schemas and adapter naming

- External shapes belong to `src/wire/`, split by intent:
  - `wire/in`: inbound contracts from clients/resources (request payloads, tool args, events).
  - `wire/out`: outbound contracts exposed by this service (responses, published payloads).
  - `wire/db`: storage-facing contracts (db rows/records/properties).
- Domain layer (`controllers/`, `logic/`, `models/`) stays agnostic to wire schemas and infrastructure tools.
- Tool arguments and REST bodies decode as **closed** objects (ADR-040 §3): an unknown top-level key is a validation error that names it, never dropped. MCP: `register.ts` registers each tool's shape as `z.strictObject`. REST: a route decodes its body with `parseBody` (`diplomat/http/respond.ts`) and documents it with `jsonBody`, both the schema's `.strict()`; a route whose path names the entity uses `parseBodyWithParam`, which also refuses the path's key in the body, and a sent body that is not an object (no body and `null` read as `{}`). Only the top level is closed: a nested object keeps its own schema's rule. Not closed: REST query strings (a browser or proxy may add its own parameters, so an unknown query key is still ignored), prompt arguments, and the session-only HTML forms, which keep `parse`/`safeParse`. `test/integration/http/unknown-fields.test.ts` walks every documented body.

#### Domain ownership: descriptions, defaults, and error payloads

These three live with the domain entity in `models/`, not scattered across controllers/diplomats:

- **Descriptions are domain information.** `.describe()` states what a field *is and represents*, so it belongs on the domain schema in `models/`. The MCP/REST edge surfaces those same descriptions by deriving its input schema from the model (`Schema.shape`) instead of re-authoring prose.
- **Defaults split by intent.** A default that protects an **invariant** — a value that must exist for the entity to be valid ("would break if missing", e.g. `initialBalance → 0`) — lives on the **domain** schema. A **quality-of-life** default (a convenience when the caller omits an otherwise-required field, e.g. "no currency given → assume USD") lives at the **wire boundary** (`wire/in`, derived via `.extend`). The domain stays honest about what is genuinely required; not-null fields stay required in the model.
- **Expected-error payloads are domain vocabulary (ADR-012).** Each model defines its own error union (e.g. `AccountError`, `CategoryError`) and payload builders (e.g. `accountErrors.duplicateName(name)`), typed against shared primitives from `models/error.ts` — never against the composed `AppError`. `common/errors.ts` composes `AppError` as the union of all per-model error types and keeps the exhaustive `formatAppError`/`httpStatus` switches. Controllers *raise* errors via builders (`guard(condition, accountErrors.X)`) but never author the `{ code, … }` literal inline.
- **Guard conditions are named predicates, not inline boolean soup.** A pure condition is a predicate in `logic/` (e.g. `assertNonCreditType(type)`, `isUnreferenced(refs)`); a condition that needs a repo is a small async predicate in the controller (e.g. `assertNameAvailable(deps, name)`). The `guard` then reads as `guard(predicate(...), errorPayload)` — condition and payload each have a single home. Inline comparisons like `refs.transactions === 0` are the same smell as an inline error literal — extract them.
- **The shapes a decision is made from are domain types too.** When the domain decides whether to allow/block an operation based on some derived shape (e.g. `AccountReferences` = what counts as a blocking reference to an account), that shape is a `models/` type; the repo *populates* it and `logic/` predicates *interpret* it. The model — not the repo — declares what counts.
- Adapter functions should be grouped per domain and named by direction, for example:
  - `wireInToModel`
  - `modelToWireOut`
  - `modelToDb`
  - `dbToModel`
- In call sites, prefer namespace imports for clarity, e.g. `import * as transactionAdapters from '../adapters/transactions.js'` then `transactionAdapters.modelToDb(...)`.

## Write path: functional core / imperative shell (ADR-021 / ADR-022 / ADR-023)

Every write flow is converted: a controller **decides** and returns the write as data
(`ResultAsync<{ persist: Persistable[]; response: T }, AppError>`); the diplomat shell **applies** it. `deps`
exposes no write method — the domain is structurally incapable of writing. These **guardrails** hold for any
change, whether or not it touches this machinery:

- **Controllers return effects, never perform them.** A converted controller builds `Persistable`s (via
  `logic/persistence.ts`'s `insert`/`update`/`remove`) and returns `{ persist, response }` — it never calls a
  repo write method (there are none) and never touches `Db`.
- **Appliers decide nothing and read nothing** (ADR-023). An `EntityApplier` performs the mechanical write and
  only that; every value it persists was chosen by the core. Grep-able proxy: an applier writes exactly one
  table (clearing the change history writes its two, and the history recorder, which wraps the appliers, does its own
  reads: invariant 26).
- **`version` is a persistence-side optimistic-concurrency token** — on every mutable table, never on a public
  model/wire shape; the shell enforces it and computes the next version in application code, never a SQL-side
  compare-and-set the domain writes.
- **Reads are injected, writes are returned.** `Deps` exposes queries and pure helpers only; the effect runner
  (`RunEffects`) is shell-only, never a field on `Deps`, so a controller can't reach it to apply its own writes.

**Full as-built mechanics — the effect runner (`runEffects`/`runEffectsSequence`), the applier catalogue,
outcome/response shaping, and the per-flow notes — live in `docs/write-path.md`; read it before changing
write-path code.** Rationale and migration history live in ADR-021 (FC/IS), ADR-022 (effect runner), and
ADR-023 (appliers decide nothing).

## Relational schema (as built)

Database: encrypted libSQL file (`patty.db`) opened via `@libsql/client` (async) with `drizzle-orm/libsql`. Schema defined in `src/diplomat/db/schema.ts`; migrations generated by `drizzle-kit` and applied at startup via `migrate()`. **Key resolution order** (`resolveEncryptionKey`, `diplomat/db/driver.ts`): `PATTY_DB_KEY_FILE` (path to a file holding the key, e.g. a Docker secret at `/run/secrets/patty_db_key`; trailing newline trimmed) → `PATTY_DB_KEY` (env var) → OS keychain (`@napi-rs/keyring`, key generated on first run). Setting both the file and the env var is a config error (ambiguous source). All sources share one 64-hex validator (`EncryptionKey`, `config.ts`). The log line names the source used, never the key. If no file/env key is set and the keychain is unavailable, startup fails with an actionable message (`openssl rand -hex 32` → file or env var); the key is never written to the `DB_PATH` directory. A keychain that **cannot be read** (locked, access denied — `@napi-rs/keyring` 2 throws; `null` means only "nothing stored") is never treated as "no key": every store operation in `driver.ts` goes through `inKeychain`, which raises `KEYCHAIN_LOCKED_MESSAGE` (`models/auth/sign-in.ts`; no key-generation hint — an existing install's key is in the keychain) with the cause attached, while a keychain that does not exist on the machine (module will not load, no entry) raises `KEYCHAIN_UNAVAILABLE_MESSAGE` plus the `openssl rand -hex 32` hint, and nothing is generated, stored or imported after a failed read; `key import` / `db import` / `db export` surface it as the command's failure. `diplomat/auth/sign-in-store.ts` maps the same throw to `unavailable`. `@napi-rs/keyring` is loaded by dynamic import on the keychain path only — the file/env paths never load the native module.

**Concurrency posture (ADR-024, ADR-038).** `openDatabase` (`diplomat/db/driver.ts`) asserts `PRAGMA journal_mode = WAL`
(best-effort — falls back to rollback-journal with a `console.warn` if unsupported by the target build). It
never waits for a lock inside SQLite (ADR-038, which revises ADR-024 §2): the client opens with libsql's
`timeout: NEVER_BLOCK_IN_SQLITE_MS` (0), an option that covers every pooled connection, because libsql is synchronous and
any wait blocks the whole event loop. WAL lets the HTTP sidecar's reads proceed without blocking the writer. Writes are
serialized per process (`createTransactionRunner` wraps the runner in the package's `serializeTransactions`, on a
write connection of its own that a busy failure retires) and wait out another process's lock asynchronously: the
engine's `contentionBackoffMs` is `CONTENTION_BACKOFF_MS` (10, 25, 50, 100, 250, 500, 1000 ms), after which the write
fails as `conflict`. That is the case that matters when more than one stdio server (ADR-007, spawned per client)
holds a connection to the same file at once. The one deliberate wait is the startup writes (the migration barrier, the migrations and the seed), on a sibling
connection (`BUSY_TIMEOUT_MS`, 5 s). `isSqliteBusy` (bound as the engine's `isTransientContention`,
`docs/write-path.md`) is what turns a busy statement into one of those pauses. **WAL sidecar files** (`patty.db-wal`, `patty.db-shm`) appear beside the DB file — back up or copy
the database as a set with them, or checkpoint (`PRAGMA wal_checkpoint`) first.

Every mutable entity table below also carries `version INTEGER NOT NULL DEFAULT 0` (not shown per-line) —
the optimistic-concurrency token `runEffects` uses in its versioned unit-of-work mode (ADR-021 / `docs/write-path.md`;
ADR-022). On the zod side this token has a single declaration home: the package's `PersistenceMeta`/
`withPersistenceMeta` (engine-level, not PATTY domain) — every `XxxEntitySchema`/`Raw*ViewSchema` is `withPersistenceMeta(XxxSchema)` rather than a
per-entity hand-written `.extend({ version: ... })`. **`version` never appears on a public model/wire shape** —
that invariant's single source is `PersistenceMeta`: the pure domain model (`XxxSchema`) stays unchanged, so
`Create*`/wire/out/tool-input shapes derive from it with no `.omit`s.
`currencies`, `merchants`, `merchant_category`, and `transaction_tags` do not — they are reference/join tables,
not aggregates a flow returns as a `Persistable`.

```
currencies          (code PK, symbol, name, decimals DEFAULT 2 — BRL/USD/MXN/COP=2, USDC=6, BTC=8,
                     ADR-026 Phase 1; fiat + crypto, purely additive)
currency_rates      (id PK, from_code FK→currencies, to_code FK→currencies, rate REAL,
                     as_of TEXT, source TEXT?, version — UNIQUE(from_code, to_code), upsert-latest,
                     not a history log; agent/scheduler-supplied — the backend never fetches rates
                     itself (local-first, ADR-004/005); ADR-026 Phase 2)
assets              (id PK, symbol, exchange, name, asset_class: stock|etf|reit|bdr|fixed_income,
                     currency FK→currencies — the quote currency —, pricing: market|manual, version —
                     UNIQUE(symbol, exchange); shared reference data, no owner; Feature Design 023)
asset_prices        (id PK, asset_id FK→assets, price REAL — one unit, in the asset currency —, as_of TEXT —
                     canonical UTC, so the text order is the time order —, source TEXT?, version —
                     UNIQUE(asset_id, as_of); a HISTORY (period performance needs the start price), the
                     latest is the newest as_of; agent-supplied like rates — the backend never fetches; Feature Design 023)
accounts            (id PK, name, type: checking|savings|wallet|investment|credit,
                     initial_balance, currency FK→currencies, cash_before_holdings REAL? — the initial_balance the
                     account held before it held positions, Feature Design 023 §7; never on an `Account` response —, user_id, version)
investment_events   (id PK, user_id NOT NULL, account_id FK→accounts, asset_id FK→assets,
                     type: opening|buy|sell|split,
                     date, quantity REAL, unit_cost REAL — per unit, in the asset currency; the average cost
                     for an opening, the price of a buy or sell —, fees REAL? (buy, sell),
                     cash_account_id FK→accounts? (buy, sell: where the cash leg lands),
                     ratio_from INT?, ratio_to INT? (split; its quantity and unit_cost are placeholders),
                     idempotency_key, note?, version —
                     UNIQUE(user_id, idempotency_key), UNIQUE(user_id, account_id, asset_id) WHERE type = 'opening'
                     (one opening per position, enforced by the database),
                     INDEX (user_id, account_id), (asset_id); a position (account × asset) is DERIVED by a
                     pure fold of these in date order, never stored; Feature Design 023)
credit_cards        (id PK, name, currency FK, closing_day, due_day, limit_amount?,
                     account_id FK→accounts, payment_account_id FK→accounts, user_id, version)
categories          (id PK, name, kind: expense|income|both, parent_id FK→self, names JSON?,
                     user_id? — null = a shared default, version)
merchants           (key PK — a shared dictionary of normalized names, never listed)
merchant_category   (merchant_key FK, category_id FK, weight, origin: rule|history, user_id? — no PK;
                     UNIQUE(merchant_key, category_id) WHERE user_id IS NULL, and
                     UNIQUE(user_id, merchant_key, category_id) WHERE user_id IS NOT NULL;
                     CHECK origin = rule ⇔ user_id IS NULL; INDEX: (category_id, user_id, merchant_key))
tags                (id PK, name, user_id, version — UNIQUE(user_id, name))
bills               (id PK, credit_card_id FK, month, year, close_date, due_date,
                     status: open|closed|paid, user_id, version —
                     UNIQUE(credit_card_id, month, year))
budgets             (id PK, category_id FK→categories — the budgeted node itself, a top-level
                     category or sub-category, limit_amount, currency FK, period: monthly,
                     kind: ongoing|temporary DEFAULT ongoing, start_month DEFAULT '0000-00' (since always),
                     end_month DEFAULT '9999-99' (no end) — both YYYY-MM, user_id, version —
                     UNIQUE(user_id, category_id, currency, period, kind, start_month, end_month);
                     Feature Designs 015 and 030)
transactions        (id PK, description, amount, type: expense|income|transfer,
                     status: pending|effective DEFAULT effective,
                     date, currency, source: mcp|rest|import, idempotency_key,
                     classification_method, confidence, raw_input?, note?,
                     from_account_id FK, to_account_id FK,   ← transfer uses both (ADR-002)
                     credit_card_id FK, bill_id FK, category_id FK, subcategory_id FK,
                     merchant_key FK, asset_id FK→assets? (a dividend's asset), user_id, version —
                     UNIQUE(user_id, idempotency_key),
                     INDEX: (status, date) — supports scheduling queries; (user_id, date))
transaction_tags    (transaction_id FK, tag_id FK — composite PK; no owner column: a link is owned
                     through its two parents, which are always the same user's; INDEX: (tag_id))
recurring_rules     (id PK, description, amount, type, period, next_due, currency,
                     account_id FK, category_id FK, merchant_key FK, user_id, version — Feature Design 017;
                     null when there is nothing to name (Invariant 5))

settings            (id PK DEFAULT 'singleton', max_sign_in_duration: 24h|7d|30d DEFAULT 30d — the longest a
                     stdio sign-in may last on this instance, set by an admin; instance_kind: standard|demo DEFAULT
                     standard — what this database says it is, written only by the demo seeder;
                     demo_seeded_at: text NULL — when that seeder finished (its last step), null on a standard
                     database and on a demo whose seed was interrupted;
                     demo_country: br|us|mx|co NULL — the data set it seeded, written with demo_seeded_at (null off
                     the demo, and on a demo seeded before it was recorded); confirmation_key: text — 32 random
                     bytes in hex, the HMAC key of delete confirmations (invariant 25), set by migration 0034 and
                     never changed, logged or returned; the row is inserted by migration —, version — instance-wide settings; a person's preferences live in user_settings)
user_settings       (user_id PK FK→users, locale: en|es|pt DEFAULT en,
                     locale_source: default|inferred|explicit DEFAULT default,
                     base_currency FK→currencies? — nullable, unset means "derive from locale"
                     (pt→BRL, en/es→USD; `logic/locale.ts`'s `resolveBaseCurrency`), explicitly
                     settable via `set_base_currency` (ADR-026 Phase 2), version — a user with no row
                     has the defaults)
dashboards          (id PK, name, html (nullable), source: inline|file DEFAULT inline, path (nullable),
                     updated_at, user_id? — null = a bundled default, version — ADR-013 Phase A, id normalized in
                     Feature Design 013 Phase 1, source/path added ADR-027 Phase 2; CHECK enforces exactly one of
                     html/path per source, and source = file ⇔ user_id IS NULL;
                     UNIQUE(name) WHERE user_id IS NULL, UNIQUE(user_id, name) WHERE user_id IS NOT NULL;
                     see § Dashboards / `/ui` surface)

users               (id PK, username UNIQUE? — the login name, an e-mail (an older login's username
                     until replaced); stored normalized (trimmed, NFKC, lower-cased), null only for an
                     owner never claimed, password_hash? (argon2id PHC string; null until the person claims their
                     invite, and again after an admin reissue), role: admin|member, created_at, disabled_at?
                     (users are disabled, never deleted), last_login_at? (set by login, setup and an invite
                     claim), credentials_changed_at? (set whenever a way in is issued or
                     ended — a token, a sign-in, an invite, a login, a disable or reset, an e-mail
                     saved), version)
invites             (id PK, user_id FK→users ON DELETE RESTRICT — the invited, unclaimed row —, code_hash UNIQUE —
                     sha256 of the normalized invite code, never the code —, created_by? FK→users ON DELETE
                     RESTRICT (the admin; null when the trusted terminal issued it), created_at, expires_at
                     (created + `INVITE_TTL_MS`, 72 h), used_at?, version; a partial UNIQUE index on user_id
                     WHERE used_at IS NULL keeps at most one unclaimed invite per user)
sessions            (id PK, user_id FK→users ON DELETE CASCADE, token_hash UNIQUE — sha256 of the cookie
                     token, never the token — created_at, last_seen_at, expires_at, version)
access_tokens       (id PK, user_id FK→users ON DELETE CASCADE, kind: pat|stdio (default pat — what minted it: a
                     person at the token page, or the stdio sign-in flow), client_name? and profile? (a stdio
                     sign-in's self-reported client and its `PATTY_PROFILE`; null for a PAT), name,
                     token_hash UNIQUE — sha256 of the `ptk_…` token, never the token — prefix (`ptk_` + first 6
                     chars of the random part, display only), scopes JSON array of `Scope`
                     (`patty:read`|`patty:write`), created_at, last_used_at?, expires_at? (always set for a
                     stdio sign-in), revoked_at? (the row is kept on revoke), version)
client_grants       (id PK, device_code_hash UNIQUE — sha256, the plaintext lives only in the asking process —
                     user_code (normalized, 8 Crockford symbols; UNIQUE among `pending` rows only, a partial
                     index), client_name, client_version (as the client reported them), profile, channel:
                     stdio|cli (who asked — decides whether "this session only" is offered), hint_access? and
                     hint_duration? (what `patty login` would like pre-selected), status:
                     pending|approved|denied|redeemed|expired, user_id? FK→users ON DELETE CASCADE (whoever
                     approved; null until then), scopes? JSON array of `Scope` and duration?
                     (session|24h|7d|30d), both set by the approval, created_at, approved_at?, expires_at
                     (created + 10 min), version)
setup_codes         (id PK — the single fixed row `SETUP_CODE_ID`, replaced in place on each issue, code_hash UNIQUE — sha256, never the code — created_at, expires_at, used_at?,
                     version)

change_events       (id INTEGER PK AUTOINCREMENT, user_id? — whose change the row announces, `ChangeEvent.userId`; no FK,
                     never filtered by —, entities — JSON array of entity tags, never data —, origin — the writing
                     process's id —, created_at; index on created_at; ADR-036 §1) — infrastructure, see § Tenancy:
                     no repo, no applier, not in `Tenancy`; rows are deleted `CHANGE_EVENT_RETENTION_MS` after they
                     were written

history_actions     (id PK, user_id, at, via: session|token|stdio|owner, credential_id? — token or session id, no FK —,
                     caller_name?; index on (user_id, at, id); ADR-042) — one per engine call that changed something
history_changes     (id INTEGER PK AUTOINCREMENT — the order inside an action —, action_id FK→history_actions ON DELETE
                     CASCADE, user_id, record_type, record_id — no FK —, label: JSON `{name, names?, eventType?,
                     asOf?}`, change: created|edited|deleted, currency?, is_detail, fields: JSON list of the changed
                     fields; indexes on (action_id, id) and (user_id, record_type, record_id); ADR-042) — both only ever
                     added to, except by clearing

transactions_fts    VIRTUAL TABLE fts5(description, content='transactions')
                    — kept in sync via INSERT/UPDATE/DELETE triggers
```

### Tenancy (ADR-033 §5)

Isolation is logical (row-level) inside one encrypted database — not cryptographic: whoever holds the key and the volume
can read every user's data. **user_id** is on every user-owned row; the map says which rows are whose:

| Kind | Tables | Rule |
| --- | --- | --- |
| **Owned** | `accounts`, `credit_cards`, `bills`, `transactions`, `tags`, `budgets`, `recurring_rules`, `investment_events`, `history_actions`, `history_changes` (`user_id` NOT NULL, FK RESTRICT); `user_settings` (PK, FK CASCADE); `transaction_tags` (via its parents) | Reads see only the user's rows; writes are stamped with and confined to the user. The recorder writes history rows (Invariant 26); `diplomat/db/repos/history.ts` reads them and holds the one applier that removes them, scoped like every other (clearing, § Tool surface). |
| **Shared default** | `categories` (the seeded `cat-*`), `merchant_category` `origin = rule`, `dashboards` `source = file` (`user_id` NULL) | Every read returns *shared + own*; nobody can rename or delete one (`SHARED_DEFAULT_READ_ONLY_MESSAGE`, `models/tenancy.ts`, one validation error from every tool and route). A dashboard saved under a default's name is the user's own copy and replaces the default for them alone. |
| **Infrastructure** | `change_events` (ADR-036 §1) | Entity tags announced between the processes that share the file; never data. Not owned and not a shared default: no `Deps` repo, no applier, no controller or logic access, not in `Tenancy` — only `diplomat/db/change-events.ts` (the `ChangeLogStore`, with its row decoding in `adapters/change-events.ts`) and the composition root's wiring (`composition/change-log.ts`) touch it. Its `user_id` only says whose change a row announces (nullable, no foreign key); isolation is the relay's local publish plus `/ui/events`' per-user filter. `test/integration/tenancy/table-classification.test.ts` lists it in an explicit infrastructure allow-list with that reason, and fails when any table is unclassified or domain code names it. |
| **Shared dictionary / reference** | `merchants`, `currencies`, `currency_rates`, `assets`, `asset_prices` (Feature Design 023), `settings` (singleton: the sign-in cap and the instance kind) | No owner. Any signed-in user with write scope refreshes exchange rates and asset prices, registers, edits and deletes assets and deletes prices (market data: one `NU` on `NYSE` and one price series per instance). No query reads another user's records: an asset another user still has events or dividends on is kept by the foreign key, and its delete answers `conflict`. A change to a rate, asset or price is heard by every user's stream (`SHARED_ENTITY_TAGS`: `currency_rate`, `asset`, `asset_price`). The merchant dictionary is never listed across users. A user's **holdings** (`investment_events`) are owned: scoped repo, scoped applier. |

**`depsFor(principal)` / `runEffectsFor(principal)`.** The composition root (`composition/runtime.ts`) builds, per request and
by partial application, a `Deps` whose repos are already bound to `principal.userId` (`accountsRepo(db, userId)` …),
and a `RunEffects`/`RunEffectsSequence` whose applier registry is built for that user (`ownedTableApplier(table, userId)`:
insert stamps `user_id` — a flow cannot choose or change an owner —, update and delete add `AND user_id = :me`, so another
user's row, and a shared default, simply do not match and the write fails as a stale version → `conflict`; the idempotency
conflict target is `(user_id, idempotency_key)`). Nothing about "the current user" is stored between requests: no global, no
async-local storage; the only per-user cache is the locale cache, keyed by user (`diplomat/db/locale-cache.ts`;
`PATTY_LOCALE` still overrides for everyone). Controllers are unchanged in shape — they receive the scoped `Deps` and
return effects — and no repo method takes a `userId`; unscoped access exists only in composition (bootstrap, seeding,
migrations, the startup merchant repair in `diplomat/db/merchant-repair.ts`, `authRunEffects` for the identity flows, `publicDeps` for the unauthenticated health probe). An edge handler
without a principal throws (HTTP `ScopeOf`, MCP `McpContext.as`) — fail closed.

**Resolvers** (`controllers/resolve.ts`) resolve only within the scoped deps, so another user's id or name is *not found* —
never *forbidden* — and the candidates an ambiguous/not-found error lists are the caller's own rows plus the shared
defaults.

Accounts, cards, categories and sub-categories take an id or a name (`logic/resolve.ts`): the exact id first, then the
name (exact, then partial; a category also by its translated names). A UUID-shaped query stops at the id, so a stale id
never reaches the name that sits inside it. A sub-category is also accepted as `Name (Parent)`, the form its
`ambiguous_sub_category`/`unknown_sub_category` candidates take (`logic/category.ts`'s `resolveSubCategory`);
any other text ending in `)` matches only a sub-category's full name (or the id), never part of a name. Known limit: a
fragment such as `(monthly)` does not find `Gym (monthly)`; the full name, `Gym` or the id does. Assets keep their own
rule.

**Classification** reads the shared `rule` edges plus the caller's own `history` edges, each ranked on its own
(Invariant 5); a correction writes a `history` edge for the caller.

**The change bus** is a `ChangeBus<ChangeEvent>` (`@rfc0/effect-runner` ≥ 0.6, generic over the event), carrying
`ChangeEvent` = `{ userId, entities }` (`models/tenancy.ts`); the scoped runner publishes as its user, the identity
runner as `null` (instance bookkeeping no dashboard hears). `/ui/events` forwards only events whose `userId` is the
stream's session user. **It spans processes (ADR-036):** `composition/change-log.ts`'s `createChangeLog` builds it
(called by `composition/runtime.ts`) with the package's `createRelayedChangeBus` — `publish` delivers to this process's
subscribers first, then queues an append the write never waits for — over PATTY's `ChangeLogStore`,
`diplomat/db/change-events.ts`'s `changeLogStore`, over the `change_events` table. It appends and prunes through the
handle's write runner (`createTransactionRunner`, the engine's: queued behind this process's writes, its connection
replaced after a busy failure); a busy append retries after `CHANGE_EVENT_APPEND_BACKOFF_MS`, each time a new
transaction, and once the pauses are spent the row is lost; a busy prune is reported and left to the next one
([ADR-036 §2](adr/036-cross-process-live-update.md)). It reads on one sibling connection of its own with no lock wait
(`NEVER_BLOCK_IN_SQLITE_MS`) that never writes, and its `changeToken` is that connection's `PRAGMA data_version` (per
connection, and libsql replaces a client's connection after each transaction, so the engine's handle cannot hold the
reading); the process's own appends move it too. A process that serves a dashboard also runs the package's
`startChangeRelay` (`startServingRelay`, with PATTY's `CHANGE_*` values from `models/change-events.ts`): when the token
moved it reads the other origins' rows past its cursor and publishes them on the *local* bus alone, prunes rows past
retention, and reports a row that does not decode. Every process (relay or not) also prunes once in
`composition/boot.ts`, since only a relay prunes on an interval. It starts where a dashboard is served —
`composition/stdio.ts` once the sidecar bound (at startup or later), `composition/http.ts` right after boot, before the
main port binds (the proxy listener serves the same runtime) — and shuts down relay first, then the pending appends,
then the store. Everything generic (queue, loop, scheduling, isolation) is the package's; PATTY's code is the store,
`adapters/change-events.ts`' row decoding, `logic/change-events.ts`' `isWorthAnnouncing` (the `shouldAppend` rule), the
policy constants and this wiring.


**Data-rewriting migration `0021_tenancy_data`** rebuilds the owned tables with `user_id` (backfilled to the owner, looked up —
a missing owner aborts), keeps the 15 seeded categories, `rule` edges and `file` dashboards shared, moves the singleton's
preferences to the owner's `user_settings` row, and — inside the same transaction as the pre-migration `.bak` snapshot —
checks that no owned row has a null or unknown `user_id` (`diplomat/db/tenancy-integrity.ts`); a violation rolls the whole
migration back and the process refuses to start. A guard statement aborts the migration if foreign-key enforcement is on
(dropping `transactions` would otherwise cascade away `transaction_tags`).

**Data-rewriting migration `0028_reset_sign_ins`** empties `access_tokens` and `client_grants` (`DELETE` statements that name no value, so
they clear every row whatever scopes it holds), after the usual `.bak` snapshot: the token prefix, the scopes and the cookie name
changed with the product's name, so every sign-in is reissued once. Users, passwords and data are untouched (`docs/auth.md`).

Repos live in `src/diplomat/db/repos/`; each accepts a `Db` (`LibSQLDatabase<typeof schema>`) injected from `composition/boot.ts`. Drizzle query builder is used for simple CRUD; `db.all(sql\`...\`)` for joins and FTS5 searches. All queries parameterized — never string-interpolate user input. A repo factory (`xRepo(db, userId)`) only binds: it builds one `RepoScope` and each method delegates to a named query function over it (`search(scope, input, refs)`), never a query body inside the returned object. The table appliers follow the same shape — `versionedTableApplier`/`ownedTableApplier` build one `TableContext` and assemble four named operations over it (`insertRow`, `updateRow`, `deleteRow`, `checkRow`; `diplomat/db/effects.ts`).

Seed data (currencies, categories, merchant rules) lives in `src/diplomat/db/seed/` (ADR-008). Seed-only types (`DefaultCategoryId`, `MerchantRule`) live there too — the domain never imports seed.

## Invariants (violations are bugs)

1. **Idempotency**: every Transaction write uses `UNIQUE(user_id, idempotency_key)` + `onConflictDoNothing()` (the key is unique per user — the derivation names no user, so every existing key stays valid and two users importing the same statement do not collide); `rowsAffected === 0` means duplicate — return the existing row, `created: false`. The key is engine metadata carried on the insert `Persistable`'s own `idempotencyKey` field (ADR-029 Phase 2) — never a field of the `Transaction` domain model — and the applier writes it onto the physical column (fixed by convention, ADR-029 Phase 2b) at insert time; see `docs/write-path.md` for the full mechanics. The key itself is domain-derived, never caller-supplied (ADR-029 Phase 2b): `logic/transaction.ts#deriveIdempotencyKey` hashes (as a `JSON.stringify`-serialized array, never a plain string-joined concatenation — a caller-supplied `discriminator` is otherwise-unconstrained text, so a plain separator risks two different field combinations serializing to the same string) the write's full deterministic identity — funding source (account/card id), a transfer's destination account (`counterpartyId`, unset for a movement/purchase — needed so two transfers sharing source/date/description/amount but different destinations don't collide), a card purchase's resolved bill cycle (`billPeriodKey`, `month-year`; unset for a movement/transfer — an explicit `billMonth`/`billYear` override can target a different cycle than an otherwise-identical purchase), type, currency, date, the description's identity text (`logic/merchant.ts`'s `identityTextOf`: lower case, without accents, digits, symbols or a leading bank prefix, `pag` included even inside a longer word; kept apart from the merchant normalization, so that naming a merchant differently never changes a stored key), and the amount rounded (via `roundToDecimals`, never a raw `.toFixed`) to its own currency's decimals (not a flat 2, so a USDC/BTC amount differing only past the 2nd decimal never collides with another line's) — plus an optional caller `discriminator`, the escape hatch for a genuinely-distinct transaction that would otherwise derive an identical key. Every insert-shaped flow (single-add and bulk import alike, since bulk reuses the same single-line flows) resolves its own real funding source and currency before deriving the key, so an unattached statement's per-item `currency` override correctly drives that line's own decimals rounding too; bulk import caches the currencies-list read once per batch (mirroring the existing per-batch locale cache) rather than once per line. **One-time key-format discontinuity**: a statement re-imported after Phase 2b landed won't dedup against pre-existing readable-format keys — accepted at personal scale, no backfill.
2. **Transfers** are `type: 'transfer'` with both `from_account_id` AND `to_account_id` set (ADR-002); summary/classification queries MUST exclude them (`t.type != 'transfer'`).
3. **Currency**: transactions denormalize the account/card currency at write time; aggregations group per currency, never convert — **spend stays per-currency; this does not change.** `CurrencyCode` is BRL/USD/MXN/COP/USDC/BTC — crypto is first-class alongside fiat, and MXN/COP are plain fiat (2 decimals, fiat staleness class), purely additive. Money-amount rounding in `logic/` (`summarize`, `shapeAggregateResult`, and `logic/correlations.ts`'s five `shape*`/`detectRecurringCadence` functions) is currency-decimals-aware (`roundToDecimals`, `logic/money.ts`) — a currency's own `decimals` (fiat 2, USDC 6, BTC 8) is looked up via `decimalsLookup` from the `currencies` reference list, never hardcoded to 2, so a native BTC/USDC amount isn't flattened to fiat precision. Ratio/percentage fields (`deltaPct`, `share`, `cumulativeShare`) are unaffected — they round to a fixed precision regardless of currency, since they were never money. **The no-implicit-conversion invariant is relaxed, precisely, for read-time valuation only:** a `currency_rates` table (`(from_code, to_code)` pairs, upsert-latest, self-contained + `as_of`-stamped) is agent/scheduler-refreshed — **the backend makes zero external calls to populate it**, preserving the local-first posture; `set_exchange_rate(s)`/`list_exchange_rates` are the write/read tools. `user_settings.base_currency` (per user) names the default valuation target, resolved as the explicit override, else derived from the user's stored locale, never from `PATTY_LOCALE` (pt→BRL, en/es→USD — `logic/locale.ts`'s `resolveBaseCurrency`), settable via `set_base_currency`. **A timestamp the API accepts is one every reader can parse:** `IsoTimestamp` (`models/timestamp.ts`) also accepts the compact offsets `+02`/`+0200`, so `logic/timestamp.ts` (`parse`, `canonical`) is the one place that reads them. Rate and price `asOf` are written as canonical UTC (`YYYY-MM-DDTHH:mm:ss.sssZ`); the currency-rate adapter canonicalizes on read, so rows stored earlier with a compact offset are served as UTC without a migration; every server-side comparison of an `asOf` (staleness, the oldest contributing instant, the latest price) goes through `timestamp.parse`, never `new Date(asOf)`. `logic/currency-rate.ts`'s `convert` is a pure `amount × rate` helper: `from === to` is always identity (rate 1, never stale); a missing pair reports `noRate: true` rather than fabricating a value; staleness is per-class — a pair touching USDC/BTC on either side uses a tighter window (`CRYPTO_RATE_STALE_HOURS`, default 1 elapsed hour) than a pure-fiat pair (`FIAT_RATE_STALE_HOURS`, default 24 **weekday hours**: `logic/timestamp.ts`'s `hoursExcludingWeekends` drops the Saturday/Sunday UTC hours, holidays are not covered), both configurable via env (`config.ts`); the measure per class is one table in `logic/staleness.ts` (fiat rate and market price: weekday hours; crypto rate and manual price: elapsed hours). Every `asOf` PATTY stores or returns is a `UtcTimestamp` (`models/timestamp.ts`, the strict canonical form); `IsoTimestamp` stays for inputs. **`get_account_balances` is `convert`'s per-item consumer:** valuation correlates two aggregates (`accounts` × `currency_rates`), so it's controller-orchestrated, never a repo join — the `accounts` controller fetches account balances (its own repo), every stored rate (`currencyRates` repo, its own aggregate), the caller's `user_settings.base_currency`, and the currencies reference list, then hands them to `logic/currency-rate.ts`'s `valueAccount`/`consolidateNetWorth` (pure). Each balance whose currency differs from the base gains an optional `converted` block (`{ baseCurrency, value, rate, asOf, stale }`) when a rate is on file; same-currency is `convert`'s own identity case (rate 1, never stale); a missing rate omits `converted` entirely rather than fabricating a value. A top-level `consolidatedNetWorth` (`{ baseCurrency, total, excluded }`) sums every `converted.value` across the response; an account with no `converted` block is listed in `excluded` and left out of `total`. Neither repo (`accountsRepo`/`currencyRatesRepo`) ever joins the other aggregate's table. Holdings are valued by the same rules (invariant 24).

**Opt-in converted grand totals on per-currency reads (Feature Design 021):** `get_spending_summary`, `get_budget_status`, `find_correlations`, and `aggregate_spending` all accept an optional `displayCurrency` (`CurrencyCode`); omitted, each response is unchanged (per-currency lines only, spend stays per-currency by default). Provided, the owning controller fetches its own per-currency amounts (its own repo, unchanged) and every stored rate (`currencyRatesRepo`, its own aggregate), then hands both to `logic/currency-rate.ts`'s `consolidateInCurrency` — the generalized form of `consolidateNetWorth`: it converts a set of per-currency amounts against `rates` itself (rather than taking pre-converted items), sums the convertible ones, and returns `{ total, stale, asOf, excluded }`. The response gains a top-level `converted` block (`{ displayCurrency, total, stale, asOf, excluded }`); a currency with no rate to `displayCurrency` is listed in `excluded` (`{ currency, reason: "no_rate" }`) and left out of `total`, never fabricated; `stale` is true if any contributing rate is stale, `asOf` is the oldest contributing rate's timestamp (`null` when nothing converted). Controller-orchestrated per ADR-028, same as account valuation — neither the transactions repo, the budgets repo, nor the correlations repo ever joins `currency_rates`. `get_spending_summary` converts `expenses` per currency; `get_budget_status` converts **committed** (effective + pending) spend per currency, computed once per currency directly from the underlying spend matched by at least one budget (`logic/budget.ts`'s `budgetedCommittedByCurrency`) rather than by summing per-line `committed.amount` — a spend row counted toward both a sub-category budget and its rolled-up parent budget contributes to the total only once. `find_correlations` attaches its own `converted` block **per mode**, only where that mode reports per-currency money: `spending_shifts` converts the reference month's effective expense spend per currency (`logic/correlations.ts`'s `currentSpendByCurrency`, summed over every row regardless of `minDeltaPct` filtering); `budget_fit` converts committed spend matched to a budget via the same `budgetedCommittedByCurrency` `get_budget_status` uses (over a fresh `spendByCategory` read for the reference period, not the mode's own `spendByCategoryWindowed` current/baseline pair), so the two surfaces agree; `merchant_concentration` converts each currency's `categoryTotal`, summed once via `logic/correlations.ts`'s `merchantSpendByCurrency` rather than per merchant line (avoiding a double count). `recurring_candidates` is excluded — its candidates are proposed rules, not per-currency spend totals, so `displayCurrency` is a no-op there. `aggregate_spending` converts each currency block's own `total` (one value per block, not per row — rows already sum to the block total) and only attaches `converted` when `metric` is `sum`: a block total is then a genuine money quantity to convert and cross-sum, while `count` (a transaction count) and `avg` (a sum of per-group averages) are not coherent cross-currency amounts, so `displayCurrency` is a no-op for those metrics (omitted, not an error).
4. **Balances are derived**, never stored: `initialBalance + income − expenses + transfers in − transfers out − buy legs + sell legs`. **Only `effective` transactions count** — pending transactions never affect the current balance. A trade's cash **leg** (buy: `quantity × price + fees`; sell: `quantity × price − fees`) sits on the trade's cash account and is **dated** like a transaction: a balance as of a date counts the legs dated up to it, and the projection adds those dated up to `projectedAsOf`. Legs are investment events, never transactions: summaries, budgets, search and correlations do not see them. Holdings count the same way: events dated through today, openings included. Every balance path (`get_account_balances`, net worth, holdings totals) uses `logic/balance.ts`. A balance read takes one date for cash and holdings. Projection (balance + pending-through-date) is opt-in via `projectedAsOf` on `get_account_balances`.
   - **Effective-only invariant (Feature Design 001)**: `get_account_balances` and `get_spending_summary` MUST filter `status = 'effective'`. Projection queries explicitly include `pending`. Classification ignores status. This is enforced in `diplomat/db/repos/` — violations are bugs.
5. **Classification via merchant_category**: the normalized description matches every `merchant_category` edge whose key it holds as whole words; user corrections increment `weight` (`onConflictDoUpdate`). `logic/classify.ts`'s `pickClassification` ranks them: a learned (`history`) edge counts only if its key is this purchase's merchant or has more than one word; among those that count, a learned edge whose key is this purchase's merchant wins, then the longest key, then the user's own edge over a built-in rule, then weight, then the key itself (two categories taught equally often for one key are not ordered). On an expense, an income-only category comes last, ahead of that whole order (ranked, not dropped); an income, refunds included, uses the order as is. The merchant is named separately (`logic/merchant.ts`'s `nameOf`): the longest matching built-in brand (`BRAND_KEYS`, the seed's brand list), else the normalized description (`keyOf`, absent only when that is empty). Normalizing (`normalizeMerchant`, which also reads what is matched) drops case, accents, digits, symbols, an installment mark (`parcela`, `parc`, `parcelado` or `parcelada` as a whole word, its number and optional total) and then every leading bank word (`pag`, `pix enviado`, `compra debito`, …; whole words only; a bank word alone is no merchant), so normalizing a name again changes nothing. A generic built-in word only suggests a category, and a category the person chose does not change the name. Every account movement and card purchase recorded or imported keeps that merchant; a recurring occurrence carries its rule's, which may be none. Missing merchants are filled and the ones PATTY named itself are repaired at every startup (§ Startup order), which changes `merchant_key` and `version` and nothing else. **Recurring rules carry a merchant too (Feature Design 017)**: `create_recurring` resolves `recurring_rules.merchant_key` from an explicit `merchant` (stored as given, normalized) or, failing that, the same `nameOf` a transaction uses (`logic/recurring.ts`'s `ruleMerchantKey`), so a rule and a matching transaction share one merchant identity; every occurrence `apply_due_recurring` materializes inherits the rule's `merchant_key`, so recurring spend participates in merchant concentration and classification like any other transaction. A rule has none only when its description leaves nothing to name, or, until the next start, when its explicit `merchant` normalizes to nothing. This `merchant_key` is what `find_correlations`'s `recurring_candidates` mode (Feature Design 016 phase B) excludes on exactly: a candidate merchant already backing a rule is filtered out in SQL via `t.merchant_key NOT IN (SELECT merchant_key FROM recurring_rules WHERE merchant_key IS NOT NULL)`; a stored merchant that now normalizes to nothing (`pix`) is dropped too (`shapeRecurringCandidates`), since no rule could back it.
6. **Category kind must match transaction type**: `expense` transactions may only use `expense` or `both` categories;
   `income` may only use `income` or `both`. Enforced in `controllers/transaction/core.ts`'s `resolveCategory`/
   `resolveSubCategory` (shared by every movement path) via `isKindAllowed` (predicate in `logic/category.ts`). That guards a category the caller names; a guessed one is ranked, never filtered (Invariant 5).
7. **Sub-category always paired with parent**: `subcategory_id` set → `category_id` must also be set to the sub-category's parent. Enforced by a `CHECK` constraint and in `controllers/resolve.ts`.
8. **Card purchases are funded by the card's internal liability account (debt).** Bill payment is a canonical transfer (ADR-002) from a bank account to the card account, excluded from spending summaries — never an expense (double-count). `pay_bill` creates it. Value enters a `credit` account only via `pay_bill`. **A bill has any number of payments, derived, never counted on the bill** (Feature Design 025, revising 011): each `pay_bill` call is one transfer into the card's account carrying the bill's `bill_id`, and a bill's payments are exactly those transfers (`type = transfer`, `bill_id` = the bill, `to_account_id` = the card's account) — `logic/bill.ts`'s `paymentsOf`; `settlement` derives `paidAmount`, `remaining` (`total − paidAmount`, rounded to the currency's decimals) and `partiallyPaid`, and `get_bill`/`pay_bill`/`revert_bill_payment` report them with the `payments` list. The bill becomes `paid` only when a payment brings `remaining` to 0 (status stays `open`/`closed` until then — no new status value, and a `paid` bill always reports `remaining: 0`); the bill row no longer points at its payment (`payment_transaction_id` is gone; `paymentTransactionId` on the bill view is the latest payment's id). A payment's idempotency key is domain-derived like a transaction's — sha256 over `[bill id, date, amount rounded to the currency's decimals, discriminator?]` (`billPaymentKey`) — so repeating a call is a no-op and an optional `discriminator` records two identical payments; pre-025 `billpay-<billId>` keys stay on their rows and never collide with it. The unpaid remainder stays as debt on the card's account; nothing is carried to the next bill. Payments are created only by `pay_bill` and removed only by `revert_bill_payment`, which undoes one chosen payment (`paymentId`; without it, the bill's only payment, and with several it is refused with `validation` listing the ids) and, from `paid`, flips the bill to `closed`; both are idempotent no-ops outside their transition. A bill marked paid with a non-positive total has no transfer — revert still flips it to `closed`. **A part-paid bill still takes purchases and edits, but `paidAmount ≤ total` always holds**: a change that would bring the total below `paidAmount` (a refund, a lower amount, a delete, a move to another cycle — `logic/bill.ts`'s `totalAfterChange`/`coversPaid`, applied by `guardTotalCoversPaid`) is refused with a pointer at `revert_bill_payment`; a bill-payment transfer (a `bill_id` with no card) is never edited or deleted through the card-transaction tools. **A `paid` bill is composition-immutable** (Feature Design 012): `add_card_purchase` rejects landing a transaction on a `paid` bill (whether by explicit `billMonth`/`billYear` or plain cycle auto-assignment), `update_card_transaction` rejects moving a transaction off a bill that is currently `paid` (and rejects editing the bill-payment transfer itself outright — ADR-017), and `delete_card_transaction` rejects any transaction whose `bill_id` points at a `paid` bill — not just the payment transfer (which is itself always covered, since its own `bill_id` is the bill it paid, even though the transfer itself has no `credit_card_id`; ADR-017's union ownership rule — `cardId` **or** `billId` — routes the payment transfer to `update_card_transaction`/`delete_card_transaction` by construction, not by a composition-root lookup). Every case points the caller at `revert_bill_payment`; none of these guards ever auto-revert. `transactions.bill_id` is assigned automatically by cycle (`billPeriodFor`) or, when given, by an explicit `billMonth`/`billYear` (`billPeriodForCycle`) — either way it is set on the transaction row **at insert/update time itself** (`controllers/credit-card/transaction.ts`'s `resolveBillWrite` decides insert-a-fresh-`open`-bill vs. version-guarded-touch-the-existing-one as a `Persistable`, applied atomically with the transaction write by the shell; there is no separate "attach" step and so no orphan row to self-heal) — and is readable on `TransactionView` as `billId`. A transaction can only ever belong to a bill of its own card (structural: there is no way to change a transaction's card via `update_card_transaction`). All of this policy lives in the credit-card aggregate (`controllers/credit-card/transaction.ts`), never in the transaction core (ADR-016). **A card's internal account name always tracks the card's own name** (Feature Design 014 phase C): `Card: {name}` (ADR-010), kept in sync by `update_credit_card`'s rename — a two-entity update batch renaming the card and its internal account together, atomically. Nothing else ever renames that account independently.
9. **Encryption on by default**: the database is always opened with an encryption key (from `PATTY_DB_KEY_FILE`, `PATTY_DB_KEY`, or the keychain). Opening without a key is a startup error. The key is never logged or committed (ADR-005).
10. Decode at the boundary: every external input and SQL row is zod-parsed before entering the domain.
11. **Dynamic query structure is composed only from whitelisted enum-keyed SQL fragments** (ADR-011); caller-supplied values are always parameter-bound; caller text is never concatenated into SQL. Exhaustive `Record<Enum, Fragment>` maps in `diplomat/db` are the only source of structural SQL; `assertNever` / TS exhaustiveness guards unmapped keys at compile time.
12. Behavior changes require tests: domain and boundary behavior updates must include unit tests in the same change (success and expected-failure paths).
13. **Category identity is the slug/id, not the localized name** (Feature Design 002, ADR-009). Default categories carry a JSON `names` column (`{"pt":"…","es":"…"}`); display name is resolved at read time as `names?.[locale] ?? name`. Merchant rules and classification key on the slug, never the display name. User-created categories have `names = null` and keep their literal `name`.
14. **Locale is AI-determined, stored, env-overridable** (Feature Design 002). `user_settings.locale` (`en|es|pt`, one row per user), default `en`. Display resolution: `PATTY_LOCALE` env → the caller's `user_settings.locale` → `'en'`; the env override changes only what is displayed, never the stored preference or the base currency. `set_locale` with `source: inferred` is rejected when `locale_source` is `explicit`.
15. **Seed is isolated (ADR-008).** Seed data lives in `diplomat/db/seed/`; the domain (`models/`, `logic/`, `controllers/`) never imports it. The app boots and works on an empty (unseeded) DB. The one outside reader is `composition/demo/seed.ts` (the demo packs).
16. **Unbounded collections page by keyset cursor with the paginated envelope (ADR-014).** `search_transactions` (first mover) returns `{ items, nextCursor?, total? }`; `ORDER BY` is composed only from a whitelisted enum-keyed column map (`ORDER_BY_COLUMN` in `wire/db/transactions.ts`, turned into SQL only in `diplomat/db/repos/transactions.ts`), the same mechanism as invariant 11 applied to ordering — caller text never reaches `ORDER BY`. Cursors are opaque, zod-validated at the boundary, and bound to the `sort`/`dir` that produced them (a mismatch is a `validation` error). `total` is opt-in (`includeTotal`) — an extra same-WHERE `COUNT(*)`, never paid by sequential "walk until no `nextCursor`" consumers. Small, cycle-bounded `list_*` endpoints stay plain arrays; the envelope is the signal a collection can page.
17. **No god write flows for any transaction mutation (ADR-017, complete; ownership mechanism revised by ADR-020).** The only cross-cutting transaction surface is the read side (`search_transactions`, `get_spending_summary`, `aggregate_spending`, account balances); every write is an aggregate-specific entry point that validates ownership itself and never dispatches by inspection — there is no composition-root router. Update/delete: `update_card_transaction`/`delete_card_transaction`, `update_account_transaction`/`delete_account_transaction`. **Ownership is resolved by account type, not by a core structural discriminator (ADR-020), and each aggregate asks its own question rather than sharing one judgment:** `controllers/resolve.ts`'s `resolveLegAccounts` is a neutral I/O helper (resolves the accounts referenced by a transaction's leg(s) — `accountId`/`toAccountId` — via `deps.accounts.findById`; makes no ownership judgment of its own). The credit-card aggregate's own `assertCreditAccountLeg` (`controllers/credit-card/transaction.ts`) asks "is a leg `credit`" (ADR-010) — true for a card purchase (`accountId` **is** the card's own internal account) and the bill-payment transfer (`toAccountId` **is** that same account). The account aggregate's own `assertAccountOwnedLegs` (`controllers/account/transaction.ts`) asks the different, positive question "is every leg one of *my* types" against `logic/account.ts`'s `isAccountOwnedType` (an enumeration of `checking`/`savings`/`wallet`/`investment` — the account domain's own scope, not the negation of `credit`; vacuously true for an unattached movement with no legs at all). Neither aggregate reuses or negates the other's predicate, and the core owns no ownership discriminator at all. A wrong-tool call is rejected with a `validation` error naming the correct tool (`transactionErrors.wrongTool`, raised by each aggregate's own guard) — a guard, not a redirect the server performs on the caller's behalf. Card purchases and the bill-payment transfer are card-owned; regular movements and transfers are account-owned. Transfer *mutation* policy (`guardTransferMutability`, the `transferTypeImmutable`/`transferCategoryRejected` errors) lives wholly in the account context (`logic/account.ts`, `models/account.ts`) — the credit-card aggregate never reasons about transfer invariants; its one transfer (the bill-payment transfer) is blocked outright by its own bill-process guard — a `validation` error naming `revert_bill_payment` — not by transfer-immutability. Bulk: `import_card_statement`/`import_account_statement` are single-source — a statement belongs wholly to the ONE card/account the caller named, so there is no per-line owner to decide; the shared `controllers/transaction/bulk.ts` helpers (`defaultStatementLines`/`buildBulkResult`) only default per-line fields and shape the result, making no ownership decision.
18. **The transaction core's movement schema is minimal (ADR-019 step 1).** `CreateTransactionSchema`/`UpdateTransactionSchema` (`models/transaction.ts`) carry only genuinely-shared ledger vocabulary (description, amount, type, status, date, category/subCategory, currency, discriminator, rawInput, note, tags) — they name no sibling context's field. Each aggregate `.extend`s the core up with its own vocabulary rather than the core carrying the union for aggregates to `.omit` down: `AddCardPurchaseSchema` (`models/credit-card.ts`) adds `card`/`billMonth`/`billYear`; `UpdateCardTransactionSchema` adds `billMonth`/`billYear` (bill reassignment — no `card` field, since a transaction's card can't change on update); `AddAccountMovementSchema`/`UpdateAccountTransactionSchema` (`models/account.ts`) add `account`. The field-tied bill errors (`billPeriodIncomplete`, `billAssignmentRequiresCard`) moved with the fields to `cardErrors`. One documented exception: `UpdateCardTransactionSchema` also `.extend`s `account` (rather than leaving it out) purely so `controllers/credit-card/transaction.ts`'s `updateCardTransaction` can keep rejecting it with its dedicated `cardErrors.accountChangeRejectedForCard` message — omitting the field would replace that message with a generic `.strict()` unrecognized-key error, a worse-not-better outcome. Transfer is the boundary case: the transfer *row kind* (`TransactionType.enum.transfer`, balance/summary math, `TransactionView.toAccountId`) stays core because the shared read/balance side is structurally defined over it (`resolveEffectiveType` stays in `logic/transaction.ts`); transfer *policy* (`guardTransferMutability`, the `transferTypeImmutable`/`transferCategoryRejected` errors) lives in the account context (ADR-020). Currency resolution lives in `logic/money.ts` (context-neutral: a `{ currency } | null` funding source plus the input override); `assertBillPeriodPaired`/`withBillId` live in `logic/bill.ts` (credit-card context).
19. **Every write flow returns its writes as data; none perform them (ADR-021/022/023, complete repo-wide).**
    A converted controller builds `Persistable`s and returns them in `persist` (or, for bulk import, a
    `StatementImportPlan` the shell runs through `runEffectsSequence`); it never calls a repo write method and
    never touches `Db`. **`deps` exposes no write method at all, for any entity** — every repo is read-only
    (queries and pure helpers only), and no domain rule survives as a SQL predicate in a repo. The package's
    `runEffects` (invoked from the MCP/REST handler) applies the batch through the ports PATTY binds at the
    composition root (`composition/runtime.ts`): `diplomat/db/driver.ts`'s `createTransactionRunner(db)`, `sqlite-errors.ts`'s
    `isSqliteBusy`, and `models/error.ts`'s `conflict`. Only that adapter touches `Db`; `diplomat/db/effects.ts` is
    the SQLite `versionedTableApplier`. The conversion history, applier catalogue, and unique-race handling live in
    `docs/write-path.md` and ADR-021/022/023/030 — not here.
20. **An `effective` transaction's date is never in the future** (Feature Design 014). Enforced at `pay_bill`
    (phase A: the payment transfer's date must be on or before today) and `confirm_transaction` (phase B: the
    resolved date — the given `date`, or the existing date if omitted — must be on or before today,
    `transactionErrors.cannotConfirmFutureDated`). The date-aware create default already respects this
    structurally (a future-dated create with no explicit `status` defaults to `pending`, never `effective`) — a
    caller who explicitly passes `status: effective` with a future `date` on a create/import tool is not guarded
    by this invariant (a known gap, deliberately out of this design's scope). Confirm additionally rejects editing
    `amount`/`date` on a transfer or bill-payment transaction (`isTransfer`, `logic/transaction.ts` — core-visible
    via `type === 'transfer'`, ADR-002); a plain status-only confirm of one is still allowed, since it makes no
    date claim of its own.
21. **A month has at most one budget per (target, currency, period) — no cross-currency total, no rollover**
    (Feature Designs 015 and 030; 015 is the first entity built entirely on the FC/IS write path from scratch
    rather than migrated). A budget's `category_id` is the budgeted node's own id — a top-level
    category or sub-category, both rows in `categories` — so the unique key needs no nullable
    discriminator; measurement can still tell top from sub via the
    target's own `parent_id`. Only an expense-eligible category may be budgeted (`kind` is
    `expense` or `both`; a pure `income`-kind target is rejected, `budgetErrors.notExpenseCategory`)
    — a budget caps spending. Each period is measured independently; there is no unused-budget
    carryover. `create_budget`/`update_budget`/`delete_budget`/`list_budgets` (phase 1) manage the
    limits themselves. **Months:** a budget applies from `start_month` to `end_month`, both inclusive; the NOT NULL
    columns hold `SINCE_ALWAYS_MONTH` and `NO_END_MONTH` (`models/budget.ts`), which only the schema default, the
    adapter, the row decoder and the history's column rules know — a model, answer, stored change or page leaves the
    field out. `kind` is fixed at creation (`temporary` when created with an end month), never derived from the end.
    **The month rule** (`pickForMonth`, `logic/budget.ts`) picks, among the budgets of one target, currency and period
    that cover the month: temporary before ongoing, then the latest start, then the earliest end (no end last);
    `get_budget_status` and `budget_fit` apply it first. **A new limit keeps the past:** from `fromMonth` (default: the
    current month on this computer) it changes a budget starting then or later in place, and otherwise ends it the month
    before and inserts one of the same kind carrying on to the old end, in one batch; `fromMonth` after the end is
    refused. **Ongoing budgets of one target do not overlap:** a create ends the running one the month before and is
    refused (`duplicate_budget`) when one starting that month or later overlaps; a temporary one is a duplicate only of
    exactly the same months; an update never ends another budget, and is refused when it moves an end past that of a
    budget of its kind starting the same month, which would change the limit of months they share. A
    `duplicate_budget` names the budget in the way and its months. A create at the same moment as another create, or as a change that removes or moves the end of a budget
    that ends before the new one starts, can leave two ongoing budgets overlapping; the month rule still picks one per
    month. `list_budgets` reports each budget's `status` (`upcoming`, `active`, `ended`) against the current month.
    **The measurement invariant (phase 2, `get_budget_status(month, year)`, revised by Feature Design 020 from
    effective-only to effective+committed, and by ADR-028 from a fused repo join to controller-orchestrated
    correlation):** `transactionsRepo.spendByCategory`
    owns one aggregation over **its own** dimensions — `type = 'expense'`, dated in the month, split
    by `currency`/`category_id`/`subcategory_id`, with two conditional sums per row: **`effective`**
    (`status = 'effective'`, cleared spend) and **`pending`** (`status = 'pending'`) — one query, one
    WHERE, so the two stay consistent by construction. It knows nothing of budgets. `getBudgetStatus`
    (`controllers/budgets.ts`) fetches this alongside `budgetsRepo.list()` and hands both to
    `logic/budget.ts`, which does the actual correlation — the `budgetTargetMatch` rule, now pure
    code: a budget targeting top-level node `T` sums every spend row whose `category_id = T` (this is
    what rolls up sub-category spend for free, since a sub-category transaction's `category_id` is
    always its parent's); a budget targeting sub-category `T` sums only rows whose
    `subcategory_id = T`. `committed` (effective + pending, the earmark-aware measure) and `pending`
    (committed − effective, surfaced for convenience) are then derived per budget, each measure
    carrying its own `amount` and `pct` (`amount / limit`). **`type = 'expense'`, not merely
    `!= 'transfer'`, is budgets' own addition** — a `both`-kind category is a legitimate target (only
    pure `income` is rejected, above), and unlike `aggregate_spending`/`get_spending_summary` (which
    keep `type` as an explicit output dimension their callers/shaping code separates), each measure
    here is one collapsed scalar with no such dimension, so an income transaction booked to a
    `both`-kind category must be excluded at the filter itself or it would inflate a spending cap. A
    sub-category transaction counts toward both its own budget and its parent's, when both exist.
    `remaining` (limit − committed.amount, the earmark-aware headroom) and each measure's `pct` can
    go negative / exceed 1 — over-budget is reported, never an error; effective headroom is
    trivially `limit − effective.amount` for a caller that wants it. The response groups every
    budget by its top-level category name (per-currency and per-sub-category lines read as one
    coherent unit; the lines are never combined across currencies — a converted total is only the opt-in top-level `converted` block).
    **The read surface (`list_budgets`,
    `get_budget_status`) honors invariant 13's locale resolution**: the repo
    (`diplomat/db/repos/budgets.ts`) selects the budgeted node's (and, for a sub-category target,
    its parent's) raw name plus `names` JSON only — no locale/display decision — and
    `logic/budget.ts` resolves the display name from raw name + `names` + `deps.locale()`, over
    the same `budgetsRepo.list()` read `find_correlations`'s `budget_fit` analysis now reads too
    (ADR-028 phase 3, below). `create_budget`/`update_budget` resolve the same way for a
    top-level-category target; a sub-category target still reports its parent's raw, unlocalized
    name (tracked in issue #169 — `SubCategory` carries no `parentNames`).

22. **`find_correlations`'s `budget_fit` analysis is controller-orchestrated, same as
    `get_budget_status` (ADR-028 phase 3, completes the migration).** `correlationsRepo` no longer
    joins `budgets`; the `budgetTargetMatch`/`BUDGET_FIT_SELECT` fused-join query is retired
    entirely. `transactionsRepo.spendByCategoryWindowed` extends the `spendByCategory` pattern
    (invariant 21) with a **baseline/current** window split instead of an **effective/pending**
    status split — same own dimensions (currency, `category_id`, `subcategory_id`), same
    `txPredicates`-composed WHERE (`expense` + `effective` only — `budget_fit` measures cleared
    spend, not pending). The `findCorrelations` controller (`controllers/correlations.ts`) fetches
    `budgetsRepo.list()` and this windowed spend in parallel and hands both to
    `logic/correlations.ts`'s `shapeBudgetFitLines`, which reuses `logic/budget.ts`'s
    `isSubCategoryRow`/`resolveTargetNames`/`matchesTarget` (exported for this one reason) rather
    than re-deriving the same top-level-rollup/sub-category-match rule a second time — one matching
    rule, two consumers. `unbudgeted` leaves out every category and currency with a budget in the
    reference month, this month or later, and reuses `correlationsRepo.spendingShifts` (a category-only, budget-unaware
    read — out of ADR-028's scope).

23. **The owner is created by migration and claimed — never created — by setup; every other user is created by an invite, and only by an invite.**
    Migration `0018_auth_identity` inserts one `users` row (`OWNER_USER_ID`, role `admin`, no e-mail, no
    `password_hash`) on every database, fresh or existing, and touches no domain table; the owner is never created
    lazily at runtime. The owner is the "default user": stdio and every `disabled`-mode request act as it
    (`OWNER_PRINCIPAL`) — and, beyond being the first admin, it is no more special than any other admin: it can be disabled or
    demoted once another admin stands. `controllers/auth/owner.ts`'s `claimOwner` and `claimOwnerLocally` give it credentials with an
    `update`; `controllers/auth/users.ts`'s `inviteUser` is **the one flow that inserts a `user`** (an unclaimed row with its invite, admin-only),
    and `claimInvite` only ever `update`s that row — so no path creates an empty user at claim time, and the data a database
    holds never ends up behind an account it doesn't belong to. A setup code exists only while auth is `required` AND the owner was never claimed (`isNeverClaimed`: no login name, no password — an owner an admin has since reissued is recovered by an invite, not by setup). **The instance always keeps one active admin** (an admin who can log in right now): `guardAdminChange` refuses a disable, a demote or a reissue that would leave none, and the admins left standing are re-written unchanged in the same batch (see § User management).
    **Secrets are stored only as hashes:** passwords as argon2id, session tokens, access tokens (`ptk_…`) and setup codes as sha256 — the
    plaintext session token exists in the cookie, a plaintext access token on the one page that shows it at creation, and the plaintext code in one stderr line, nowhere else — and are never
    logged (the Fastify logger redacts `cookie`, `set-cookie`, `authorization`). **Safety copy:** before a migration
    listed in `diplomat/db/migrations.ts`'s `DATA_REWRITING_MIGRATIONS` runs against a database that already has
    applied migrations, `diplomat/db/safety-copy.ts` snapshots it with `VACUUM INTO` while holding SQLite's write lock — `migration-barrier.ts`'s `applyPendingMigrationsHolding` applies the pending migrations in that same `BEGIN IMMEDIATE` transaction (mirroring drizzle's libsql migrator and its `__drizzle_migrations` rows), so no other writer — even a process on an older release — can commit between the snapshot and the migration and be missing from the backup. The snapshot is written, encrypted under the same key, to `<DB_PATH>.pre-<migration>.bak` (standalone, mode `0600`,
    path logged to stderr); a brand-new database gets none. The copy and the migration run under a cross-process lock (`diplomat/db/migration-lock.ts`: an `EXCLUSIVE` transaction on a companion SQLite file `<DB_PATH>.migrate.lock` — OS-owned, so atomic and released when its holder dies), and "is it still pending?" is re-asked once the lock is held — so several stdio servers starting at once can neither interleave their copies nor back up an already-migrated file.

24. **Holdings (Feature Design 023).**
    - A position (account × asset) is derived from its investment events and never stored (`logic/investment/positions.ts`).
      An event counts toward current holdings from its date; an opening can't be recorded or edited with a date after
      today. "Today" is the date on the computer running PATTY (its time zone).
    - An asset's currency never changes. Deleting an asset removes its prices in the same transaction, and is refused
      while the caller has events or dividends on it.
    - Prices are agent-supplied market data: the backend never fetches them, and a price change never writes a
      transaction, so cash-flow reports never see a market move.
    - A position is valued at read time, with its own staleness window per pricing class and `asOf`/`stale` on every
      figure (`logic/investment/valuation.ts`). A market price ages by weekday hours (`PRICE_STALE_HOURS`, default 24;
      Saturday and Sunday UTC do not count, holidays are not covered), a manual price by elapsed days. `stale` is
      `priceStale || rateStale`: a position, its account holdings and the portfolio totals say which input is old
      (`priceAsOf`/`rateAsOf` beside the flags on a position).
    - A missing price or rate is `null` and named in `excluded`, never 0; totals leave it out.
    - A quote dated before a split is adjusted at read time: each split of the asset that counts today and is dated
      after the quote's UTC date multiplies it by `ratioFrom/ratioTo` (`splits.quoteFactor`). `splits.byAsset`
      (`logic/investment/splits.ts`) counts a split once across the user's accounts and as often as one account records
      it; a split is identified by date and gcd-reduced ratio (1:2 and 2:4 are one); its idempotency key hashes that
      ratio with the account, asset and date. A quote on the split's own UTC date is taken as already post-split. Quotes
      are shared per asset, so the asset's split history applies to every position, and a position held through a split
      must record it in its own account: an unrecorded split undervalues it. An opening's default cost
      (`splits.openingFactor`) uses two windows: splits strictly between the quote's day and the opening's date divide
      the quote, and splits from the opening's date through the quote's day are multiplied back.
    - Correlating events, assets, prices, rates and balances is controller work over each repo's own table (ADR-028);
      the fold, valuation and consolidation are pure (`controllers/investment/portfolio.ts`).
    - `open_position` and the deletion of an opening always update the account, in the same batch as the event, so the
      old static balance and the holding are never both counted (`logic/investment/conversion.ts`); `remainingCash` is
      the balance after, so `initialBalance` offsets the activity the account already has.
    - The account remembers the cash it held before its holdings, and gets it back with its last investment event,
      whatever its type; one account version means a sibling opening and a deletion conflict and retry.
    - A balance read takes an investment account's cash and its holdings from one account version, and repeats the
      reads (bounded) when it moved, flagging the holdings stale if it still moves after the last attempt; the account's references are counted after its versioned read
      (`controllers/account/account.ts`).
    - One opening per position is a database constraint, and the same opening recorded twice is answered as the same
      opening.
    - An account with investment events cannot be deleted or change type or currency; an account without positions
      answers exactly as before.
    - An opening is the first event of its position: a trade dated before it, or an opening after a trade, is refused
      like a negative timeline (create, update and delete alike).
    - Events are `opening`, `buy`, `sell` and `split`, folded at average cost; within one date the order is opening,
      split, buy, sell, then id. The fold also yields the realized P&L of each sell. A write whose timeline goes
      negative on any date — create, update or delete — is refused with the date and the shortfall
      (`logic/investment/positions.ts`, `trades.ts`). Units fold unrounded; units within the fold's tracked
      rounding-error bound count as zero (the bound grows with each event, scales with splits and resets when the
      position is emptied or an opening restarts it).
    - Every investment event write (create, update, delete) also writes the investment account and every cash account
      its legs settle on, so two concurrent writes on one account conflict and retry: of two sells that together
      exceed the holding, one lands, and a concurrent `open_position`, `update_account` or `delete_account` on the cash
      account retries too.
    - A buy or sell settles on a cash account (default the investment account) whose currency equals the asset's.
      Its cash leg is derived, not a row: `tradesSettlingOn` (investments repo) feeds `logic/investment/legs.ts`.
    - An edit keeps the key its event was inserted with, so a new write identical to the pre-edit identity answers as
      that event (`created: false`); a discriminator records it as a new trade. A split's idempotency key hashes the
      gcd-reduced ratio (1:2 and 2:4 are one); the same identity drives the split count (`splits.byAsset`, used by
      valuation and the opening's cost).
    - A dividend is an income transaction on the cash account, category `Investments`, with `transactions.asset_id`
      set; the asset is part of its idempotency identity (`logic/investment/dividends.ts`).
    - The last investment event of any type, when deleted, restores `cash_before_holdings`.
25. **A delete is confirmed by its own preview, never by a flag** (ADR-040 §8). Every tool and route that removes a
    record goes through `controllers/deletion.ts`'s `previewOrDelete`. Without a confirmation it writes nothing and
    answers the preview (`status: needs_confirmation`, `wouldDelete`, `confirmation`, `expiresAt`; REST `428`). The
    confirmation is `base64url(claims).base64url(HMAC-SHA256)` (`diplomat/auth/confirmations.ts`): the claims are the
    target, the record id and version, a digest of `wouldDelete` and of what a flow binds without showing it (an asset's
    price instants; `logic/deletion.ts`'s `boundTo`) and the expiry
    (`DELETE_CONFIRMATION_TTL_MS`); the MAC also covers the caller (user id, how the request came in, and its token or
    session id), compared in constant time. The key is `settings.confirmation_key`, created once by migration, read
    once per process (`confirmationKeyOn`) and never logged or returned, so every process on the database accepts
    what another issued. `logic/deletion.ts`'s `verifyConfirmation` decides
    (invalid, other record, expired, then changed); the confirmed write prepends `persistence.check` of the record's
    version, so an edit after the read refuses as `record_changed` instead of deleting what the person did not see.
26. **Every write records its history in its own transaction, from the shell** (ADR-042, Feature Design 031). One call
    of a runner from `runEffectsFor`/`runEffectsSequenceFor` is one action. No flow, controller or applier knows:
    `diplomat/db/history/` wraps the applier registry (a record is read before its first write in the transaction) and
    the `TransactionRunner` (read again before commit, compared by `logic/history.ts`), so what is stored is the net
    difference, and a failure to save it fails the write. Every registered entity tag is in `DomainEntityTag` and has a
    record description, and every column of a recorded table is a history field or `internal` (both fail to compile
    otherwise). A batch whose only differences are learned merchants records nothing. Not recorded: `authRunEffects`,
    migrations, startup repairs and the demo seed. An `onDelete: 'cascade'` between a person's records must be part of
    the snapshot of the record whose deletion removes the rows.

## Authentication (ADR-033)

Identity guards every surface: the HTTP surface (`/api`, `/mcp`, `/ui`) and the stdio channel. Authentication is **on
by default**; `disabled` is an explicit, loopback-only opt-out, and under it both HTTP and stdio act as the owner.
`docs/auth.md` is the operator guide; this section is the as-built structure.

**Config** (`config.ts`, validated together; invalid combinations are startup errors):

| Variable | Rule |
| --- | --- |
| `PATTY_AUTH` | `AuthMode` (`required` \| `disabled`). Default `DEFAULT_AUTH_MODE` (`models/auth/mode.ts`) = `required` for **every** run, loopback included. `isExposed` — a non-loopback `HOST`, or `PUBLIC_URL`, or a `TRUST_PROXY` other than `false`/`0` — no longer picks the default; it only rejects an explicit `disabled` on such an instance. |
| `PUBLIC_URL` | Optional `http(s)` **origin** (`new URL(v).origin === v`: no path, no trailing slash; empty = unset). `https` → cookie `Secure`. A CSRF expected origin. |
| `TRUST_PROXY` | Optional; `true`/`false`/address-or-CIDR list → Fastify `trustProxy`. A hop count is refused at startup (`HOP_COUNT_REFUSED_MESSAGE`): Fastify fails closed on one, so rate limiting would see the proxy's IP; `0` means no proxy. |
| `PATTY_PROXY_PORT` | Optional TCP port (1–65535), never `PORT`, and only with `PUBLIC_URL`, which must be `https` unless it names a loopback host. The parsed config moves `PUBLIC_URL` and `TRUST_PROXY` into `PROXY_LISTENER` (`{ port, publicUrl, trustProxy }`, `trustProxy` defaulting to `loopback`) and leaves them unset for the main port, stdio and the CLI, which stay local; without it `PROXY_LISTENER` is undefined and both keep today's meaning. Only `runHttp` opens the listener; `runStdio` logs one line (`proxyListenerHttpOnlyMessage`) and keeps its session. |
| `PATTY_SERVICE` | Set only by the background service's own unit (`launchd`, `systemd` or `task`, `ServicePlatform`); never by hand. It marks the process as the service: it waits for a held main port instead of failing, waits for a newer version on npm (listeners closed) when older than its database, and runs the service watch and the write guard (`composition/service-watch.ts`). |
| `PATTY_SERVICE_UPDATE_CHECK` | `ServiceUpdateCheck` (`on` \| `off`); unset, `on`, except `off` for the Windows task (`updateCheckOf`). Read by `service install`, which writes it into the unit; in the service, `off` stops the npm check (the database check stays on). |
| `PATTY_DEMO` | `1` = open the demo: the fixed published key (`DEMO_DB_KEY`) and `PATTY_AUTH=disabled`, whatever the environment says; an omitted `DB_PATH` defaults to the demo database (`DEMO_DB_PATH`), never the real one, and boot refuses — without creating any file — a path that holds no database; combining it with `PATTY_DB_KEY`/`PATTY_DB_KEY_FILE` is an error, and the loopback-only rule for disabled auth still applies. The database's own marker, not this variable, says it is a demo (boot refuses one that is not). |
| `PATTY_PROFILE` | `ProfileSchema` (letters, digits, `.` `_` `-`, ≤ 64); default `DEFAULT_PROFILE`. Names which saved stdio sign-in a process uses. |
| `PATTY_TOKEN` | Optional personal access token a stdio process signs in with. Not judged at startup — the stdio session checks it on every call. |

`isLoopbackHost` (`common/net.ts`: `127.0.0.0/8`, `::1`, `localhost`) is the one loopback test, shared by config and the
CSRF origin check.

**Source map.** Authentication is a multi-file domain in `logic/` and `models/` (like `controllers/account/`): one file per concern, and an import
names the file — there is no barrel. Rules and their data sit side by side.

| Concern | `logic/auth/` (pure rules) | `models/auth/` (schemas, constants, types) |
| --- | --- | --- |
| Owner identity and the setup code | `owner.ts` | `owner.ts` (`UserRole`, `OWNER_USER_ID`, `UserEntitySchema`, `SetupCodeEntitySchema`) |
| Login names (e-mails), passwords, login inputs | `password.ts` | `password.ts` |
| Browser sessions | `session.ts` | `session.ts` |
| Users, roles and invites (status, guards, the admin gate) and the credentials a disable or reset ends | `users.ts`, `revoke.ts` | `users.ts` (`Actor`, `InviteEntitySchema`, `InstanceSettingsEntitySchema`, `SignInCap`, `UserSummary`) |
| What may not reach a log line | `redact.ts` | — |
| Access tokens (personal and stdio sign-ins) | `token.ts` | `token.ts` |
| Scopes | `scope.ts` | `scope.ts` |
| Who a request acts as | — | `principal.ts` (`Principal`, `PrincipalVia`) |
| Bearer credentials, challenges, Protected Resource Metadata | `bearer.ts` | `bearer.ts` |
| Origins: CSRF, the loopback guard, the sign-in link | `origin.ts` | `origin.ts` |
| Grants (the server side of a stdio/CLI sign-in) | `grant.ts` | `grant.ts` |
| Sign-in on the client side: keychain account, profile, env vars | `keychain.ts` | `sign-in.ts` |
| The sign-in protocol (state, observations, effects, presentations) | `sign-in-flow.ts` | `sign-in-flow.ts` |
| Operator messages | `message.ts` | `message.ts` |
| Errors, mode, entity tags, time units | — | `errors.ts`, `mode.ts`, `entity.ts`, `time.ts` (`logic/auth/time.ts` holds the ISO↔millis helpers) |

**The hook and the principal.** `diplomat/http/hooks/auth.ts`'s `registerAuthHook` adds one `onRequest` hook on the root
Fastify instance, **before any route** (`composition/http.ts`'s `registerHttpApp` — ordering is wiring), so it also guards a request no route matched. It
sets `req.principal` (`models/auth/principal.ts`'s `Principal` = `{ userId, role, scopes, via, tokenId? }`; typed in `diplomat/http/principal.ts`).
`scopes` is a list of `Scope` (`patty:read`, `patty:write`; write implies read — `logic/auth/scope.ts`'s `hasScope`); `via` is
`session | token | owner | stdio` (`PrincipalVia`; `stdio` = a stdio sign-in, see below):

- auth `disabled` → `OWNER_PRINCIPAL` (every scope, `via: owner`), but only for a request that passes
  `logic/auth/origin.ts`'s `isLoopbackRequest` (a loopback `Host`, and a loopback `Origin` if one is sent — the
  DNS-rebinding/cross-site guard; otherwise `403 forbidden_origin` on every route, with one exception: the vendored font
  files a dashboard's frame loads skip the `Origin` comparison, because an opaque frame sends `Origin: null` on a CORS
  font request, and answer `access-control-allow-origin: *` (`isFrameFontRoute`); the loopback `Host` check still
  applies to them, and the frame's scripts and stylesheets, fetched without CORS, send no `Origin`). The `Authorization`
  header is ignored. No auth, token or metadata routes are registered;
- auth `required`, on `/api` and `/mcp` (`logic/auth/bearer.ts`'s `acceptsBearer`), **an `Authorization` header is authoritative** (`credentialOf`): it must be `Bearer ptk_…`, and `controllers/auth/access-tokens.ts`'s `authenticateToken(sha256(token))` must find an unrevoked, unexpired token whose owner can log in — principal with the *token's* scopes, `via: token`. Anything else (another scheme, an unknown/revoked/expired token) is `401 invalid_token`, and **the cookie is never consulted** — a bad bearer does not fall back to a session. A bearer-authenticated request skips the CSRF check (no ambient credential);
- auth `required`, otherwise (no header, or any `/ui` path, where a bearer is never accepted) → `controllers/auth/session.ts`'s `authenticate(tokenHash)` on the `patty_session` cookie (every scope, `via: session`). No credential → `401` JSON `{ error: { code: 'unauthenticated' } }` **with a Bearer challenge** for `/api`, `/mcp` and anything outside `/ui`, or a `303` to `/ui/setup` (owner unclaimed) / `/ui/login?next=…` for `/ui`, except a dashboard's frame page and page script (`/ui/assets/dashboards/:file`), which answer that `401` with its Bearer challenge.

After authentication the hook checks **scope** against the matched route: `req.routeOptions.config.scope` (declared by `RouteDefinition.scope`, put into the Fastify route config by `mountRoutes`), falling back to `logic/auth/scope.ts`'s `defaultScopeForMethod` (GET/HEAD → read, else write) for a route that declares none, so an undeclared non-GET route fails closed (every shipped route declares its scope, pinned by a unit test). A short principal gets `403 insufficient_scope`. Whether a request may carry a bearer is decided from the route the router matched (`req.routeOptions.url`; the router decodes `/%61pi/…`), falling back to the raw path only for a request no route matched.

The only exemptions are `PUBLIC_ROUTES` (`diplomat/http/auth-paths.ts`), matched on the route's **registered pattern +
method** (`req.routeOptions.url`), never the raw URL: `GET|HEAD /api/health`, `GET|HEAD|POST /ui/login`,
`GET|HEAD|POST /ui/setup`, `GET|HEAD|POST /ui/access/invite` (an invited person has no login yet), `GET|HEAD
/ui/assets/app.css`, `GET|HEAD /ui/assets/setup.js` (the setup page's script), `GET|HEAD /ui/assets/favicon.ico` and
`/ui/assets/patty-icon-180.png` (the icons those pages name), the files a dashboard frame loads without a cookie
(`money.js`, `patty-core.js`, `patty.js` and `/ui/assets/vendor/…`, `FRAME_ASSET_ROUTES`), and the two
Protected Resource Metadata routes. A path with no route is protected. An integration test
enumerates every route Fastify registers (an `onRoute` listener attached before registration) and asserts each one
outside the list is rejected without a credential (and, outside `/ui`, with a challenge). Controllers still do not take the principal: the edge turns it into that user's scoped `Deps` (§ Tenancy), so a controller can only ever see the caller's data.

**Scopes — two sources, one rule.** REST: every `RouteDefinition` has a required `scope` (`READ_SCOPE`/`WRITE_SCOPE`,
`models/auth/scope.ts`); a unit test pins each to `defaultScopeForMethod`. MCP: every `registerTool` call declares
`annotations.readOnlyHint` (`diplomat/mcp/annotations.ts`'s `READ_ONLY`/`MUTATING`); `logic/auth/scope.ts`'s `scopeOfTool` derives
the scope from it (`true` → read, anything else → write) and `diplomat/mcp/scopes.ts`'s `guardScopes` is the one place
that reads it: it wraps `server.registerTool`, **throws if a tool lacks a boolean hint**, records name → scope
(`toolScopesOf`), and wraps each callback — and every resource and prompt callback, which need `read` — so it first asks
the transport's **`PrincipalGate`** (`diplomat/mcp/gate.ts`) who is calling. The gate answers `granted` (with the whole `Principal` — user, role, scopes, `via`, token id — on every transport, so a handler that needs to know who is calling reads it from one place),
`refused` (a structured `AppError`) or `not_signed_in` (plain instructions): HTTP's `authInfoGate` reads
`extra.authInfo` (`auth-info.ts`'s `principalOf` rebuilds the principal from it) and fails closed when it is absent or not a whole principal, stdio's gate is its `StdioSession`, and `ownerGate` serves an explicit
`PATTY_AUTH=disabled` run. A tool gets an `isError` result (JSON for `refused`, the plain text for `not_signed_in`); a
resource or prompt gets a JSON-RPC `InvalidRequest` error with the same text. `initialize` and the three list requests are
never wrapped. `POST /mcp`
enforces twice: its route is declared `read` for the hook, a `preHandler` reads the parsed JSON-RPC body
(`logic/auth/scope.ts`'s `requiredMcpScope`: any `tools/call` of a write tool — or of a tool it cannot place — in a message or batch
needs `write`) and answers `403 insufficient_scope` before any tool runs; the handler then hands the principal to the SDK
transport as `req.raw.auth` (`diplomat/mcp/auth-info.ts`'s `AuthInfo`: `token` = the access-token *id*, `clientId`
`pat:<id>` / `session` / `owner`, `scopes`), and each tool, resource and prompt re-checks it through `authInfoGate` (defence in
depth; a missing `authInfo` is refused). A unit test builds the whole MCP server and lists the read/write split.

**Challenges** (RFC 6750 §3, MCP authorization): `logic/auth/bearer.ts`'s `bearerChallenge` is the only place a `WWW-Authenticate`
value is built; `diplomat/http/bearer.ts`'s `rejectWithChallenge` resolves only the origin (`PUBLIC_URL`, else the loopback
request's own origin, else `resource_metadata` is omitted) and is shared by the hook and the MCP route. No credential →
`Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource/mcp", scope="patty:read patty:write"`;
`invalid_token` → `error` + `resource_metadata`; `insufficient_scope` → `error` + `scope` + `resource_metadata`.

**Protected Resource Metadata** (RFC 9728): `routes/well-known.ts` serves the same document at
`/.well-known/oauth-protected-resource/mcp` (path-inserted form for resource `<origin>/mcp`) and
`/.well-known/oauth-protected-resource` (the bare URL names the same `<origin>/mcp` resource; RFC 9728 §3.3 strictness applies to the path-inserted URL clients derive from the resource) — `{ resource, scopes_supported, bearer_methods_supported: ['header'], resource_name }`,
no `authorization_servers` until an authorization server exists. Both are public, mounted only when auth is `required`; with
neither `PUBLIC_URL` nor a loopback `Host` the answer is `404 resource_metadata_unavailable`.

**Access tokens.** `controllers/auth/access-tokens.ts` — `createToken` (mints `AuthSecrets.randomAccessToken()` = `TOKEN_PREFIX` +
32 random bytes base64url; persists the sha256 and the display prefix; the plaintext is only in the flow's response),
`listTokens` (metadata + `status`, never a hash; both kinds), `revokeToken` (sets `revoked_at`, idempotent, `unknown_token` for an id that
is not the caller's — one revoke for both kinds), `revokeSignInByHash` (`patty logout` and a "this session only" shutdown hold the credential, not a
session; stdio kind only, idempotent), `authenticateToken(deps, hash, via)` (`logic/auth/token.ts`'s `evaluateToken` verdict; `last_used_at` rewritten at most every
`SESSION_TOUCH_INTERVAL_MS`; **one authenticate path for both kinds** — a `stdio` token is admitted only when `via` is `stdio`, `tokenAdmitsVia`, so a credential
lifted from the keychain is not also a key to `/api` and `/mcp`). Expiry choices are `TOKEN_EXPIRY_DAYS` (30/90/365 — no "never" for a new token; a legacy row with a null `expires_at` keeps authenticating and `token-pages.ts` lists it as "No expiry (legacy)"). The pages are `routes/tokens.ts`
(`GET|POST /ui/access/tokens` — creation re-asks the login password (step-up) and shares the login attempt limiter — and `POST /ui/access/tokens/:id/revoke`; server-rendered by `token-pages.ts`, same CSP/no-store headers as the
sign-in pages through `form-pages.ts`) — **session-only**: browser HTML behind the cookie and the CSRF check, never reachable
with a bearer (the hook does not accept one on `/ui`, and each route also insists on `via: session`). There is no `/api` or MCP
way to manage tokens. The same page lists stdio sign-ins (`kind: stdio`: client as reported, profile, access, signed in, expires, last used) in a table of their own, with the same revoke. The shell's sidebar links to the page only when auth is `required` (the `AUTH_CONTROLS_MARKER`, next to logout).

`/ui/access/history` (`routes/history-clearing.ts`, `history-pages.ts`, its words in `history-text.ts` in en, pt and es, following the person's language) is session-only the same way: it clears the change history after the same step-up, with an attempt limiter of its own, and does not exist with sign-in turned off (§ Tool surface).

**The sign-in e-mail.** A login name is an e-mail (`EmailSchema`, `models/auth/password.ts`: normalized, at most 254
characters, no `xn--` domain label); it is stored in `users.username`, and `username` stays the name of the field of the
sign-in, setup and invite forms, the terminal options and the `username_taken` code. Only new credentials are checked:
login, `--user` and existing-person commands look any stored name up, so a username made before keeps working until its
owner saves an e-mail. The session principal carries `needsEmail` (never the name, and not through MCP's `AuthInfo`),
and the auth hook answers a `GET` or `HEAD` of any `/ui` route with `303 /ui/access/email?next=…`, except the e-mail
page and what a page loads (`EMAIL_EXEMPT_ROUTES`) and the public routes (sign-in, setup, invite, public assets), so a
new page is held by default; the rule is `logic/auth/users.ts`'s `isHeldForEmail`.
`POST`s, `/api`, `/mcp`, bearer credentials and `disabled` mode are not held. `/ui/access/email` (`routes/email.ts`,
`email-pages.ts`, its words in `email-text.ts` in en, pt and es; `controllers/auth/email.ts`) is session-only, never a
tool or an `/api` route: it adds a first e-mail without a password and changes one with it (decided from the stored
name, behind an attempt limiter of its own that counts a wrong password and an e-mail in use, the password checked
first), and ends no session, token or grant. Both forms carry the user id they were shown to, and a post for another
account is refused. A post without a password where one is needed is no guess (no strike), and a `GET` with `next` from
someone who already has an e-mail goes straight there.

**E-mails stay out of what others read.** A session principal has no `callerName`, so a change made in the browser is
recorded as via `session` with no name; reading the history also leaves out a stored browser name that looks like an
e-mail. A failed statement's message lists its bound values, so the HTTP logger's error serializer and log hook
(`composition/http-surface.ts`) drop them (`logic/auth/redact.ts`'s `withoutQueryParameters`).

**CSRF.** After authentication, an unsafe method authenticated by the session cookie (not a bearer) must declare (`Origin`, else `Referer`)
an origin in `allowedOrigins(PUBLIC_URL, Host)` — `PUBLIC_URL`, plus the request's own origin when its `Host` is
loopback; otherwise `403 forbidden_origin`. Public `POST`s are checked when the browser declares an origin. The hook
only reads the headers and translates; the decisions are pure functions in `logic/auth/` (`origin.ts`: `csrfVerdict`,
`preSessionCsrfVerdict`, `allowedOrigins`, `isLoopbackRequest`; `bearer.ts`: `credentialOf`, `bearerChallenge`; `scope.ts`: `hasScope`; `token.ts`: `evaluateToken`).

**Flows** (`controllers/auth/`, rules in `logic/auth/`, all through `runEffects`):
`issueSetupCode` (startup, and a stdio process opening the setup page), `claimOwner` (`POST /ui/setup`), `controllers/auth/first-login.ts`'s `claimFromSetup` (`POST /ui/setup`: `claimOwner`, or — on the page a stdio process opened, consent ticked — `claimOwner`'s batch plus the grant's approval for the owner, one run) and `findOpenedSetup` (that page's data: a usable code, the pending request), `claimOwnerLocally` and `resetPassword` (the CLI, below), `login`, `logout`, `authenticate` (every request;
writes nothing unless the session is stale, `SESSION_TOUCH_INTERVAL_MS`), `pruneExpiredSessions` (startup), `controllers/auth/access-tokens.ts`'s `createToken`/`revokeToken`/`revokeSignInByHash`/`authenticateToken` (above),
`controllers/auth/grants.ts`'s stdio sign-in flows (next section) and `controllers/auth/users.ts`'s user-management flows (§ User management).
`login`, `claimOwner` and `claimInvite` each stamp `users.last_login_at` in the batch that starts the session.
Hashing, randomness and the clock are injected (`AuthDeps.secrets`, `clock`, `newId`); `diplomat/auth/credentials.ts`
supplies argon2id (OWASP first-choice parameters, named constants), the session/access-token/setup-code/user-code/device-code randomness and sha256. `adapters/auth.ts` adapts the
auth entities' batches once, in `composition/auth.ts`'s `bindAuthRunEffects` (seven entities: user, session, setup code, access token, client grant, invite, instance settings); their appliers are
`versionedTableApplier`s registered at the composition root — the user and invite ones rethrow a unique-constraint race as a `VersionConflict`, so the engine re-runs the flow and it reports the real answer (`username_taken`, a replaced invite) instead of a 500. The login/logout pages and routes are
`diplomat/http/routes/auth.ts` (setup: `routes/setup.ts`) (urlencoded body parsing lives only in that route scope, so `/api` keeps refusing it),
with in-process throttling per IP, and per IP and name together (`diplomat/http/rate-limiter.ts`).

**CLI entrypoints.** `main.ts` hands any argument — `setup`, `auth`, `login`, `logout`, `users`, `key`, `db`, `demo`, `service` (`wire/in/cli.ts`'s `CliCommand`), `help`/`--help`, or
anything else — to `diplomat/cli/commands.ts` (loaded lazily, with `composition/cli.ts`, the composition root that builds its `CliIo`), which returns a process exit code; an unknown command prints the usage and exits non-zero and **never
falls through to starting a server**. `login` and `logout` are described under *Stdio sign-in* below. `commands.ts` only routes; the handlers are `commands/{auth,db,demo,key,login,service,setup,users}.ts`, and they reach the world through `CliIo` (`diplomat/cli/io.ts`) alone (`service` through `CliIo.service`, the `ServiceDeps` of this OS, built by `composition/service.ts`). `composition/cli.ts` opens the database like the server — the same `loadConfig`,
key resolution, `bootstrap` and migrations, so the owner row exists — over the engine context of
`diplomat/db/engine.ts`'s `createEngineContext` (shared with `composition/runtime.ts`) and `composition/auth.ts`'s `AUTH_APPLIERS` /
`createAuthDeps`; it starts neither HTTP nor stdio. Commands: `auth setup` and the first step of `setup [client]` run
`claimOwnerLocally` (the owner `update` of `claimOwner` — one shared `logic/auth/owner.ts` `claimedOwner` — with no setup code and no
session, and any outstanding code spent in the same batch; a claimed owner → `setup_unavailable`, reported as "already
claimed"); `auth reset-password` runs `resetPassword` (the user's hash `update`, a `remove` per session of that user, a
`revoked_at` `update` per live token of that user — one batch, other users' rows never read in). Trust model: reachable only
by someone who can open the database with its key. `commands/setup.ts`'s `runGuidedSetup(io, tool, claimOwner, signIn, profile)` claims first and writes the
client config only if the claim succeeded; with no terminal and no `--password-stdin` it fails before claiming the owner or writing the client config (the database has been opened and migrated by then).
`diplomat/cli/prompt.ts` asks the password twice with no echo (`node:readline`, a muted output stream), three tries; a TTY is
required unless the password is piped (`--password-stdin`, with `--username`, which takes an e-mail) and stdin is never read when it is a terminal.
Results go to stdout, prompts and errors to stderr; nothing prints a password.
`key export --to <file>` and `db export --to <file>` (`commands/{key,db}.ts`, ADR-033 §7) are the exception that opens the database *without* the shell: they reach it only through `CliIo.exporter` (`io.ts`'s `Exporter`, built in `composition/export.ts`), which opens it with `diplomat/db/driver.ts`'s `openDatabaseWithKey` and never runs `bootstrap`, so an export upgrades nothing. `key export` proves the key (opens the database, one read) before writing it `wx` and `0600`, refuses an existing file and a directory that is, or is under, the database's (`logic/export-destination.ts`'s `isBesideData`, applied by `export-file.ts` to real paths), and the key appears only in that file. Before it writes, `key export` is authorized by an administrator (ADR-035 §2): `commands/key.ts` needs a terminal (none → refused before the database is opened; no `--password-stdin`), checks the destination, then `key-export-approval.ts` runs `controllers/auth/key-export.ts` — `guardClaimedAdminExists` (the pure rule `logic/auth/key-export.ts`'s `hasClaimedAdmin`) and `confirmKeyExportAdmin` (`confirmedUser`, the dummy hash for an absent or unclaimed user, then `mayExportKey`: an active administrator) — over `Exporter.users` and `Exporter.stepUpSecrets`; every refusal is the same neutral `invalid_credentials`, a wrong answer waits `STEP_UP_RETRY_DELAY_MS` (`io.wait`) and is asked again up to `MAX_PROMPT_ATTEMPTS`, and a warning plus an explicit `KEY_EXPORT_CONFIRMATION_ANSWER` follow before anything is written. `db export` writes a `VACUUM INTO` snapshot through the single `safety-copy.ts` `snapshotTo` (`wx`, `0600`), removes it if the copy or the row count fails, refuses the live database file, and prints the row counts of `accounts` and `transactions` (`diplomat/db/export.ts`, which reads the snapshot on a connection of its own, without WAL).

`key import --from <file>` and `db import --from <file>` are their mirror, behind `CliIo.importer` (`io.ts`'s `Importer`, built in `composition/import.ts`); neither runs `bootstrap`, so an import migrates nothing — the next start does, after its usual safety copy. `key import` decodes the file with `logic/key-import.ts`'s `decodeKeyFile`, asks `keyImportRefusal` whether the keychain may receive a key (it may not while the keychain holds one, nor while `PATTY_DB_KEY_FILE` or `PATTY_DB_KEY` is set), proves the key against a database already at `DB_PATH` on a private copy (`countRowsOnCopy`, the demo probe's `onCopyOf`; nothing at `DB_PATH` is opened or written), and only then stores it with `storeKeychainKeyIfAbsent`, which re-checks the entry under `diplomat/db/key-lock.ts`'s `withKeyLock` (a per-user OS lock, `KEY_LOCK_PATH`) — the lock the server's own first-start generation (`resolveKeychainKey`, which re-reads under it) takes too, so neither can replace a key the other wrote; a server whose keychain already holds a key never takes it. `db import` refuses an existing `DB_PATH` and a source that is `DB_PATH` (real paths, `isDatabaseFile`), resolves the key with `findEncryptionKey` (file → env → keychain, never generating — `resolveEncryptionKey`'s generation would leave a fresh key in the keychain for a snapshot that cannot open with it), stages the snapshot once into a file beside `DB_PATH` (`wx`, `0600`; the data directory `0700`; refused if a `-wal`/`-journal` sits beside the source), proves and counts that staged file on a private copy, and publishes the same file with `link`, atomic and refusing an existing `DB_PATH`, so `DB_PATH` is never visible partial and the bytes installed are the bytes checked; the staging file is the call's own and always removed. The private-copy probe resolves a symlinked path first, so a log kept beside the link's target is copied with it. Neither command prints the key.

**Stdio sign-in.** A stdio process is spawned by whichever program the user pointed at it, so it acts as nobody until it
holds a credential — except under an explicit `PATTY_AUTH=disabled`, where it is the owner.

- *Credential, in this order* (`diplomat/mcp/stdio-session.ts`'s `createStdioSession`, built by `connectStdio` (`diplomat/mcp/stdio.ts`) from the `StdioAuth` `composition/stdio.ts` passes when `prepareAuth` returns
  a `stdio` capability — i.e. auth `required` and the transport is stdio, even with `PATTY_HTTP=false`): **`PATTY_TOKEN`** (a failure
  is an error state, never a fallback); a **keychain entry** (service `patty`, account `signin:<profile>:<dbId>` —
  `logic/auth/keychain.ts`'s `keychainAccount`, `dbId` = first 12 hex characters of sha256 of the absolute `DB_PATH`; `diplomat/auth/sign-in-store.ts`
  loads `@napi-rs/keyring` lazily and implements `controllers/deps.ts`'s `SignInStore`); else **none**. Every gated request
  re-validates the credential through `authenticateToken(…, via: stdio)`, so revocation and expiry take effect on the next call;
  a keychain entry that turns out invalid is deleted (only if it still holds that credential); a failed lookup is "could not check",
  never a sign-out.
- *Not signed in:* the first gated request starts ONE pending grant (reused until it is answered or runs out) and answers with the
  `STDIO_MESSAGES.notSignedIn` text — `PATTY: not signed in. Open <origin>/ui/connect?code=ABCD-EFGH and confirm the code ABCD-EFGH.` (plus
  `ownerUnclaimedHint` while the owner is unclaimed and no page can be opened; `notSignedInWithoutHttp` instead of the link when `PATTY_HTTP=false`). The URL carries the
  user code only; the device code, a token and every hash stay out of the URL and of every tool result. `<origin>` is `PUBLIC_URL`, else the sidecar this
  process bound (`logic/auth/origin.ts`'s `signInOrigin`, which names a non-loopback host only through `PUBLIC_URL`); when neither names a page, the session starts a **temporary
  server of its own** (the interpreter's `startPage` = `composition/sign-in/server.ts`'s `startSignInServer`: a free `localhost` port, auth required, THIS database) on the first
  not-signed-in request and closes it once the request is redeemed, denied or expired, and at shutdown. It never names the configured `HOST:PORT` it did not bind: whatever
  listens there may have opened another database, and a grant written here would never validate there. With `PATTY_HTTP=false` there is no temporary server either. The
  session polls `redeemGrant` every `GRANT_POLL_INTERVAL_MS` on an unref'd timer and on each call; a redeemed sign-in is saved to the keychain unless its duration is
  `session`, which exists in memory alone and is revoked at shutdown (`session.close()`, best effort; the 12-hour cap covers a crash).
- *The protocol* (`logic/auth/sign-in-flow.ts`; its data in `models/auth/sign-in-flow.ts`; executed by `src/composition/sign-in/interpreter.ts`): both
  edges — the stdio session and `patty login` — run ONE sign-in protocol, and every rule of it lives in `logic/auth/sign-in-flow.ts` and nowhere else:
  `nextStep(state, observation, config)` is pure and returns the new state and the effects, in order. The *state* is `idle`, `pending` (the request a person
  was asked to approve — the device code stays in memory), `signed_in` (the held credential, `ephemeral` when it lives in memory only, plus any request still
  open behind it) or one of the ends of a login (`denied`, `expired`, `cancelled`, `failed`). *Observations* are what an edge feeds (`requested`, `ticked`,
  `login_requested`, `logout_requested`, `interrupted`, `closed`, `errored`) and the answers to an effect (`credential_checked`, `saved_loaded`, `saved_cleared`,
  `owner_checked`, `page_named`, `page_served`, `grant_started`/`grant_failed`, `redeemed`, `saved`, `revoked`, `setup_opened`). *Effects* are data: the *asking* ones
  (`check_credential`, `load_saved`, `clear_saved_if`, `save_credential`, `revoke_credential`, `name_page`, `serve_page`, `start_grant`, `redeem_grant`,
  `check_owner`, `open_setup`) are answered by exactly one observation and a step ends with at most one, last; the others are `close_page`, `discard_setup`, `wait` and `present` (what the edge
  tells the person: a `Presentation`, whose words the edge owns). The interpreter (`createSignInInterpreter`; `drive` feeds an observation and runs the effects
  until nothing is left, each answer fed straight back) is built at the composition root and injected as `controllers/deps.ts`'s `SignInInterpreter`; it executes and
  reports and chooses nothing. The rules, decided once: an env token never falls back; a saved credential found invalid is cleared only if the keychain still
  holds it; `session` never reaches the keychain; a refused save is revoked again (`login`) or held in memory and revoked at close (stdio); a denied or expired
  request ends a login and, for stdio, is retired so the next request asks afresh; an unexpected failure is "could not check", never a sign-out. The state
  diagram is in `docs/auth-flows.md`.
- *The grant* (`controllers/auth/grants.ts`; rules in `logic/auth/grant.ts`): `startGrant` (device code returned once, only its sha256 stored; user code drawn
  until no pending grant holds it), `approveGrant`/`denyGrant` (browser **session only**; `approveGrant` re-asks the approver's password through `controllers/auth/step-up.ts`'s `confirmedUser`, shared with token creation and the user-management actions, so a wrong or missing one leaves the grant pending, while `denyGrant` asks for none; the grant must be pending and unexpired; the approval binds the approving user, the chosen
  scopes and the chosen duration **clamped to the instance cap** (`clampToCap`; only approvals are clamped — a sign-in already granted, or a grant approved before the cap fell, keeps its expiry), and `approved_at`; `session` is refused for a `cli` grant), `redeemGrant` (single use: it mints the `kind: stdio` token — expiry
  `signInExpiry(approved_at, duration)`, absolute and capped at `MAX_SIGN_IN_DURATION_MS` — and marks the grant `redeemed` in the same batch, so a replay is refused by the version guard; `pending`/`denied`/`expired`/`invalid` are the other answers, the
  terminal ones final), `findConsent` (the consent page's data and pre-selection: the asker's hint, else this user's `lastRedeemed` choice for this client and profile, else read-only/24 h — all clamped to the instance cap — plus `durations`, what the page may offer: `offeredDurations(channel, cap)`, nothing above `settings.max_sign_in_duration`),
  `pruneExpiredGrants` (startup: unredeemed grants past their window are deleted, and so are redeemed ones superseded by a newer approval — `logic/auth/grant.ts`'s `supersededGrants` keeps the newest per user, profile and client, the pre-selection's memory; a live pending or approved grant is never touched). The grant is a database row, so
  it works across processes.
- *The first login* (ADR-039): while the owner is unclaimed and the instructions have a page and a request to name, the protocol asks `open_setup`
  instead of presenting them. The interpreter hands it to the `SetupPage` port (`controllers/deps.ts`), built per process by
  `composition/sign-in/setup-page.ts`: unless the `BrowserLauncher` cannot open (`logic/auth/setup-launch.ts`'s `canOpenBrowser`: no HTTP, `PUBLIC_URL`
  set, or Linux with neither `DISPLAY` nor `WAYLAND_DISPLAY`), and at most once per `SETUP_REOPEN_INTERVAL_MS` (`isReopenDue`, an in-memory timestamp), it
  issues a fresh setup code and opens `pageUrl(origin, code, userCode)` — `<origin>/ui/setup#code=…&connect=…` — through `diplomat/auth/setup-launcher.ts`:
  a launcher page written `wx`, `0600`, into a per-user `0700` folder under the OS temp folder (a folder that is a link or another user's is refused),
  redirecting with `location.replace`; the OS opener (`open`, `explorer`, `xdg-open`) is spawned without a shell with the file's path as its only argument.
  `setup_opened` answers `opened` or `already_open` (the stdio message `STDIO_MESSAGES.setupOpened`, no code, no link) or `cannot_open` (the instructions
  with `ownerUnclaimedHint`). `discard_setup` deletes the launcher when the owner is found claimed, on sign-in and at close; launchers older than a setup
  code's lifetime are removed when a stdio process starts. `/ui/setup` (`diplomat/http/routes/setup.ts`, `setup-pages.ts`, `setup-text.ts`,
  `ui/setup*.html`, `ui/setup.js`): the page's one script (the policy adds `script-src 'self'`) moves the fragment into a form, clears the address bar and
  posts it (`intent=launch`); the answer is the form with the code hidden and, for a pending request (`findConsent` for the owner), the consent block,
  ticked; the submit runs `claimFromSetup` (`adapters/auth.ts`'s `setupFormToModel` keeps the approval only when ticked and whole; `logic/auth/owner.ts`'s `setupRefusalOf` decides how a refusal reads). A replaced code reads "a newer setup page was opened"; lookups by code are throttled
  per IP like the connect page's. Every word of the page is in `setup-text.ts`'s table (en, pt, es), picked by `Accept-Language` (`logic/locale.ts`'s
  `fromAcceptLanguage`).
- *The page* (`diplomat/http/routes/connect.ts`, `connect-pages.ts`, `ui/connect.html`): `GET|POST /ui/connect`, behind the session and the CSRF check
  (never public, never a bearer), the same headers and escaping as the other form pages, failed lookups throttled per IP
  (`MAX_CODE_LOOKUP_FAILURES_PER_IP`). It shows the client name/version "as reported by the client" (cleaned by `wire/in/auth.ts`'s `clientInfoOf`), the profile, the request time, the code and the
  warning; the radios come from the enums. An unknown, expired or answered code is the same neutral `invalid_grant` page.
- *Terminal:* `diplomat/cli/commands/login.ts` — `patty login [--profile] [--duration] [--scope]` runs the same protocol over the `cli` channel (flags only pre-select the page): it feeds `login_requested`, then `ticked` (or `interrupted` after Ctrl-C) while a request is open, prints what the protocol presents, and the result is kept
  in the keychain profile (revoked again if the keychain refuses); `patty logout [--profile]` revokes the saved sign-in (`revokeSignInByHash`) and deletes the entry, idempotently;
  `setup`'s last step offers the same flow for the client's profile. `src/composition/sign-in/server.ts` starts the temporary loopback app (`buildHttpApp`, auth required, a free port of `localhost` — loopback only, and a host name of its own so its session cookie, keyed by host, never replaces another PATTY's at `127.0.0.1`) that serves `/ui/connect` for the duration of the login — never a server already on `HOST:PORT`, which a healthy `/api/health` does not prove opened this database. The shared repos/appliers/runner assembly is `src/composition/runtime.ts`'s `createRuntime` (also what `composition/boot.ts` uses).

**User management.** Several people share one instance, each with a private set of finances (§ Tenancy).
There is no self-registration and an admin never learns a password:

- *Roles and status.* `UserRole` is `admin | member`. A user is `invited` (an e-mail and role, no password yet), `active` or `disabled`
  (`logic/auth/users.ts`'s `userStatus`). Users are disabled, never deleted — the foreign keys to `users` that matter (`invites`) are RESTRICT — and a disabled
  user's rows stay theirs.
- *The flows* (`controllers/auth/users.ts`, each gather → decide → persist through `runEffects`, `Actor` first; `disableUser`, `reissueInvite` and `setRole` gather facts, ask a pure plan in `logic/auth/user-plans.ts` — which rows to write, delete and revoke, as data, or a refusal — and the controller only concatenates that plan into the batch; startup also prunes unclaimed invites past their window, `pruneExpiredInvites`): `inviteUser` (inserts the unclaimed `users` row and its `invites`
  row; the plaintext code `JKMN-…` is in the response and nowhere else, only its sha256 is stored; e-mail uniqueness is checked on the normalized value),
  `reissueInvite` (a new invite for an unclaimed user; for a claimed one it is an admin-driven password reset — `password_hash` cleared and every session, token, approved sign-in request
  and stdio sign-in ended in the same batch; the previous unclaimed invite is removed in the same batch), `claimInvite` (the one public flow: the invite must be unused and unexpired,
  its user unclaimed and not disabled — otherwise the single `invalid_invite`; it `update`s the user's password, spends the invite and starts a session in one batch), `disableUser`
  (the user's `disabled_at` **and** `endingCredentials` — every session deleted, every live token and stdio sign-in revoked — in one batch), `enableUser` (clears `disabled_at` only; nothing is revived), `setRole`,
  `setSignInCap`, and the read-only `listUsers`.
- *The actor.* `models/auth/users.ts`'s `Actor` is a browser **session** (a `Principal` with `via: session`, and — for the actions that ask — the typed password) or the trusted **terminal**. `logic/auth/users.ts`'s
  `authorizeActor` is the gate every flow passes first: a `token`/`stdio`/`owner` principal is refused (`session_required`), a non-admin (a member, a disabled or password-less admin) is
  `admin_required`. The acting user is re-read from the database, so a demotion takes effect on the very next request. Step-up (invite, reissue, disable, enable, set-role, the cap) re-verifies the admin's password
  with the same cost whether or not it matches; every state-changing action re-asks (enable included); only the read-only `listUsers` does not. The terminal holds the database key, so it has no step-up and acts as no user.
- *The guards* (`logic/auth/users.ts`'s `guardAdminChange`, a table over `AdminChange = disable | demote | reissue`): nobody disables or demotes themself; no action leaves zero **active admins** (an admin with credentials and not disabled — `isActiveAdmin`).
  Because two admins can read "the other one stands" at the same moment, `logic/auth/user-plans.ts`'s plans (`planDisable`, `planReissue`, `planRole`) put every admin an action leaves standing in `UserPlan.checks`: a check asserts the row is still at the `version` the decision read, without writing it, so the second commit finds a stale version, the engine re-runs the flow and the re-run is refused. The same mechanism protects credential issuance: every issuance (`createToken`, `approveGrant`, `redeemGrant`, an invite or reissue, a login or claim) writes the user's `credentials_changed_at` (every issuance changes the credential set, so a revocation that read it earlier conflicts, in either order), and a disable or reset also expires the user's approved-but-unredeemed sign-in requests, so nothing is minted for a user after their credentials were ended. The same holds for the acting admin: every user-management flow keeps the admitted actor row (the one that authorized the request), builds its decision and its checks from that snapshot and asserts it, so a demotion or disable of the actor that lands after the admission conflicts and the flow re-runs refused; `approveGrant` likewise requires an active approver and writes their row. Checks come first in each batch, before any write.
- *Edges.* Session-only and admin-only, never a tool and never a route under `/api` or `/mcp` — a bearer token of any scope reaches none of it (and `/ui` ignores a bearer altogether).
  `diplomat/http/routes/users.ts`: `GET|POST /ui/access/users` and `POST /ui/access/users/{sign-in-cap,:id/reissue,:id/disable,:id/enable,:id/role}`, server-rendered by `user-pages.ts` / `ui/users.html`, behind the session, the CSRF check and `session.ts`'s `requireAdmin`:
  a non-admin gets Fastify's own not-found reply (`reply.callNotFound()`), the page and every form post alike, so the page does not announce itself. (A form POST to a path that really does not exist is a `415` — the urlencoded parser is registered only inside the form scopes — which is the one difference.)
  The invite result page (`ui/user-invited.html`) is the only place the code and link are rendered. `diplomat/http/routes/invite.ts`: `GET|POST /ui/access/invite` (`ui/invite.html`), public like `/ui/setup`: `Referrer-Policy: strict-origin` on every answer (never `no-referrer`: a browser then sends `Origin: null` with the form and the CSRF check would refuse every claim), rate-limited per client address, and per address and code together (`AttemptLimiter`), Origin-checked when a browser declares one, and on success a session cookie and `303` to `/ui`.
  The logger's request serializer (`composition/http-surface.ts`) replaces the value of the `code` and `who` query parameters (a caller's name can be an e-mail), also in a URL carried in `next` at any depth (`logic/auth/redact.ts`; a `next` that cannot be decoded or is nested too deep is replaced whole), since redaction paths cannot reach inside a URL. The tokens page links to the users page for an admin only. The terminal: `diplomat/cli/commands/users.ts` (`users list | invite <u> [--admin] | reissue | disable | enable | role <u> <member|admin>`),
  routed like the auth commands (`Shell.deps`/`run`, `failed`/exit codes), printing the link built from `Shell.inviteOrigin` (`PUBLIC_URL`, else the sidecar's default origin).
- *Errors.* `admin_required` (answered 404), `username_taken`, `cannot_change_self`, `last_admin`, `user_disabled`, `invalid_invite`, `unknown_user`, `password_not_set`. The messages are neutral (`AUTH_MESSAGES`); no `Remedy` is used, since the operation that fixes a refusal (enabling a user, reissuing an invite) is a button on the users page and a terminal command, never a tool or a route — each of those two edges words the next step itself (`REFUSAL_MESSAGE` in `routes/users.ts`, `REFUSAL_HINT` in `commands/users.ts`, `refusalHint` in `commands/auth.ts`).
- *The cap.* `settings.max_sign_in_duration` (`24h | 7d | 30d`, default 30 d; `SignInCap`) limits what a person may choose when approving a stdio sign-in: `findConsent` offers nothing above it and `approveGrant` clamps whatever a hand-made form posts. It never shortens a sign-in already granted.
- *Migration `0022_user_management`* only adds structure (`invites`, `users.last_login_at`, `settings.max_sign_in_duration`): it is not data-rewriting, so no safety copy is taken. *Migrations `0023_instance_settings_row` and `0024_credentials_changed_at`* insert the default settings row and add `users.credentials_changed_at`: neither rewrites data. *Migration `0025_instance_kind`* adds `settings.instance_kind` (default `standard`): not data-rewriting.

**Startup order** (`composition/boot.ts`, and every command that opens the database): `openDatabase` → `bootstrap` = **version guard** (`diplomat/db/version-guard.ts`'s `checkDatabaseNotAhead`:
the database's newest applied migration, `migration-journal.ts`'s `lastAppliedMillis`, against the newest this build's journal ships — `logic/migration.ts`'s `isDatabaseAhead`; a database that is ahead makes `bootstrap` return an error `DatabaseAhead` (`models/database.ts`), which `main.ts` and the CLI print with `databaseAheadMessage` and exit 1; nothing has been written) → safety copy (if a data-rewriting migration is pending) → migrate → seed → merchant name repair (`diplomat/db/merchant-repair.ts`'s `repairMerchants`, on the startup connection, over every user's non-transfer transactions and recurring rules: it first looks for repairs outside any transaction, so a start with nothing to repair takes no write lock for it, and otherwise looks again and writes inside one write transaction. It names, as `nameOf` would (`logic/merchant.ts`'s `repairedName`), every such row without a merchant whose description leaves something to name, and renames only a merchant PATTY chose by itself (the normalized description or its identity text, or a built-in key found anywhere in either). A merchant named on a recurring rule, a learned name, and a merchant kept after a description edit stay, unless they also have one of those shapes; categories and `merchant_category` are never touched. Not a migration because SQL cannot reproduce `normalizeMerchant`; writes only when a name changes; a failure never stops the start: the transaction changes nothing, one line with the database's reason is logged, never the query or its parameters, and the next start tries again; appends one `change_events` row per repaired user, naming the changed entities, so a server already running refreshes its dashboards; no safety copy, since each name written is derived from the row's own description) → `prepareAuth` (identity deps; prune expired sessions and grants) → connect stdio → sidecar → announce the setup code.

**Sessions.** Opaque 32-byte base64url token; `sha256(token)` stored. Sliding idle expiry of 24 hours
(`SESSION_IDLE_TTL_MS`) capped by `SESSION_ABSOLUTE_MAX_MS` from creation; `last_seen_at`/`expires_at` rewritten at most
every `SESSION_TOUCH_INTERVAL_MS`; logout deletes the row; expired rows are deleted when presented, at login and at
startup. Cookie: `HttpOnly; SameSite=Lax; Path=/; Max-Age`, `Secure` iff `PUBLIC_URL` is `https`.

**Public surface and health.** `GET /api/health` returns `{ status: 'ok', db: 'ok' | 'error', version }` through
`controllers/status.ts`'s `getHealth`, on the main port and on the proxy listener, which shares `databaseState` with `getStatus` (one DB check). `/api/status`
requires a session. The container `HEALTHCHECK` is `/api/health`.

**The database marks the demo.** `settings.instance_kind` (`standard | demo`, `models/instance.ts`'s `InstanceKind`) is the
only source of "this is a demo" — never a file name, a path or an env var. `Tenancy.instanceKind` (instance-wide, so no
principal) and `Deps.instance` both read it through `diplomat/db/repos/instance.ts`. Three things follow from it, each at
its own edge: `/api/status` and `get_status` report `demo: true`; `diplomat/http/hooks/demo-marker.ts` (an `onSend` hook)
puts a banner first in `<body>`, `[Demo]` first in `<title>` and `data-instance-kind="demo"` on every HTML document —
the shell and the auth pages alike, read from the database on each page — and `ui/app.js` keeps the prefix on the titles
it sets later; `buildMcpServer` sends `diplomat/mcp/instructions.ts`'s demo `instructions` at `initialize` (stdio reads the
kind when it connects, `/mcp` per request). A standard database gets none of the three: its `instructions` say what
PATTY holds and when to use it (`PURPOSE_INSTRUCTIONS`, English only: the agent reads it, not the person).

**A demo speaks its owner's language.** The banner text (`DEMO_BANNER_COPY`, `diplomat/http/hooks/demo-marker.ts`) and the MCP
`instructions` (`DEMO_SERVER_INSTRUCTIONS`, `diplomat/mcp/instructions.ts`) exist in `en`/`pt`/`es`, each a
`Record<Locale, …>` so a missing translation fails typecheck. The language is the owner's `user_settings.locale`
(`Tenancy.instanceLocale`, `InstanceRepo.locale`, `en` when none is stored) — a demo has one user, and the seeder sets it
from the country pack. `controllers/instance.ts`'s `instanceFactsOf` reads it only for a demo (a standard database never
asks), and both edges go through it. The `[Demo]` title prefix is the same word in all three languages and stays literal.

**The demo seed** (Feature Design 022 §4). `logic/demo/plan.ts`'s `planDemo(pack, today)` is a pure function of a fixed seed, a
`DemoPack` (`models/demo/core.ts`: everything country-specific as data — account and card names, merchants, amounts in local
terms, the trip) and today's date; it returns the whole demo as an ordered list of `DemoStep`s, one per write, dated
within the last four full months plus the current one. The four packs live in `diplomat/db/seed/demo/{br,us,mx,co}.ts`
(`DEMO_PACKS`, a `Record<DemoCountry, DemoPack>`): `br` pt/BRL (with a USD Conta Global), `us` en/USD, `mx` es/MXN, `co`
es/COP. `composition/demo/seed.ts`'s `seedDemo(db, { country, today, config })` runs the plan through the same write flows
the MCP tools run (`createAccount`, `createCreditCard`, `addAccountExpense`/`Income`, `addCardPurchase`, `createTransfer`,
`payBill`/`revertBillPayment`, `createRecurring`/`applyDueRecurring`, `createBudget`, `createTag`, `setExchangeRate`,
`setLocale`/`setBaseCurrency`) with one runner and the clock set to each step's date (`min(date, today)`); a handler table
`satisfies` a mapped type over `DemoStepKind`, so a new kind without a handler fails typecheck. There is no demo-only
write path and no raw SQL: bills, idempotency keys, classification and merchant learning behave as in real use. Rules
the plan encodes: budgets start with the data and are sized against the last full month's spend (some blown, some
comfortable); every bill whose due date has passed is paid, the secondary card's latest is paid and then reverted (so it
ends `closed`), the rest stay `open`; the trip is untagged, spans five categories and four funding sources, and names
its destination in each description; salary, rent and subscriptions are recurring rules materialized last; items dated
after today are `pending`. `seedDemo` marks the database first (`controllers/instance.ts`'s `markDemoInstance`, an
`instance_settings` update run through the auth runner), fills it, and as its very last step records completion
(`completeDemoSeed`, the same kind of update, writing `demo_seeded_at` and `demo_country`). It returns a
`DemoSeedReport` whose `status` (`DemoSeedStatus`) comes from the pure `logic/demo/plan.ts`'s `demoSeedStart(facts)`:
`seeded` (it ran), `present` (a demo with the completion marker: running it again adds nothing), `interrupted` (a demo
with data but no marker — a seed that stopped partway; nothing is written) or `not_demo` (a database that holds data and
is not marked a demo; nothing is written). An empty database, marked or not, is `fresh` and seeded. A failing step is
the `Err` track (`demoErrors.stepFailed`). `adapters/demo.ts` composes every entity's `outcomeToDb`, applied once per
flow, as `adapters/auth.ts` does for the identity flows. `logic/demo/plan.ts` also holds `resolveDemoCountry`, the
OS-locale → country default (`es-CO` → `co`, `es` → `mx`, `pt` → `br`, else `us`).

**The `demo` command** (Feature Design 022 §1–§3; `diplomat/cli/commands/demo.ts`, the `DemoShell` port in `diplomat/cli/io.ts`,
`composition/demo/shell.ts`). The constants are `models/demo/core.ts`'s `DEMO_DB_KEY` (a fixed, published 64-hex key: the data is fake
and public, so nothing is protected and nothing asks the keychain), `DEMO_PORT` (`51738`, beside the install's `51737`),
`DEMO_SERVER_NAME` (`patty-demo`) and `DEMO_ENV_VAR` (`PATTY_DEMO`, `1` = on); `config.ts` adds `DEMO_DB_PATH`
(`~/.patty/demo.db`), the `PATTY_DEMO` field and `demoConfig(dbPath)`. `PATTY_DEMO=1` is a transform in the config
schema: it sets `PATTY_DB_KEY` to the demo key and `PATTY_AUTH` to `disabled` (so the existing "disabled auth is
loopback only" refusal still applies), and setting it with a key source is a startup error. It only selects how to open the
database: `composition/boot.ts` refuses to serve a database that does not say it is a demo, on the Result track beside
`DatabaseAhead` (`DemoNotReady`; `models/startup.ts`'s `StartupRefusal` union and `startupRefusalMessage` — `main.ts`
prints the message and exits non-zero). `demoConfig` is built from scratch, never from the process environment, so the real install's
`DB_PATH`, key and port cannot leak into the demo. `DemoShell.prepare` is gather → decide → execute in the shell:
`createDemoShell` (`composition/demo/shell.ts`) is only that sequence — look, decide, delete/seed/clean up, map — and holds no
file-system or environment call of its own. *Look*: `diplomat/db/database-files.ts` resolves `canonicalPath` (real path,
resolving the nearest existing ancestor of a file that does not exist yet; one dangling link is followed; a link loop or a
chain of dangling links is `null`, treated as the real database since it cannot be shown to be anything else),
`isSymlink` (a symlink at the demo path is refused outright: probing, opening and deleting must all act on the same
file) and `probeDatabase` (a private copy of the database, its write-ahead log and its hot rollback journal opened with the demo key, never the original —
libSQL has no read-only open, and closing a connection can checkpoint a log — reading `instance_kind` and whether it
holds user data; missing / unreadable / its kind). *Decide*: the pure `logic/demo/database.ts`'s `planDemoDatabase`
(`real_database` and `not_demo` refusals — the latter also for an alias, and for a `standard` database that holds data, before anything is migrated; delete first only for a `--reset` on a database that says `demo`; `createdHere`,
whether this run owns the file) and `failureOfSeedStatus` (the seed status → the failure it is reported as). *Execute*:
the shell deletes (`removeDatabaseFiles`), bootstraps and seeds. The whole preparation — from the first probe through
seeding and cleanup — runs under a cross-process lock (`acquireDatabaseLock`: an exclusive SQLite transaction held on a small `<db>.lock`
database, so the operating system owns it — a run that dies, however it dies, releases it; there is no staleness to
detect and nothing to reclaim; the lock file is never deleted; a held lock is `busy`; stress-tested across processes in
`test/integration/demo/lock.test.ts`), so `createdHere` really
means "ours"; refusals that need no file (the real database, an alias) are answered before any lock file is created. The OS language comes from `config.ts`'s `osLocale`.
The seeder reads where it starts through `controllers/instance.ts`'s `demoSeedStatus` (the three facts → the pure
`demoSeedStart`). The real database is never opened to
look at it. A seed that returns `Err` or throws on a database this run created (the file did not exist, or `--reset` just
removed it) deletes it, so a failed first run leaves nothing; a database that was already there is not this run's to delete,
and the next run finds it `interrupted` and says `demo --reset` (`DemoFailureCode`, wording in `commands/demo.ts`, an
exhaustive table). `DemoShell.serve` then runs `runHttp(demoConfig(path))` (loaded lazily, like the stdio sidecar), so the
process stays up on `DEMO_PORT`; a taken port is `port_in_use`. `setup <client> --demo` / `--remove-demo`
(`commands/setup.ts`, `ClientConfig.addDemo`/`removeDemo`) edit only the client's `patty-demo` entry — `withDemo`
(`client-config/merge.ts`) adds `DB_PATH`, `PORT` and `PATTY_DEMO` to the client's normal entry — and never read or
write the `patty` entry, claim an owner, sign in or open a database; the flags exclude every other `setup` option. `setup <client>` on a plugin client prints the plugin's install commands and writes nothing; `--config` writes its config file as for the other clients, and `--remove-config` (used alone) takes out PATTY's own entry and skill pointers. OpenCode's JSONC config is the exception: it is edited in place (`client-config/jsonc.ts`, comments kept), its servers live at `mcp.servers.<name>`, its variables go under `environment`, and a V1 layout is refused. A client file that is not plain JSON (VS Code's comments and trailing commas) is refused and left unchanged by `--demo` / `--remove-demo`, never replaced the way a plain `setup` replaces an unusable file.

## Tool surface

77 MCP tools (contract: `docs/mcp-tools.md`), most mirrored as REST routes, both thin over the same controllers — the budget tools (Feature Designs 015 and 030) have full REST parity (`GET`/`POST /api/budgets`, `GET /api/budgets/status`, `PATCH`/`DELETE /api/budgets/:id`); `find_correlations` (Feature Design 016) is MCP-only for now, no REST mirror yet. `set/list_exchange_rates` and `set_base_currency` (ADR-026 Phase 2) have full REST parity (`GET`/`POST /api/exchange-rates`, `POST /api/exchange-rates/bulk`, `GET /api/preferences`, `POST /api/settings/base-currency`). The holdings tools (Feature Design 023 steps 1 and 2: `register_asset`, `list_assets`, `update_asset`, `delete_asset`, `set_asset_prices`, `delete_asset_price`, `open_position`, `buy_asset`, `sell_asset`, `record_split`, `record_dividend`, `list_investment_events`, `update_investment_event`, `delete_investment_event`, `get_portfolio`) have REST reads for `get_portfolio`, `list_assets` and `list_investment_events` (`GET /api/portfolio`, `/api/assets`, `/api/investment-events`, Feature Design 024) and REST writes for every write: the openings and trades (`POST /api/investment-events/open`, `/buy`, `/sell`, `/split`, `POST /api/dividends`), editing or deleting an event (`PATCH` and `DELETE /api/investment-events/:id`), and the catalog and its prices (`POST /api/assets`, `PATCH`/`DELETE /api/assets/:asset`, `POST /api/asset-prices/bulk`, `DELETE /api/assets/:asset/prices/:asOf`). **Exchange rates have no delete, on purpose:** there is one stored rate per pair and setting it again overwrites it, so a wrong rate can always be corrected. **Tools are the one surface every client gets** (Feature Design 024): anything offered as a prompt, resource or skill is also reachable through a tool — `get_workflow` for the prompts, `get_api_contract` for `patty://openapi`, `list_*` for each data resource (`list_currencies` and `list_top_merchants` exist for that), `get_dashboard_guide` for the dashboard skill, whose `SKILL.md` is a pointer (the `patty` plugin carries the pointers, Feature Design 026; `setup claude-code --config` installs them). `diplomat/mcp/tool-paths.ts` is the table and a unit test walks the registered prompts and resources against it. Client connections: `docs/mcp-clients.md`.

**Change history** (Feature Design 031): `list_changes` and `GET /api/changes` are one controller. It is the exception to create, read, update and delete: rows are created only by the recorder as a result of another write (invariant 26), there is no update (history that can be edited is not history), and the only delete removes all of it, by the person, at `/ui/access/history` (session only, the password asked again): never a tool or an `/api` route, like tokens and users. That write checks the session and the account that asked (read-version checks, so a sign-out, disable or password change in between refuses it) and removes one `history` persistable naming the number of the last change the page counted, applied by `historyClearingApplier` (`diplomat/db/repos/history.ts`: the person's changes up to it, then their actions left with none), registered beside the recorded appliers and outside the recorder, with the session and user appliers there as check-only (they refuse to write): `history` is not a `DomainEntityTag`, so clearing is not itself recorded.

**The sign-in e-mail is session-only:** `/ui/access/email` has no tool and no `/api` route, like users and tokens (§
Authentication, “The sign-in e-mail”).

**Deletes:** every delete tool and its REST route (and `revert_bill_payment` / `POST /api/bills/revert`) answers a preview until called with its confirmation (invariant 25); a REST call without one is `428 Precondition Required` with the preview as its body, the confirmation going in the JSON body. Records removed outside this mechanism, on purpose: sessions, grants, invites and tokens (session-only user and credential management, never a tool) and the CLI's `service remove` and `setup --remove*` (changes to this computer, not records).

**Proxy listener:** a transport-level exception to MCP and REST equivalence. Through `PATTY_PROXY_PORT`'s listener every read tool is reachable over MCP and no REST route is, since `/api` stays on the main port; it lists no write tool and refuses one with `proxy_writes_closed` until ADR-040 §7's conditions hold (§ HTTP sidecar).

**Hosting check:** `check_hosting` and `GET /api/hosting` call `controllers/hosting.ts`'s `check`, which gathers whether the owner login exists (`Tenancy.ownerClaimed`) and hands it, with the configured `HostingSetup` (`composition/hosting.ts`'s `hostingSetupOf`) and the asking `HostingConnection` (stdio, main port, or proxy listener with the request's `Host`; `registerMcpRoute`'s required `via` (`main` or `proxy`) names the listener, separately from `readOnly`), to the pure `logic/hosting.ts`'s `assess`, which compares hostnames only and reports a loopback `Host` (the proxy forwarded none) as `ok`. The MCP edge carries setup and connection in `McpContext.hosting`; the REST edge in `HttpContext.hosting`, always as the main port. Which of §7's write conditions this build meets is `WRITE_CONDITIONS_MET` (`models/hosting.ts`). The `service` item reads `Tenancy.service` (a `ServiceObservation` that `composition/service.ts`'s `serviceObserver` gathers on the open database; a runtime built without one reports none installed) and `logic/service/state.ts`'s `standingOf`.

**Background service is CLI-only:** `service install | remove | status` (ADR-040 §4) change this computer's OS, so like `users` and `key` they are session-only: never an MCP tool or an `/api` route. `check_hosting` reports the service's state for every client; its `install_service` and `reinstall_service` (remove, then install) remedies name those commands, which the person runs.

**Server instructions and untrusted records:** the server `instructions` start with `PURPOSE_INSTRUCTIONS` on a standard database (the demo notice on a demo one); they and the description of every tool whose result holds stored record text (a transaction, investment event, recurring rule, merchant or tag) end with `UNTRUSTED_RECORDS_NOTICE` (`diplomat/mcp/instructions.ts`, appended by `withUntrustedRecords`).

**Scopes:** every tool declares `annotations.readOnlyHint` and needs `patty:read` (read-only) or `patty:write` (`docs/mcp-tools.md` § Scopes per tool). Over HTTP the scopes are the request's principal's; over stdio they are the signed-in credential's (a read-only stdio sign-in is refused a write tool with `insufficient_scope`), and an explicit `PATTY_AUTH=disabled` run is the owner with every scope. Resources and prompts need `patty:read`.

**Transport:** controlled by `MCP_TRANSPORT` (zod enum, `config.ts`). Default is **`stdio`** — the client spawns the process; no port, no Fastify. Set `MCP_TRANSPORT=http` to start the Fastify server (REST + streamable HTTP MCP on `PORT`). Both transports connect the same `buildMcpServer(deps, version)` core; no domain code moves. (ADR-007)

## Diplomat edge organization (ADR-025)

Both diplomat edges are organized as **one named definition per route/tool/resource/prompt**, grouped in per-domain
modules mirroring `controllers/`, and registered generically. **The convention:** a new MCP tool/resource/prompt or HTTP
route is a `const` in the domain module matching its controller, added to that module's exported list; the aggregators
(`server.ts`, `routes.ts`) and the registrar never change. Definitions are declarative metadata plus a handler that
only adapts args → model, builds the flow, runs it through the scoped runner and maps the result (~10 lines); longer
is orchestration that belongs in a controller. All of `src/**` is held to the
Function-shape limits (`eslint.config.js`: 40 lines, complexity 10, depth 3, 15 statements per function); a controller
reads gather → decide → persist, the decide step being a pure `logic/` plan function, and in the shell a factory only
binds (below, and `docs/canonical/code-quality.md` § Function shape).

**MCP — `diplomat/mcp`.** `definition.ts` defines `ToolDefinition` (`{ name: ToolName, config: { title, description,
inputSchema, annotations }, handle(args, scoped, ctx) }`), `ResourceDefinition` and `PromptDefinition`, plus the
`defineTool`/`definePrompt` helpers that infer `args` from the schema. `tools/<domain>.ts` (`account`, `creditCard`,
`transaction`, `transfer`, `budget`, `recurring`, `category`, `tag`, `dashboard`, `correlations`, `aggregate`, `summary`,
`currency`, `currencyRates`, `history`, `merchant`, `reference`, `system`) declare one `const <name>Tool = defineTool(…)` per tool and export the module's list
(`accountTools`); long descriptions are named constants beside the definition (or a builder where parameterized);
`tools/index.ts` concatenates the lists into `toolDefinitions` in `tools/list` order. `resources.ts`
(`resourceDefinitions(openApiDocument)`) and `prompts.ts` (`promptDefinitions`) stay single cross-domain modules.
**`register.ts`'s `registerDefinitions(server, ctx, { prompts, resources, tools })` is the one registrar**: it registers
every definition on the server `guardScopes` wrapped, so none can bypass the scope guard, and resolves the caller's
`Scoped` (`ctx.as(extra)`, `{ deps, runEffects, runEffectsSequence, resetLocale }`) once per call — a handler never sees
`extra`. **Tool names** come from one zod enum, `ToolName` (`diplomat/mcp/tool-name.ts` — the MCP edge's own vocabulary, imported by nothing outside `diplomat/mcp`, enforced by lint): the definitions, the redirect hints in
domain errors, the scope-snapshot test and the `docs/mcp-tools.md` check (`test/unit/docs/mcp-tools.test.ts`) all use it,
and a unit test proves every name has exactly one definition. `respond.ts` holds the shared response helpers (`json`,
`jsonError`, `fromResult`, `jsonResource`); `annotations.ts` (`READ_ONLY`/`MUTATING`), `scopes.ts` (`guardScopes`,
`toolScopesOf`), `gate.ts` (the `PrincipalGate` each transport supplies) and `auth-info.ts` carry the per-tool scope;
`stdio-session.ts` is the stdio channel's identity (a presenter over the injected sign-in interpreter, split into a serial
queue, a poller and the feed step); `context.ts` defines `McpContext` (`{ version, as(extra) }`), built once in `server.ts`.
`server.ts` reduces to construction + one `registerDefinitions` call.

**HTTP — `diplomat/http`.** `hooks/<concern>.ts` holds cross-cutting request interceptors (`hooks/auth.ts`, split into
named steps — loopback owner, bearer, session, scope check), registered by `composition/http.ts` before any route;
`routes/<domain>.ts` (`account`, `category`, `creditCard` — including `Bills` alongside credit cards, same as the MCP
side — `transfer`, `recurring`, `transaction`, `tag`, `currency`, `currencyRates`, `settings`, `dashboard`, `aggregate`,
`summary`, `history`, `system`) declare one `const <verb><Noun>Route: RouteDefinition` per route (method, path, scope, tags,
summary, request/response schemas as declarative data, and a handler `(req, reply, scope)` that asks `scope()` for the
caller's scoped dependencies) and export the module's list (`accountRoutes`). Only `system` is a function
(`systemRoutes(ctx)`): its health probe uses `publicDeps` and status reports the version and the web page. Each module
declares its own `<DOMAIN>_TAG` constant(s) for its OpenAPI tag(s) (`credit-card.ts` alone has two: `CreditCards` and
`Bills`). `respond.ts` holds the shared reply and request helpers — `send`, `sendUpsert` (201 created / 200 replay),
`parse` (queries), `parseBody` and `parseBodyWithParam` (JSON bodies), `parseOrIssue`, `invalidQueryResponse`,
`unprocessable` (the one 422 shape), `pathParam`, `isConfirmed` — and the OpenAPI shorthands (`validation422`,
`notFound404`, `conflict409`, `nameParam`, `idParam`, `confirmQuery`, `CACHE_CONTROL_NO_CACHE`); no handler writes a
`reply.status(4xx).send({ error })` literal. `context.ts` defines `HttpContext`, built once in
`routes.ts`. `GET /ui`, `GET /ui/:name`, `GET /ui/assets/…` (the shell's scripts, the bundled pages'
`dashboards/<name>.js`, `bridge-allowlist.json`, the two icons and the vendored `vendor/` packages) and `GET /ui/frame/:name`
(`routes/ui-frame.ts`, an inline dashboard's sandboxed page) — browser-facing HTML/asset routes, not `RouteDefinition`s
(no OpenAPI entry) — are mounted by `routes/ui.ts`'s `registerUiRoutes(app)`, called from
`registerRoutes` alongside `mountRoutes` (ADR-027 Phase 1; see § Dashboards / `/ui` surface), its live-update stream split
into open / forward / session-recheck steps. `routes/auth.ts`'s `registerAuthRoutes` (the `/ui/login` and
`/ui/logout` pages) and `routes/setup.ts`'s `registerSetupRoutes` (`/ui/setup`; its script is one of `registerUiRoutes`' assets) — browser HTML like `routes/ui.ts`, no OpenAPI entry, mounted only when auth is `required` — are called
from `registerRoutes` too, as are `routes/tokens.ts`'s `registerTokenRoutes` (`/ui/access/tokens` pages, session-only),
`routes/history-clearing.ts`'s `registerHistoryClearingRoutes` (`/ui/access/history`, session-only),
`routes/email.ts`'s `registerEmailRoutes` (`/ui/access/email`, session-only),
`routes/users.ts`'s `registerUserRoutes` (`/ui/access/users`, session-only and admin-only) and `routes/invite.ts`'s `registerInviteRoutes` (`/ui/access/invite`, public),
and `routes/well-known.ts`'s `registerProtectedResourceMetadataRoutes` (both likewise only when auth is `required`); each
page is a named handler the registration function wires. `routes.ts` reduces to construction + aggregation:
`buildRouteDefinitions` concatenates every domain's list into the one array `mountRoutes`/`buildOpenApiDocument`
consume (§ OpenAPI contract), and `registerRoutes` mounts it, the UI shell/asset routes, and `/api/openapi.json`.

**Edges own their vocabulary; domain errors are edge-neutral.** A domain error never names a tool, a route or a CLI
command. When the fix for a rejected call is another operation, the error carries `remedy: Remedy` (`models/remedy.ts`,
a zod enum of domain operations: `pay_bill`, `revert_bill_payment`, `create_`/`update_`/`delete_credit_card`,
`update_`/`delete_account_transaction`, `update_`/`delete_card_transaction`, `create_budget`, and a delete per entity)
beside a neutral message (one constant per message, in the model); `formatAppError` stays neutral. Each edge translates
at its reply: `diplomat/mcp/remedy.ts` holds a `satisfies Record<Remedy, ToolName>` table and answers `error.hint = "use
<tool>"`; `diplomat/http/remedy.ts` holds a `satisfies Record<Remedy, { method, path }>` table that the route
definitions themselves spread (`...REMEDY_ROUTE.pay_bill`, so each path is typed once) and `replyError` answers
`error.hint = "use <METHOD /route>"`. The mechanism (`withRemedyHint`, `common/errors.ts`) drops `remedy` and adds
`hint`; an error without a remedy is untouched. A new remedy fails typecheck until both edges map it.

**Contract snapshots.** `test/unit/diplomat/http/__snapshots__/openapi.json` (the whole OpenAPI document) and
`test/unit/diplomat/mcp/__snapshots__/surface.json` (`tools/list`, resources, templates, prompts) pin the edge's
external contract, so reorganizing the edge cannot change it silently — a diff there is a behavior change.

## HTTP sidecar (ADR-013 Decision 7)

In the default **stdio** transport, the HTTP server (REST + streamable HTTP MCP, `diplomat/http`/`diplomat/mcp`) runs alongside it as a **best-effort sidecar**, so `/api` and `/ui` are reachable by default — the dashboard experience is a core feature, not an add-on the user has to discover and opt into. Composed in `src/composition/http.ts` (`buildHttpApp`, `startHttpSidecar`) and started from `composition/stdio.ts` (and, for pure HTTP, `composition/http.ts`'s `runHttp`), the composition roots — kept out of `diplomat/http`/`diplomat/mcp` so neither edge depends on the other.

- **On by default, opt-out via env:** `PATTY_HTTP` defaults to `true` (with `PORT`, default `51737` — see below), so the sidecar starts without any env var set. `PATTY_HTTP=false` is the only value that disables it (stdio-only, zero ports bound); any other value leaves it on.
- **A held port is waited for:** a bind failure never fails the process. When the port is in use it logs one line, returns at once and tries again in the background every `PORT_RETRY_MS` (`models/web-page.ts`; the same `retryUntil` loop the background service uses for the main port), so the page opens as soon as the port is free. Everything an opening at startup does also happens on a later one (`composition/stdio.ts`'s `onPageOpen`): the change relay starts, the cached languages are dropped (a relay replays nothing), sign-in links name the bound origin and the setup code is announced (no code is issued while a setup page this process opened still holds a working one: a new code would replace it. The database is asked, by the code's hash, so a code another process replaced since does not count; a failed check is logged and a new code issued). Before every retry, and when the port is first found held, it reads the background service's manifest and nothing else (`composition/service.ts`'s `serviceManifestReader`: no command is spawned and nothing probed, and a platform with no service has none): when this `PORT` is the installed background service's main or proxy port, or its manifest cannot be read, the port is the service's (ADR-040 §4, `logic/service/state.ts`'s `isInstalledOn`), so the sidecar does not wait; a service installed on other ports changes nothing. A read that throws ends the wait too. Any other bind failure is logged once and not retried. The stdio MCP connection — established before the first attempt — is never delayed or affected.
- **Status says where the page stands:** each process holds one `WebPageCause` (`composition/web-page.ts`), written by whatever serves the page (the sidecar, or `runHttp`) and read when `get_status` / `GET /api/status` is asked, through `Tenancy.webPage()`. `models/web-page.ts`'s `WEB_PAGE_BY_CAUSE` maps each cause to the payload's `webPage`: `open`, `waiting` (opening, or the port is held) or `off` (turned off, left to the background service, or failed), with one sentence when it is not open. No sentence carries the raw error, an address or a port, since the proxy listener answers them too.
- **stderr only, never stdout:** stdio carries the MCP protocol on stdout (ADR-007), so the sidecar's Fastify instance runs with `logger: false` and all sidecar messages (startup banner — including the `/ui/overview` URL so the user knows where to open the dashboard — and the waiting and bind-failure diagnostics) go through `console.error`.
- **Clean shutdown:** SIGINT/SIGTERM and stdin end/close (client disconnect) drain both the stdio server and the sidecar before the process exits: a sidecar still waiting stops waiting (without waiting for a service check in flight), and one that is binding or opening finishes and is then closed, so nothing is left listening. No setup code is issued when the shutdown has begun by the time the announcer's check of the setup page's code settles; an issuance already under way by then may still finish and be announced.
- **Pure `http` mode is unchanged:** when `MCP_TRANSPORT=http`, the Fastify server (`buildHttpApp`, default `logger: true`) is the *only* surface running, so a bind failure there stays fatal (`process.exit(1)` with an actionable message) — there is no stdio fallback to keep the process alive. This is a deliberate, documented difference from the sidecar's non-fatal handling, not a regression.
- **Loopback bind by default, configurable via `HOST` (`config.ts`; default `common/net.ts`'s `LOOPBACK_HOST`, `127.0.0.1`):** both the sidecar (`startHttpSidecar`'s `host` argument) and pure `http` mode bind `config.HOST` — the `::`/`0.0.0.0` wildcard is an explicit opt-in (a container must bind it; its port publish must stay on the host's loopback). Startup banners and the port-in-use hint print `httpOrigin(host, port)` (`common/net.ts`): a wildcard host prints `127.0.0.1`, any other host prints itself. A wildcard or LAN bind is reachable from any device on the network, not just this machine — verified empirically, not just in theory — `PATTY_AUTH` is `required` by default everywhere (§ Authentication), and `PATTY_AUTH=disabled` on a non-loopback `HOST` is a startup error. Auth is resolved once in `composition/auth.ts`'s `prepareAuth` (between `bootstrap` and the first listener): when nothing serves HTTP, or auth is disabled, it builds nothing and issues no setup code. Otherwise it builds the identity deps and prunes sessions, and returns `issueAndAnnounceSetup(boundOrigin)`, which `composition/stdio.ts`/`http.ts` call only once a server has bound: the code is issued (replacing the previous one in place) and printed then, so the banner's URL is the real one (`PORT=0`) and a process whose sidecar has not bound — another stdio server owns the port and has announced its own code — neither prints nor replaces anything until its own page opens. `localhost` may still fail to connect on systems where it resolves to IPv6 `::1`; clients should use `127.0.0.1` explicitly (`docs/mcp-clients.md`).
- **Proxy listener (`PATTY_PROXY_PORT`, `composition/proxy.ts`):** in pure `http` mode only, after the main port binds, `openProxyListener` opens a second Fastify instance on `LOOPBACK_HOST` for a private-network proxy. `buildProxyApp` registers, in order: an `onRequest` hook that answers any path no route matches with a bare `404` (before the auth hook, so nothing hints at the rest of the surface), the auth hook with the listener's `publicUrl` and its own `Secure` cookie flag, the Protected Resource Metadata routes, the public `GET /api/health` (which `service status` reads the running service's version from, since the main port may be a stdio sidecar's) and `registerMcpRoute` with `via: proxy` and `readOnly` while §7's conditions are open (`openWriteConditions`) — no other `/api` route, no `/ui` or login routes. `readOnly` builds each request's MCP server with read tools only (`tools/list` names no write tool), still refuses any request whose required scope is write with `proxy_writes_closed` after authentication, and narrows the principal's scopes to read before the tools see them. It stays closed (one stderr line) while `claimedOwnerOf` finds no owner; the check runs at start, so a claim needs a restart. A failed bind returns the `proxy_port_unavailable` `StartupRefusal`, so `main.ts` exits; it never waits. Its `trustProxy` defaults to `loopback` (`DEFAULT_PROXY_TRUST`) when `TRUST_PROXY` is unset. Shutdown closes it first, before the main app, so the remotely reachable surface goes first.
- **Background service (ADR-040 §4, `PATTY_SERVICE`):** `service install` writes `manifest.json` (`ServiceManifestSchema`, owner-only: platform, unit name, ports, `publicUrl`, `dbPath`, key file; written to a temporary file and renamed into place) and registers one unit through the `ServiceHost` port (`controllers/deps.ts`; adapters `diplomat/service/{launchd,systemd,task}.ts` over an injected `Exec`). Unit contents are pure (`logic/service/units.ts`: plist, systemd unit, task XML) and run `<node> <npx-cli.js> -y @rfc0/patty@latest` with absolute paths (this Node, `process.execPath`, and the `npx-cli.js` beside the npm that ran install, `npxCliOf`; none found is `npx_not_found`), in `SERVICE_DIRECTORY` so `npx` never resolves a local project, with `PATH` set to the Node's folder plus `/usr/bin:/bin` (npm spawns `sh`; the Task prepends the folder to `%PATH%`), `MCP_TRANSPORT=http`, the proxy settings, `PATTY_SERVICE_UPDATE_CHECK` and `PATTY_SERVICE=<platform>`. Every unit sets `HOST=127.0.0.1` and `TRUST_PROXY=loopback` (`DEFAULT_PROXY_TRUST`), so neither the main port's address nor the proxy listener's trust is inherited from the service manager, and systemd values escape `%` (and `$` in `ExecStart`), with `WorkingDirectory=` unquoted. launchd restarts on `KeepAlive.SuccessfulExit=false`, systemd on `Restart=on-failure` after `RestartSec`. In that process the main port is not fatal: `runHttp` starts the change relay right after boot (both listeners serve that runtime), `bindMainPort` answers `false` on `EADDRINUSE`, `runHttp` opens the proxy listener at once and `retryUntil` tries it every `PORT_RETRY_MS` until it binds or the shutdown aborts `closing`; sidecars leave the port to it as above, and `get_status` there reports the page `waiting` until the main port binds. Once the proxy listener is open, `watchIfService` starts `startServiceWatch` (`composition/service-watch.ts`): every `SERVICE_DATABASE_CHECK_INTERVAL_MS` it runs the version guard (`checkDatabaseNotAheadOf`, against the newest migration read once at start, since a newer install may replace the journal on disk), and, unless `PATTY_SERVICE_UPDATE_CHECK=off`, `SERVICE_LATEST_FIRST_CHECK_MS` after start and then every `SERVICE_LATEST_CHECK_INTERVAL_MS` (each plus a random jitter below `SERVICE_LATEST_CHECK_JITTER_MS`) it reads npm's latest (`diplomat/service/npm.ts`, within `SERVICE_LATEST_CHECK_TIMEOUT_MS`). `isNewerPublished` compares; a failed or throwing read logs once per failure streak and changes nothing. A reason logs one line and runs the http shutdown with `SERVICE_RESTART_EXIT_CODE` (the watch stops, the proxy listener closes first, in-flight requests finish). Both timers are unref'd. In the service, both listeners also register `diplomat/http/hooks/write-guard.ts` (`registerWriteGuard`, a `preHandler` after the auth hook): every write (`isWriteRequest`: a REST method other than GET, HEAD or OPTIONS, or an MCP body holding a `tools/call`) first asks the watch's `isWriteRefused`, which runs the database check; ahead, the service hands over at once and the write, and every later one, gets `503` `restarting` with a message that names no command. A service whose `boot` is refused with `database_ahead` (`boot` closes the database first) does not exit: `runHttp` calls `waitIfServiceBehind`, which writes `waiting.json` (its version) in `SERVICE_DIRECTORY`, opens no listener and asks npm every `SERVICE_WAITING_CHECK_INTERVAL_MS` on a ref'd timer, with the same timeout and failure-streak logging; a newer version removes the file and exits with `SERVICE_RESTART_EXIT_CODE`, a signal removes it and exits 0. `observe` reports a running service that does not answer its health probe but left `waiting.json` as `waiting` (`ServiceState.waiting_for_newer`); a service that starts serving removes the file. `install` decodes `--public-url` and `--proxy-port` with the same rules the service's own start applies (`models/proxy-listener.ts`'s `isPublicOrigin`, `TcpPort`), refuses the main port as the proxy port and a main port outside 1–65535 (`main_port_invalid`), and treats the keychain as a key source only when it holds a key and this process's key did not come from `PATTY_DB_KEY`/`PATTY_DB_KEY_FILE`, since the unit starts without that environment. It decides in three steps: `installRefusal` (manifest, ports, linger and key choices: nothing read from the database), then the proof of the key file it is given (refused inside `dirname(DB_PATH)` or `SERVICE_DIRECTORY`, by its named and its resolved path, each with its own reason; then the shared-mode check; then a copy of the database opened with it), and only then `ownerRefusal`, read with that key, since the owner is unreadable without a usable key. Service commands read the database unmigrated (`readUnmigrated`), so they never migrate under a running service; they only find a key (`findEncryptionKey`) and never create a keychain one. `status` and `check_hosting` observe the unit (`observe`) and, when it runs, the version it reports on its proxy port's `/api/health` (`diplomat/service/health.ts`). `readManifest` never throws: it answers `ManifestRead` (`absent`, `unreadable` with a reason, `found`); an unreadable one ends `status` with the repair and warns in `check_hosting` (`reinstall_service`) whether or not the service runs, is refused by `install` and no obstacle to `remove`, which finds the unit from the platform (`pathOf`) and waits up to `SERVICE_STOP_WAIT_MS` for the process to exit. The Windows Task service is experimental (issue #364). No service command runs while `DB_PATH` is inside `SERVICE_DIRECTORY` (`serviceDeps` answers `database_in_service_folder`), since `remove` deletes there. `check_hosting`'s service item treats an absent service as fine only when the reporting process serves the proxy listener itself (`HostingSetup.servesProxyListener`, set by the http and proxy compositions); a stdio sidecar with a proxy configured warns `install_service`; an installed service that is not running warns `reinstall_service`; one waiting for a newer version warns with no remedy.
- **Default `PORT` differs by run mode, deliberately:** the published package (`config.ts`'s `DEFAULT_PORT`) defaults to `51737`, chosen because it sits in IANA's dynamic/private range (49152-65535) — never assigned to a registered service — rather than a common Node/Fastify/React dev-server port like 3000/3001/8080, which would maximize collision risk with other software on a typical machine. `npm run dev` overrides `PORT` back to the familiar `3001` (`package.json`), so a contributor's local dev instance never collides with an already-running installed instance on the published default. The two values are independent knobs, not a `NODE_ENV`-style branch in `config.ts` — only the npm script differs.

## Distribution: container image

Besides the npm package, the repo ships an image (`Dockerfile`, `compose.yaml`; published to `ghcr.io/rafaelfcarneiro/patty`, multi-arch, tagged like the npm version plus `latest`). Image defaults: `MCP_TRANSPORT=http`, `HOST=0.0.0.0`, `PORT=51737`, `DB_PATH=/data/patty.db`, `NODE_ENV=production`; runs as the non-root `node` user behind `tini`; `/data` (a volume) is the only writable path, the root filesystem is mountable read-only (`compose.yaml` does) with `/tmp` as tmpfs. The encryption key is never in the image or the volume: it arrives as a file (`PATTY_DB_KEY_FILE`, a Docker secret), and startup fails fast without a key source. CI and release build `FROM` a GHCR mirror of the Docker Hub base image (falling back to Docker Hub when it is unavailable — `docs/releasing.md` § Base-image mirror), because Docker Hub rate-limits anonymous pulls from shared runners. The healthcheck is `GET /api/health` (public; `db: ok` is required). `HOST=0.0.0.0` makes auth `required`: the first start prints a one-time setup code to the container log, and `/ui/setup` claims the owner (§ Authentication). Exactly one container per volume (SQLite, in-process change bus and scheduler). Every shipped example still publishes the port on host loopback only (`127.0.0.1:51737:51737`): the container speaks plain HTTP. MCP clients and scripts authenticate `/mcp` and `/api` with a personal access token (`Authorization: Bearer ptk_…`, § Authentication). `src/` is identical for npm and container runs; the build/publish pipeline is in `docs/releasing.md`.

## OpenAPI contract (ADR-013 Phase A)

Every REST route is declared exactly once, in its domain module under `diplomat/http/routes/` (§ Diplomat edge organization), and concatenated by `diplomat/http/routes.ts`'s `buildRouteDefinitions(deps, version)` into a single array where each entry carries its method, path, `wire/in`/`wire/out`/`models`-derived request/response schemas, **and** its real handler together. There is no second, hand-maintained list to fall out of sync: `mountRoutes` (`diplomat/http/openapi.ts`) mounts the array on Fastify, and `buildOpenApiDocument` documents the same array via `@asteasolutions/zod-to-openapi`'s `OpenApiGeneratorV3` — neither function depends on the other, so a route that's mounted is, by construction, the same route that's documented. (An earlier version of this kept the route list and the OpenAPI registry as two separate, manually-synced files; that duplication was the actual defect, not something a parity test should merely detect after the fact — so the design was collapsed to one array instead. A unit test (`test/unit/diplomat/http/openapi.test.ts`) still checks the two consumers agree, mainly to guard against a future route being mounted by hand outside the array.)

The same document is exposed as the MCP resource `patty://openapi` (`diplomat/mcp/resources.ts`), so a tools/resource-only agent — including under the **stdio** transport, which never starts Fastify — can read the contract without an HTTP round-trip. This is the first MCP resource in the app (as opposed to tools). It calls `buildOpenApiDocument(buildRouteDefinitions(deps, version), version)` directly: building the array only constructs handler closures (never invokes them), so it needs no live Fastify instance. `diplomat/mcp` importing `buildRouteDefinitions`/`buildOpenApiDocument` from `diplomat/http` and `ui-files.ts` (the packaged dashboard guide, handed to the tools through `McpContext`), is a narrow, documented exception to the dependency table (§ Dependency direction) — both are deterministic, no-business-logic builders, the same category of shared artifact both diplomats already import (wire schemas, models).

`diplomat/http/openapi.ts` holds only routing/doc-generation mechanics (`RouteDefinition`, `mountRoutes`, `buildOpenApiDocument`) — no wire schemas. Response shapes with no dedicated `wire/out` schema before this change (e.g. `BillView`, `ApplyDueResult`, the shared `{ error }` envelopes for 404/409/422) got new small `wire/out` schemas (`wire/out/{bills,recurring,creditCards,common,errors}.ts`), same as any other response shape; request-side generic path-param/query shapes (`name`, `id`, `confirmation`) got `wire/in/common.ts`. Unlike request schemas, these response schemas are not zod-validated at runtime (routes never parse their own outbound payloads), so they are best-effort documentation, not an enforced contract.

## Reference resources (Feature Design 018)

`patty://categories`/`accounts`/`tags`/`credit-cards` (`diplomat/mcp/resources.ts`) are read-only, static-URI MCP resources that reuse the matching `list_*` read controller verbatim and serialize its result — the resource and its tool can never disagree, same principle as `patty://openapi` reusing `buildOpenApiDocument`. `patty://merchants/top` is the one addition with a new read path: `MerchantsRepo.top(limit)` (`diplomat/db/repos/merchants.ts`) groups effective, non-transfer transactions by `merchant_key`, resolves each merchant's dominant category (by transaction frequency, ties broken alphabetically), orders by count descending, and caps at `DEFAULT_TOP_MERCHANTS_LIMIT` (`models/merchant.ts`, 20) — a `controllers/merchants.ts#topMerchants` locale-resolves the category name before the resource serializes it. No `ResourceTemplate`/caller-supplied limit — it's a vocabulary list, not a tunable report. `patty://currencies` (ADR-026 Phase 1) mirrors `GET /api/currencies` — both call `controllers/currencies.ts#listCurrencies` (`CurrenciesRepo.list()`, `diplomat/db/repos/currencies.ts`) — rather than a `list_*` tool, since there is no MCP write-side counterpart for currencies (a seeded reference table, never user-mutated): `{code, symbol, name, decimals}` per currency, the metadata a client needs to format a code `Intl.NumberFormat`'s currency mode can't handle correctly — `USDC` throws (4 letters fail its syntax check) but `BTC` doesn't (3 letters pass, then it's silently mis-formatted with fiat-shaped precision and no real symbol) — so detection must be explicit (`Intl.supportedValuesOf('currency')`), not try/catch; see `ui/money.js` (`docs/ui.md`). `patty://exchange-rates` (ADR-026 Phase 2) mirrors `GET /api/exchange-rates`/`list_exchange_rates` — the raw cached `currency_rates` table, each entry with its own `asOf`; staleness is not evaluated at this resource, only by `logic/currency-rate.ts`'s `convert` when a consumer reads it (`get_account_balances`, ADR-026 Phase 3).

## Guided-workflow prompts (Feature Design 019)

The MCP surface also includes `server.registerPrompt` templates (`monthly_review`, `budget_checkup`, `import_statement`, `refresh_quotes`, `tour` — definitions in `diplomat/mcp/prompts.ts`'s `promptDefinitions`, registered by `registerDefinitions` from `buildMcpServer`): orchestration prose, not a new data path. Each returns a `{ messages }` result instructing the model which existing tools to call and how to narrate the outcome. The first three touch no database. `tour` takes no arguments (a definition without `argsSchema` registers so the client sends no `arguments` object) and reads the instance marker, the owner's language and base currency through `controllers/demo/tour.ts`'s `getTourContext`; `logic/demo/tour.ts` decides the context (the demo's country as the seeder recorded it in `settings.demo_country`, else, for a demo seeded before that, the country of its base currency, then the language's default; the sample statement dated before today) from `models/demo/tour.ts`'s `TOUR_FACTS` — which the country packs also take their trip destination from, so the prompt and the seeded trip cannot disagree — and `diplomat/mcp/tour.ts` renders the six steps in `en`/`pt`/`es` (`Record<Locale, …>`). A standard database gets only a pointer to the demo.

## Dashboards / `/ui` surface (ADR-013, ADR-027)

The browser dashboard surface — the app shell, dashboard **content fragments**, the `source: inline|file`
discriminator (default dashboards are git-versioned `.html` files under `ui/dashboards/`, each with its script in
`<name>.js` beside the markup; customs are DB-
`inline`, and `save_dashboard` is **always** `inline` so path-traversal is structurally impossible), bootstrap
reconciliation, the management flows (`save`/`delete`/`rename`, all FC/IS), and entity-tagged **SSE** live-update
fed by the `runEffects` post-commit hook — is documented in full in **`docs/ui.md`**. One of the built-in dashboards, `activity`, is where the person reads the change history (Feature Design 031) through `GET /api/changes`. The `dashboards` table
shape is in § Relational schema; decisions + rationale are in ADR-013 and ADR-027.

**Sandbox as built (ADR-041, step 1).** An agent-saved (`inline`) dashboard runs only in `<iframe sandbox="allow-scripts">`
(`GET /ui/frame/:name`, its own CSP and `Connection-Allowlist: (response-origin)`, which Chromium 152+ enforces against
WebRTC and preconnect): an opaque origin with no cookie, no storage and no `/api`. Its data comes only
through the bridge's `PATTY.get`, which the shell checks against `READ_ALLOWLIST` (`models/dashboard-bridge.ts`); a
classification test fails when a new GET route is in neither the allowlist nor `EXCLUDED_READS`. The frame page carries
settings only (locale, base currency, currencies), never a record, and the bridge reads only: there is no write
message. The shell picks frame or injection by `source`: `inline` is framed, a bundled `file` dashboard is injected.

## Data conventions

One line per convention; the mechanics are in the section named. Conventions with no home elsewhere are stated here in full.

- **Identifiers**: `crypto.randomUUID()`; seeded rows use stable slugs (`cat-food`); dates are `YYYY-MM-DD`, and month/year filters become `date >= from AND date < to` — § Conventions in this repo.
- **Amounts** are positive numbers in full units (reais, dollars); `type` (`expense`/`income`) carries the sign.
- **Locale, base currency**: per-user `user_settings`. The display locale resolves `PATTY_LOCALE` → the user's stored locale → `en`, and localized names are read-time (`names?.[locale] ?? name`); the base currency is the user's explicit `base_currency`, else derived from the **stored** locale — `PATTY_LOCALE` never changes it — Invariants 3, 13, 14.
- **Currency**: BRL, USD, MXN, COP, USDC, BTC; each account carries one, transactions denormalize it; summaries group per currency and never convert implicitly (opt-in `displayCurrency` totals and read-time valuation are the only conversion); rounding uses the currency's own `decimals` — Invariant 3.
- **Idempotency**: `UNIQUE(user_id, idempotency_key)`, a domain-derived key (never caller-supplied) that reads the description as its identity text, not as the merchant name, `rowsAffected === 0` means duplicate — Invariant 1.
- **Provenance**: an MCP-created transaction stores its natural-language `rawInput`.
- **Classification**: `classificationMethod` (`rule|history|user|none`) and `confidence` on every transaction; merchant knowledge in `merchant_category` — Invariant 5.
- **Transaction status**: `pending | effective`; only `effective` counts toward balances and summaries; omitted `status` defaults by date (future → `pending`, otherwise `effective`), an explicit `status` wins; classification ignores status — Invariants 4, 20.
- **Balances** are derived, never stored, and include the dated cash legs of trades; projection is opt-in via `projectedAsOf` on `get_account_balances` — Invariant 4.
- **Transfers**: one `type: 'transfer'` row with both `from_account_id` and `to_account_id`, same currency, excluded from summaries and classification — Invariant 2.
- **Credit cards**: a transaction references its card and the cycle's bill (auto-created `open` from `closingDay`); a bill payment is the transfer `pay_bill` creates, never an expense (it would double-count) — Invariant 8.
- **Recurring**: `recurring_rules.next_due`, materialized by `apply_due_recurring` with stable keys `rec-<ruleId>-<date>` — `docs/write-path.md`.
- **Bulk import**: each line's key is derived by the single-add flow it dispatches to, against that line's own account/card and currency decimals; confidence below 0.6 flags `needs_review`, never blocks — `docs/write-path.md`.
- **Holdings**: a position is derived from investment events, never stored; a missing price or rate is null and excluded from totals; a split's identity is its asset, date and gcd-reduced ratio (its idempotency key adds the account) — Invariant 24.
- **Demo marker**: `settings.instance_kind` is the only source of "this is a demo" — the paragraph "The database marks the demo" in this document (`docs/demo.md` covers using the demo).
- **Tenancy and identity**: every owned row carries `user_id`; the owner is created by migration and claimed, every other user comes from an invite — § Tenancy (ADR-033 §5), Invariant 23, `docs/auth.md`.
- **Tool scopes**: every MCP tool declares `annotations.readOnlyHint` (its single scope source) and every `RouteDefinition` a `scope`; `guardScopes` (`diplomat/mcp/scopes.ts`) refuses a tool without it — § Authentication.
- **SQL** uses Drizzle's parameterized API or the `sql` tag; user input is never interpolated — Invariant 11.

## Conventions in this repo

How this repository binds the agnostic principles in `docs/canonical/` (`code-quality.md`, `code-style.md`,
`diplomatic-architecture.md`, `functional-core-imperative-shell.md`). Each line states a binding — a library, a
location, a lint rule or a limit — not the principle behind it.

- No file or folder in `src/controllers`, `src/logic` or `src/models` is named shared, helpers, utils, common or misc; `test/unit/architecture/domain-module-names.test.ts` fails on each.
- An exported const or function in `src/logic`, `src/controllers` or `src/adapters` repeats no word of its file's name or its domain folder's name (kebab-case words, singular and plural alike, camelCase and `SCREAMING_CASE` split); `test/unit/architecture/exported-names.test.ts` fails on a new violation. Today's violations are the baseline `exported-names.baseline.json`: a rename removes its entry, the test fails on an entry that no longer violates, so the list only shrinks. A domain term that is not the module's context goes in the test's `ALLOWED_TERMS` with a reason.

### Libraries per concern

| Concern | Choice | ADR |
|---|---|---|
| Schemas, boundary decoding, domain types (`z.infer`) | zod — `models/`, `wire/` | — |
| Fallible control flow | neverthrow — `ResultAsync`, `safeTry` generators in controllers | 001, 003 |
| `guard` / `okOr` combinators | `common/result.ts` | 003 |
| Data reshaping (≥2 stages, grouping) | remeda — `R.pipe`, `groupBy`, `countBy`, … (table below) | 003 |
| Dual-calling helpers (plain call and pipe) | remeda `purry` | — |
| Effect engine (`runEffects`, `Persistable`, `INITIAL_VERSION`, `VersionConflict`, change bus) | `@rfc0/effect-runner`; the SQLite port is `diplomat/db` | 031 |

Preferred remeda helpers (canonical `code-quality.md` § Declarative over imperative):

| Instead of… | Use… |
|---|---|
| counter in a loop | `R.countBy` |
| `reduce` building an object | `R.groupBy`, `R.mapValues`, `R.sumBy` |
| `a \|\| b \|\| c` / `a && b && c` over predicates | `R.anyPass` / `R.allPass` |
| chained `.filter().map().sort()` | `R.pipe` |
| `{...a, ...b, ...c}` | `R.mergeAll` |
| `.filter(fn)[0]`, `find(fn) ?? x` | `R.firstBy` / `R.find` |
| `switch` that only transforms a value | `R.conditional` |
| `() => fixedValue` | `R.constant` |

### Where shared helpers live

- Result combinators `guard`/`okOr`: `common/result.ts`. Name resolution (`resolveAccountRef`, `resolveCategoryRef`,
  `resolveCardRef`): `controllers/resolve.ts`, which is frozen pending #345; new shared steps follow the CLAUDE.md rule. Controller ports (`Deps`, read-only): `controllers/deps.ts`.
- `Persistable` builders (`insert`/`update`/`remove`): `logic/persistence.ts`; the `PersistOp` enum they set is owned by `@rfc0/effect-runner`.
- Entity tags (`ACCOUNT_ENTITY_TAG`, …): each entity's own `models/` file. Appliers: beside the entity's repo in
  `diplomat/db/repos/`, registered once at the composition root (`docs/write-path.md`). Model → row adaptation
  (`outcomeToDb`) happens once, in the edge handler.
- Applier choice follows who the table belongs to, not a `user_id` column alone. A tenant-owned table with the
  `id`/`version` shape uses `ownedTableApplier(table, userId)` (built per user by `runEffectsFor(principal)`: inserts
  stamp the user; updates, deletes and checks add `AND user_id = :me`). Anything else keeps its own applier: a
  hand-written scoped one, an unscoped identity applier (the auth flows act across users), or one for key-only or
  shared data. The authoritative list is the registries — `src/composition/runtime.ts` (per-user) and
  `AUTH_APPLIERS` in `src/composition/auth.ts` — not this document. A new tenant-owned table also needs `user_id`, a
  scoped repo, a row in the isolation suite (`test/integration/tenancy/`) and a line in the tenancy map — see § Tenancy.
- Error payloads: `<entity>Errors` colocated on the entity model, typed against `models/error.ts` (ADR-012); models never
  import the composed `AppError`.
- Schema naming: `XSchema` for the zod value, bare `X` for the inferred type. Core schemas compose up with `.extend`;
  never put an aggregate-specific field on the shared core for other aggregates to `.omit` away (ADR-019) — omitting a
  create-only discriminator or statement-level field from a derived input schema is fine. Domain integrity defaults live on the model; convenience defaults on `wire/in` via `.extend`.
- Edge definitions: one named `RouteDefinition` / `defineTool(…)` per route / tool in
  `diplomat/http/routes/<domain>.ts` / `diplomat/mcp/tools/<domain>.ts`; `ToolName` (`diplomat/mcp/tool-name.ts`) is
  lint-restricted to the MCP edge (ADR-025; § Diplomat edge organization).
- Wire contracts: `wire/in`, `wire/out`, `wire/db` — never in `models/`.

### Lint enforcement (`eslint.config.js`)

| Rule | Scope | Limit / effect |
|---|---|---|
| Imperative constructs (`for`, `for…of`, `for…in`, `while`, `do…while`, `let`, `.push(`) | `src/logic/`, `src/controllers/`, `src/adapters/` | error; `diplomat/**` and `composition/**` exempt |
| Function shape | all of `src/**` | 40 lines, complexity 10, depth 3, 15 statements |
| Switch size | all of `src/**` | `SwitchStatement > SwitchCase:nth-child(7)` is an error → use a `satisfies Record<Kind, …>` table |
| kebab-case file and folder names (`eslint-plugin-check-file`) | `src/`, `test/`, `scripts/`, `ui/` | error |
| `@typescript-eslint/consistent-type-imports` | `src/**`, `test/**` | `import { a, type B }` |
| `no-duplicate-imports` | `src/**`, `test/**` | one import per module |

### Folder and test layout

- Layers under `src/`: `adapters/`, `controllers/`, `diplomat/{http,mcp,db}/`, `logic/`, `models/`, `wire/{in,out,db}/`,
  `composition/`, `main.ts`, `config.ts`. ESM with NodeNext: relative imports end in `.js`.
- A domain with more than one file in a layer gets a folder in that layer and its files drop the folder's name:
  `logic/demo/plan.ts`, `logic/demo/database.ts` (not `logic/demo.ts`, `logic/demo-database.ts`); likewise
  `controllers/auth/`, `models/demo/`; the holdings domain (Feature Design 023) is `logic/investment/{positions,splits,idempotency,ratio,opening,events,trades,dividends,legs,conversion,valuation,net-worth,asset}.ts`, `models/investment/{core,asset}.ts` and `controllers/investment/{assets,events,trades,dividends,portfolio}.ts`. A layer holds only what it is for: types live in `models/` (`controllers/deps.ts`, the dependency ports file, is the one exception), so `logic/` and `controllers/` hold functions and constants.
- Tests live under `test/unit/` and `test/integration/` in a mirrored path, never colocated (the vitest configs scan only
  those folders, so `src/**/*.test.ts` silently never runs). Every `logic/` function has a mirrored
  `test/unit/logic/*.test.ts`; shared fixtures are in `test/unit/fixtures/`.
- Identifiers: `deps.newId()` (`crypto.randomUUID()`); seeds use stable slugs (`cat-transport`). Dates are
  `YYYY-MM-DD`, month math in `logic/period.ts` / `logic/recurring.ts`. User-facing strings may be Portuguese; identifiers
  and comments are English.

### ADR behind each binding

- ADR-001 — neverthrow for Result types; ADR-003 — remeda for data reshaping.
- ADR-012 — expected-error payloads live with the entity.
- ADR-019 — core schemas compose up (`.extend`), not down (`.omit`).
- ADR-021 — write path returns `{ persist, response }`; the shell applies it.
- ADR-025 — diplomat edge organization.
- ADR-031 — effect engine is the external `@rfc0/effect-runner`.

## ADR index

- ADR-001: neverthrow for Result (reaffirmed vs fp-ts/Effect/Ramda)
- ADR-002: transfers are transactions with type 'transfer'
- ADR-003: remeda for declarative data transformation, with scope boundary
- ADR-004: local-first relational SQLite via libSQL (replaces Neo4j)
- ADR-005: OS keychain (`@napi-rs/keyring`) for encryption key storage
- ADR-006: Drizzle ORM for schema definition and migrations
- ADR-007: stdio as the default MCP transport, HTTP opt-in
- ADR-008: seed data lives in `diplomat/db/seed`; the domain never depends on it
- ADR-009: localized content lives on the entity (JSON `names`); i18n catalogs are for chrome only
- ADR-010: credit cards are liability accounts (1:1 internal `credit` account per card)
- ADR-011: safe composition of dynamic aggregation queries (whitelist enum→fragment maps + parameter binding)
- ADR-012: per-model error definitions; `common` composes `AppError` (supersedes the type-only `AppError` import exception)
- ADR-013: LLM-generated data-less local dashboards over the HTTP API
- ADR-014: cursor pagination + whitelisted ordering for collection endpoints (`search_transactions` first mover)
- ADR-015: multi-write unit-of-work for transactional multi-step writes — **rejected** (superseded by ADR-016 before implementation)
- ADR-016: domain/context boundaries — aggregate ownership (credit-card, account) over a shared transaction core
- ADR-017: no god write flows — bounded-context ownership for every transaction mutation (extends ADR-016; ownership discriminator revised by ADR-020)
- ADR-018: atomic bill payment via a transactional repo write — **superseded by ADR-021** before implementation
- ADR-019: minimal transaction core — aggregates `.extend` the shared movement schema up, never `.omit` it down
- ADR-020: transaction ownership by account type, not structural field-presence (revises ADR-017's union rule)
- ADR-021: functional core / imperative shell for the write path — controllers return the write as data; a generic versioned unit of work applies it (supersedes ADR-018)
- ADR-022: the shell's executor is a generic effect runner (`runEffects`/`runEffectsSequence`) — single atomic unit or sequence of independent units (renames/extends ADR-021)
- ADR-023: an applier decides nothing and performs no reads — merchant/tag/learning decisions move into the core; idempotency is the engine's, opted into per-insert by the envelope's own key presence against a fixed dedup column (extends ADR-021/022; column convention fixed by ADR-029 Phase 2b)
- ADR-024: local SQLite concurrency posture — WAL + `SQLITE_BUSY` retryable in `runEffects`; multi-client use steered to the HTTP transport (ADR-007); §2 (`busy_timeout`) revised by ADR-038
- ADR-025: diplomat edge organization — MCP tools/resources/prompts and HTTP routes in per-domain modules mirroring `controllers/`; entrypoints only aggregate
- ADR-026: multi-currency valuation — crypto (USDC, BTC) first-class, agent-refreshed `currency_rates` table, `user_settings.base_currency` (per user since ADR-033 Phase 4), read-time conversion on `get_account_balances`; relaxes no-implicit-conversion for **valuation** only (**accepted, complete**; Phase 1 — crypto currencies — complete, Phase 2 — `currency_rates`/`base_currency`/the pure conversion helper — complete, Phase 3 — `get_account_balances` valuation, controller-orchestrated per ADR-028 — complete). Follow-on Feature Design 021 (opt-in `displayCurrency` grand totals on the other per-currency reads) — Phase 1 (`get_spending_summary`), Phase 2 (`get_budget_status`), and Phase 3 (`find_correlations`) all complete.
- ADR-027: UI app shell — shared shell hosting dashboard **content fragments**; `source: inline|file` discriminator (defaults are git-versioned files, customs stay inline, `save_dashboard` always inline); entity-tagged **SSE** live-update (the change bus itself is `@rfc0/effect-runner`'s `createChangeBus`; PATTY owns only the SSE forwarding + composition-root wiring); same Fastify, no build (extends/revises ADR-013; see `docs/ui.md`)
- ADR-028: read-side cross-aggregate correlation lives in controllers, not repos — refines ADR-011 (aggregation stays in the repo; correlating two aggregates does not); transaction "what counts" predicates single-sourced (`txPredicates`); applied to `get_budget_status` (phase 2) and `find_correlations`' `budget_fit` (phase 3, complete) — `budgetTargetMatch` fully retired
- ADR-029: managed-entity persistence contract — an engine-owned base for id/version/idempotency, and the seam for a future DB-agnostic effect engine; refines ADR-021/022/023, realizes #134 (accepted; Phase 1 — `PersistenceMeta`/`withPersistenceMeta`, one declaration home for the version token — complete; Phase 2 — idempotency key onto the `insert` envelope, dropped from `TransactionSchema` — complete; Phase 2b — domain-owned hashed key over the full deterministic identity (funding source included), caller supplies only an optional `discriminator`, fixed `idempotencyKey` dedup column by convention — complete)
- ADR-030: extract the effect engine into a DB-agnostic core behind an explicit adapter port — delivers ADR-029 Phase 3 at the agreed 3a scope, SQLite stays the sole adapter (Postgres/3b is its own future ADR); refines/extends ADR-021/022/023 (accepted; Phase 1 — the port seam in place, still inside `diplomat/db`: `TransactionRunner`/`isTransientContention` injected in place of a direct `Db`/`isSqliteBusy` dependency, `runEffects`/`runEffectsSequence`/`EntityApplier`/`ApplierRegistry`/`ReadBack` generic over an opaque `Tx`, behavior-preserving — complete; Phase 2 — relocated the driver-free core and the `Persistable`/`PersistenceMeta` data contract to `src/effects/`, decoupled the engine from PATTY's error taxonomy (generic over an injected `conflictError` factory), `diplomat/db` is now the SQLite adapter (`versionedTableApplier`), lint-enforced dependency isolation — complete; Phase 3 (repo/package lift-out) — delivered by ADR-031; 3b (Postgres adapter) — deferred, own ADR)
- ADR-031: the effect engine lives in its own repository and is consumed as the published `@rfc0/effect-runner` package (MIT, npmjs.com, semver-governed port) — PATTY keeps only the SQLite adapter (`diplomat/db`) (accepted; complete)
- ADR-032: Docker distribution — container image on GHCR, HTTP transport by default, SQLite on a volume; `HOST`, `PATTY_DB_KEY_FILE`, fail-fast key resolution and lazy keychain import (accepted; Phase 1 — container-ready runtime — complete, Phase 2 — image/CI/publish — complete)
- ADR-033: authentication and multi-user — identity (owner row by migration, password login, sessions, setup code), personal access tokens, in-process OAuth 2.1 AS for MCP, per-user tenancy; phased (accepted; Phase 1 — identity: owner row, sessions, setup code, UI login, auth mode, minimal public surface — complete; Phase 2 — personal access tokens, scopes, challenges, Protected Resource Metadata — complete; Phase 4 — per-user tenancy and admin user management by invitation — complete; Phase 3 pending)
- ADR-034: authentication on by default (`PATTY_AUTH=required` everywhere), terminal owner claim inside `setup`, and browser sign-in for stdio sessions with chosen expiry; revises ADR-033 §1 (accepted; step 1 — auth by default, `setup`/`auth setup`/`auth reset-password`, PAT expiry without "never" — and step 2 — stdio sign-in, `login`/`logout`, `/ui/connect`, the startup version guard — are implemented)
- ADR-035: rename to PATTY and go public — new names for the package, binary, image, data directory, keychain and environment variables, with generic `key import` / `db import` as the way to move an install and no compatibility code (accepted; all steps done — `key import` / `db import`, `key export` behind an administrator's password, interactive only, with a confirmation, and the move of the author's install with the old package and image deleted)
- ADR-036: live update across processes — the database is the transport: a `change_events` table, `@rfc0/effect-runner` 0.6's relayed `ChangeBus` and polling relay over PATTY's SQLite `ChangeLogStore` (steps 1 and 2 — dashboard tag lists, stream recovery and resync; the table, the store, the wiring, retention — implemented)
- ADR-038: no lock wait inside SQLite — `timeout: 0` on every connection, one write at a time per process (`serializeTransactions`) on a write connection of its own, asynchronous backoff across processes (`contentionBackoffMs`); only the startup writes wait; revises ADR-024 §2
- ADR-039: the first login can be created in the browser — while the owner is unclaimed a stdio process opens `/ui/setup` itself, the setup code only in a private launcher file and the page's fragment, and one submit claims the owner and approves that process's sign-in; revises ADR-034 §5 (the terminal stays the fallback)
- ADR-040 (accepted): exposed deployments — a loopback-only proxy listener serving MCP only, opened only once an owner exists (§1–2, built); closed tool arguments and REST bodies (§3, built); a background service that runs on `npx @rfc0/patty@latest` and restarts itself when it falls behind (§4, built); `check_hosting` (§5, built); `TRUST_PROXY=loopback`, the proxy listener's default (§6, built); no writes through the proxy listener (§7, built) until its three conditions hold: dashboards sandboxed (ADR-041, step 1 built; open until step 3: the shell's CSP, the proxy's refusal of scripted saves), deletes bound to a preview (§8, built: invariant 25) and records marked untrusted in the instructions (§9, built)
- ADR-041 (proposed; step 1 built: vendored assets, `GET /ui/frame/:name`, the read-only bridge and `PATTY` client,
  `save_dashboard`'s blocked-name refusal): dashboards run sandboxed — an opaque-origin frame with its own CSP, a
  versioned `postMessage` contract (reads only, no write bridge; only `inline` dashboards are framed, bundled ones stay
  in the shell), revising ADR-027; only this computer saves a scripted dashboard (`save_dashboard` of one is refused
  through the proxy listener)
- ADR-042 (proposed): every write records its history in its own transaction, from the shell — two append-only owned tables, two decorators over the engine's ports; revises nothing in ADR-022/023 (Feature Design 031; recording, reading, clearing and the Activity page built)
- Feature Design 023: investment holdings and market valuation — shared `assets` and `asset_prices` (agent-refreshed, with history), owned `investment_events`, positions derived by a pure fold and valued at read time, net worth including holdings (accepted; steps 1 — holdings, prices, valuation, net worth, `refresh_quotes` — and 2 — buy, sell, split, cash legs, dividends — done; step 3, performance and reconciliation, next)
