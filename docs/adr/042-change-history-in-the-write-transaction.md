# ADR-042: Every write records its history in its own transaction, from the shell

**Status:** Proposed · **Date:** 2026-12-27 · **Deciders:** Rafael · Extends ADR-022 (the effect runner) and ADR-023
(appliers decide nothing). Feature Design 031 builds it.

## Context

Once an AI on another device can write (ADR-040 §7), the person needs to see what was changed, when and by whom.
PATTY keeps only the current row: an edit overwrites the old values, a delete removes them, and `change_events`
(ADR-036) holds entity tags for a few minutes, never data.

Two properties make this a cross-cutting decision. It changes what every write does, and the stored shape is hard to
change once people have history in it.

What the existing write path gives:

- every domain write goes through one engine call per request, `runEffectsFor(principal)` or
  `runEffectsSequenceFor(principal)`, built per caller at the composition root;
- appliers receive row-shaped data and never read; the core decides every value;
- the engine opens a transaction through the `TransactionRunner` PATTY supplies, and hands the same handle to every
  applier of the batch. A conflict rolls the transaction back and runs the flow again in a new one.

## Decision

1. **History is written in the transaction of the change it describes.** If either fails, neither is saved. It is not
   derived later from `change_events`, and it does not go through the change bus.

2. **The shell records it; no flow knows it exists.** The two scoped runners are given two decorators, both PATTY's own
   and both over ports the engine already has:
   - a decorator over **the applier registry** reads a record's *snapshot* before the first applier call that touches it
     in a transaction;
   - a decorator over **the `TransactionRunner`** runs the batch and then, still inside the transaction, reads the
     snapshot of each touched record again, compares the two and writes the differences.

   `@rfc0/effect-runner` does not change. The appliers do not change either: ADR-023 stands, and the reads belong to the
   recorder, not to them.

3. **What is recorded is the net difference between two snapshots read in the same transaction,** never what the flow
   asked for. A duplicate, a preview, a refused write and an edit that changes nothing have no difference, so they need no
   rule of their own. A re-run after a conflict starts from an empty recorder, so it reads the values that attempt really
   replaces.

4. **One engine call is one action.** The action's id and time are fixed when the runner is called. Its row is inserted
   by the first transaction that has something to record, and the later transactions of a sequence find it there. A call
   that changes nothing leaves no action.

5. **Every registered entity states how it is recorded.** The registry's entity tags are a closed type, and the table of
   record descriptions must cover it, so an entity without one does not compile. Every column of a recorded table is
   either a named history field or listed as internal; a test compares the two with the schema, so a new column cannot be
   forgotten either.

6. **The shape is two append-only owned tables.** `history_actions` says who and when; `history_changes` says which
   record and which fields, old and new. The caller's name, and the name of every record and reference, are copied when
   the change is made. A history row refers to no domain row, so it outlives the record, the token and the session.

7. **Only the person removes history,** all of it at once, from a signed-in browser page with the password asked again.
   No tool and no `/api` route can.

8. **Not recorded:** the identity runner (sign-ins, tokens, users, invites, instance settings), migrations and startup
   repairs, and the demo's sample data.

## Options considered

- **Flows return history as data,** next to their writes. Purest by the functional-core rule, and the flow already knows
  the old row. But each flow would have to remember it, the old values would be the flow's read rather than what the
  transaction replaced, and database cascades would still be missed. Rejected: a new entity could forget it.
- **SQLite triggers.** Atomic, and no write can avoid them. But a trigger does not know the caller, would copy columns
  rather than readable values, and puts the rules in migration SQL, one trigger per table and operation. Rejected.
- **One decorator, over the appliers only.** Closest to the plan in PATTY-76: read before, apply, read after, write. A
  transaction with its tags is two applier calls on one record, so it would become two lines; a batch that only learned a
  merchant could not be told from the start of a purchase; and each history row would be its own statement. The second
  decorator is what gives one place that sees the whole batch. Rejected.
- **A post-batch hook in `@rfc0/effect-runner`.** It would be the same hook the `TransactionRunner` port already
  allows. Not needed.
- **One row per changed field.** The natural shape for querying a field over time. Nothing asks for that yet, and an
  import would write about ten times the rows. Rejected; the JSON list keeps one entry per field, so the rows can be
  split later without losing anything.
- **Storing whole rows, before and after.** Simple, but it copies internal columns, a dashboard's HTML and everything
  that did not change, and ids with no name once their row is gone. Rejected.

## Consequences

- Each write transaction does more work: two snapshots per touched record, and the history rows. Measured on an import
  of 1,000 lines in Feature Design 031.
- History grows for as long as the database exists. There is no retention setting.
- A failure while recording fails the write. That is the price of rule 1, and the reason the recorder has no optional
  or best-effort step.
- A change made outside the scoped runners leaves no history. The startup repairs are the only such writes to a person's
  records.
- Rows removed by a database cascade are recorded on the record whose deletion removed them, because its snapshot
  includes them. A new `onDelete: 'cascade'` between domain tables needs the same.
- The stored shape is a write batch with who and when, and facts per field, which a later immutable storage can start
  from. Nothing reads state "as of" a date, and nothing is rebuilt from history.
