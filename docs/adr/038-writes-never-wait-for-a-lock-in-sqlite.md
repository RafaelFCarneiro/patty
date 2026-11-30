# ADR-038: Writes never wait for a lock inside SQLite

**Status:** Accepted · **Date:** 2026-11-30 · **Deciders:** Rafael · **Revises ADR-024 §2** (the `busy_timeout`
decision). Extends ADR-036 §2 (the change log's connection already waits for nothing) to every write.

## Context

ADR-024 gave every connection `PRAGMA busy_timeout = 5000`, so a writer that finds the lock held waits for it. libsql's
file client is synchronous: that wait blocks the whole event loop of the process, and a lock held by this process's own
open transaction (another request awaiting between statements) cannot be released while it does. Two failures follow:

- **Concurrent writes in one process freeze it.** The second `BEGIN IMMEDIATE` waits up to five seconds for a lock only
  the first transaction, now frozen behind it, can release.
- **The PRAGMA never covered every connection.** `busy_timeout` is per connection and libsql pools several and
  replaces one after each transaction, so the assertion held on the connection that ran it and on none that followed
  (ADR-024 re-asserted it after each migration for that reason). The same write could wait five seconds or fail at once,
  depending on which pooled connection it landed on.

## Decision

1. **No lock wait inside SQLite.** The client is opened with libsql's `timeout: NEVER_BLOCK_IN_SQLITE_MS` (0), an
   option that applies to every pooled connection; the PRAGMA and its re-assert (`assertBusyTimeout`) are gone (the
   file lock keeps its own `PRAGMA busy_timeout = 0` on a client of its own). A busy
   statement fails at once with `SQLITE_BUSY`.
2. **One write at a time per process.** `createTransactionRunner` returns the runner wrapped in
   `@rfc0/effect-runner`'s `serializeTransactions`: transactions queue in arrival order, so two of this process's own
   writes never contend for the lock. They run on a write connection of the runner's own (below).
3. **Asynchronous backoff across processes.** The engine context carries `contentionBackoffMs: CONTENTION_BACKOFF_MS`
   (10, 25, 50, 100, 250, 500, 1000 ms). A write that meets another process's lock pauses the next interval with the
   event loop free, re-runs the flow, and after the last pause fails as the generic `conflict`. Contention and
   `VersionConflict` keep separate retry budgets.
4. **A deliberate holder may still wait, on a connection of its own.** The migration barrier takes its write
   transaction on `openSibling(db, BUSY_TIMEOUT_MS)`, so a starting process waits up to five seconds for a writer to
   finish before saying another process is writing. Nothing else is running yet, so blocking costs nothing.
5. **The write connection is retired on a busy failure.** libsql 0.18 leaves a statement that failed with
   `SQLITE_BUSY` unfinished on its pooled connection until the garbage collector finalizes it; every later `COMMIT` on
   that connection then fails with "SQL statements in progress", so a retry after the other process lets go would
   keep failing. The runner's writes therefore run on one sibling connection
   (`openSibling(db, NEVER_BLOCK_IN_SQLITE_MS)`), which a busy failure closes and the next attempt reopens. There is
   one runner, and so one queue and one write connection, per database handle; `closeDatabase` closes the connection
   with the handle and a transaction started after that is refused.
6. `uniqueViolationAsConflict` becomes the package's `raiseConflictWhen(isUniqueConstraintViolation)` (also wraps
   `delete`; a unique violation cannot arise there, so nothing changes).

## Options considered

- **Keep `busy_timeout`, shorten it** — still blocks the loop on every contended write; only the length changes.
- **Retry in PATTY** — the engine already owns the retry loop and its budgets; a second one in the adapter would
  double them. The pauses belong to `contentionBackoffMs`.
- **`client.reconnect()` after a busy failure** — closes the connections of reads in flight on the same pool.
- **Writes on the main client's pool** — poisoned by a failed `BEGIN` as described in decision 5.

## Consequences

- A write behind a lock another process holds costs its pauses, not a frozen loop: about 10 ms until the first retry,
  at most about 1.9 s in total, then `conflict`. A shorter hold is waited out; a longer one is reported.
- Concurrent writes of one process run in arrival order, one transaction at a time. A write started from inside a
  transaction or an applier (instead of from a flow's gather step) would wait for its own caller and never finish.
- The five-second wait remains only where a process deliberately takes the lock at startup (the migration barrier).
- The retired connection costs one reopen per busy failure; the main client's pool is untouched, so reads never
  notice. If libsql stops leaving the failed statement open, decision 5 can go.
