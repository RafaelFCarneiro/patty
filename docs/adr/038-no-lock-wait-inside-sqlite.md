# ADR-038: No lock wait inside SQLite — one write at a time per process, async backoff across processes

**Status:** Accepted · **Date:** 2026-11-29 · **Deciders:** Rafael · **Revises ADR-024 §2** (`busy_timeout` on every
connection). Extends ADR-036 §2's rule (never wait for a lock inside SQLite) from the change-event append to every
write.

## Context

ADR-024 made a contended writer wait inside SQLite (`busy_timeout = 5000`) and retry `SQLITE_BUSY` in the engine. Two
things have changed since:

- **The libSQL file client is a pool.** Since `@libsql/client` 0.18 (#270) a client owns up to 20 connections; a
  transaction borrows one for its lifetime and every other call borrows one for a single statement. PATTY asserts
  `PRAGMA busy_timeout` once per open and once after the migration barrier, so it lands on whichever pooled connection
  that call borrowed. The others keep SQLite's default of 0. #210 and #217 describe the earlier single-connection
  client; the lost write and the wedged connection of #217 no longer happen.
- **Waiting inside SQLite blocks the process.** libSQL's file client is synchronous, so a lock wait blocks the event
  loop, and a lock held by another transaction of the same process cannot be released while it does (ADR-036 §2,
  measured at about 285 ms of loop lag for a 250 ms wait).

Reproduced on `main` (ef86665) with N concurrent `createTag` flows in one process against a file database:

| N | Outcome | Time |
|---|---|---|
| 2 | both ok | 5,031 ms, event loop blocked throughout |
| 3 | all ok | 9 ms |
| 5 | 3 ok, 2 `conflict` | 10 ms |
| 10 | 3 ok, 7 `conflict` | 16 ms |

With two writers, the connection carrying the 5 s timeout waited for a lock its own process held, which froze the
process (MCP and the HTTP sidecar) for the full timeout. With more, the connections without a timeout failed at once,
the engine's three immediate retries were spent, and writes that should have landed returned `conflict`.

SQLite has one writer at a time per database, so concurrent write transactions in one process gain nothing; across
processes (Claude Desktop alone starts two stdio servers on one file, ADR-036) contention is real and must resolve
without freezing either process.

## Decision

1. **One write transaction at a time per process.** The engine's transaction runner runs transactions one after
   another, in arrival order, with an asynchronous queue; a run that fails or throws releases its place. The mechanism
   is generic, so it lives in `@rfc0/effect-runner` as a `TransactionRunner` decorator (`serializeTransactions`), and
   PATTY applies it where it builds the engine context. Reads are not queued: they run on other pooled connections and,
   under WAL, never wait for the writer.

2. **No lock wait inside SQLite on the engine's connections.** The client is opened with libSQL's `timeout` option set
   to `NEVER_BLOCK_IN_SQLITE_MS` (0), which 0.18 applies to every connection it opens. The per-call
   `PRAGMA busy_timeout` assertion is removed. A write that meets another process's lock fails at once with
   `SQLITE_BUSY`.

3. **Transient contention retries after asynchronous pauses.** `@rfc0/effect-runner`'s `EngineContext` gains an
   optional `contentionBackoffMs` schedule. When an attempt fails with transient contention (`isTransientContention`),
   the engine waits the schedule's next pause outside any transaction, with the event loop free, then re-runs the flow;
   the schedule's length bounds those retries. A `VersionConflict` keeps today's immediate retry within
   `MAX_RUN_EFFECTS_ATTEMPTS`. Without the option the engine behaves exactly as before, so the release is a minor one.
   PATTY's schedule (`CONTENTION_BACKOFF_MS`) is about two seconds in total; when it is spent the caller gets the
   ordinary `conflict` error, as today.

4. **The startup writes are the one place that waits.** The migration barrier, the migrations and the seed each run
   on a sibling connection (`openSibling`) with `BUSY_TIMEOUT_MS`: at boot nothing else is served, so blocking briefly for
   another process's write is harmless, and failing at once would turn a momentary write by a running process into a
   failed start. The change-event store and the file lock keep their own no-wait connections.

   *Amended:* the change-event store's connection only reads; its appends and prunes are written through the write
   runner, so they queue with this process's writes and get decision 5's replacement after a busy failure.

5. **Writes run on a connection of their own, replaced after a busy failure.** libSQL 0.18 leaves a statement that
   failed with `SQLITE_BUSY` unfinished on its pooled connection until the garbage collector finalizes it (#321), and every
   later `COMMIT` on that connection fails with "SQL statements in progress": a write that waited out another
   process's lock would keep failing after the lock was released. Each database handle therefore has one runner and
   one write connection (`openSibling` with no wait); a busy failure closes that connection and the next attempt opens
   a clean one. A handle `openDatabase` did not open writes on itself and is never replaced.

6. **ADR-024 otherwise stands:** WAL (§1), the engine retry on `SQLITE_BUSY` (§3, now with pauses) and the transport
   note (§4).

## Options considered

- **Wait inside SQLite on every connection** (libSQL's `timeout: 5000`). The smallest change and nothing in
  `@rfc0/effect-runner`. With decision 1 a wait could only be for another process's lock, but every such wait freezes
  this process for as long as the other write takes, which ADR-036 already rejected for the change-event append.
  Rejected.
- **Re-assert `busy_timeout` when each transaction starts** (the fix proposed in #217). Written for the
  single-connection client; with a pool it still leaves the in-process wait that froze the loop. Rejected.
- **A pool of one connection** (`concurrency: 1`). libSQL then refuses a second transaction (`TRANSACTION_ACTIVE`)
  rather than queueing it, and every read would wait behind an open write, losing what WAL gives. Rejected.
- **Serialize in PATTY only.** Works, but the queue knows nothing about SQLite or PATTY; like `raiseConflictWhen`
  (effect-runner #18) it belongs in the engine. Rejected.
- **One HTTP-transport server for every client** (ADR-024 §4). Removes cross-process contention, but the client app
  decides how many stdio servers it starts. Unchanged.

## Consequences

- No write blocks the event loop except the startup writes (the barrier, the migrations and the seed).
- Concurrent writes in one process all land, in arrival order; none returns a spurious `conflict`.
- A write that meets another process's lock waits up to about two seconds, asynchronously, before `conflict`.
- Write throughput does not change, since SQLite had one writer at a time already.
- Every in-process write goes through the runner (CLAUDE.md: only the shell's effect runner writes). A write outside
  it would bypass the queue and fail at once on a held lock instead of waiting; the startup writes are the stated
  exception.
- `closeDatabase` does not wait for a running write: it is for shutdown and for the CLI's handles, where nothing is
  writing.
- Reads have no lock wait and no retry. Under WAL they never meet the writer's lock, so they can see `SQLITE_BUSY` only
  in the non-WAL fallback or during another process's WAL recovery.
- `@rfc0/effect-runner` 1.2.0 ships `serializeTransactions` and `contentionBackoffMs`; PATTY bumps to `^1.2.0`, which
  also brings `raiseConflictWhen` (released in 1.1.0) for effect-runner #18's PATTY half.

## Plan

1. `@rfc0/effect-runner` 1.2.0: `serializeTransactions`, `contentionBackoffMs`.
2. PATTY `fix(db):` branch: the bump, decisions 1–5, `uniqueViolationAsConflict` built on `raiseConflictWhen`, this
   ADR's status, ADR-024's revision note, and the tests (N concurrent writes in one process all land with no loop lag;
   a write against another process's held lock waits asynchronously and lands, and gets `conflict` when the lock
   outlasts the schedule). Closes #210, #217 and effect-runner #18.
