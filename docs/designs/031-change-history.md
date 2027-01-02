# Feature Design 031: Change history

**Type:** Feature design · **Design status:** Proposed · **Implementation status:** Done · **Date:** 2026-12-27 ·
PATTY-76. ADR-042 holds the decision about the write path; this document holds the feature.

## Context

A person who lets an AI write from another device must be able to see what it changed and notice a wrong change quickly.
Example: "Today 14:02 · Muse edited *Uber*: amount 15.27 → 51.27".

The rules agreed for it:

1. **Saved together.** History is written in the same transaction as the change.
2. **Only what really changed.** Duplicates, previews, refusals and edits without a difference leave no line.
3. **Never decided by a flow.** The shell records it, once for every entity.
4. **Private.** Each person sees only the actions they made.
5. **Not a secret store.** No token, password or confirmation value; its names, notes and merchants are untrusted text.

**Not included:** an undo button, a history of sign-ins, tokens and users, changes made before the update, a retention
setting.

## Decision

### 1. Data

Two owned tables, only ever added to (§ 6 is the one exception).

`history_actions`: one per tool call or request that changed something.

| Column | Holds |
| --- | --- |
| `id` | uuid, primary key |
| `user_id` | the person, `NOT NULL`, `RESTRICT` |
| `at` | when the call started, ISO timestamp from the runtime's clock |
| `via` | `PrincipalVia`: `session`, `token`, `stdio` or `owner` |
| `credential_id` | the token or session id; null for `owner`. No foreign key |
| `caller_name` | the token's or sign-in's name, copied; null for `owner` and a browser session (older: the username) |

Index `(user_id, at, id)`.

`history_changes`: one per record the action changed.

| Column | Holds |
| --- | --- |
| `id` | integer, autoincrement: the order inside an action |
| `action_id` | `history_actions.id`, `ON DELETE CASCADE` |
| `user_id` | the person, `NOT NULL`, `RESTRICT` |
| `record_type` | `HistoryRecordType` (§ 3) |
| `record_id` | the record's id. No foreign key: the record may be gone |
| `label` | JSON name (below): what the person calls the record |
| `change` | `created`, `edited` or `deleted` |
| `currency` | the currency of the record's amounts, so an amount can be formatted; null when it has none |
| `is_detail` | true for a change made on the way (§ 3) |
| `fields` | JSON list, one entry per changed field |

Indexes `(action_id, id)` and `(user_id, record_type, record_id)`.

A **name** is `{ name, names?, eventType?, asOf? }`; `names` is a built-in category's translations, so the reader's
language is used when it is read, and `eventType` and `asOf` are the other parts of an investment event's and a price's
name, kept apart so that each reader words them. A **reference** is a name with an `id`. A field entry is one of:

- `{ field, from?, to? }`: a scalar (text, number, boolean) or a reference. A create has only `to`, a delete only
  `from`. An empty value is left out, never written as null.
- `{ field, added?, removed? }`: a set of references (tags, or the transactions a deleted tag was on).
- `{ field, contentChanged: true }`: a dashboard's HTML, never copied.

Each JSON column is decoded with its zod schema when read.

### 2. Recording

`diplomat/db/history/` holds the recorder. `composition/runtime.ts` gives each scoped runner a recording for that call:

```
runEffectsFor(principal)(flow)
  recording = one action id and time, and the caller
  registry  = recorded appliers: snapshot a record before its first touch in this transaction
  runner    = run the batch, then snapshot again, diff, and write what differs
```

- Touched records are kept per transaction handle, so an attempt that rolled back leaves nothing behind.
- The comparison and the choice of what is worth keeping are pure (`logic/history.ts`). The snapshot reads, scoped to
  the user like every owned read, are the shell's.
- The action row is inserted with "do nothing when it exists", because every line of a sequence shares it.
- Changes are inserted in the order the records were first touched, in batches below SQLite's parameter limit.
- `RuntimeOptions` can switch recording off; only the demo seed does.
- Cost: importing 1,000 expense lines (5 calls of 200, file database) took a median of 3.9 s before recording and 6.2 s
  with it (1.6 times).
- The caller's name travels on `Principal`: `callerName`, set where a session or a token is turned into a principal, and
  carried through MCP's `AuthInfo` like the rest.
  Changed 2026-12-30: a browser session sets no `callerName` (the login name is an e-mail); reading hides a stored
  session name that looks like one.

### 3. What each entity records

| Entity tag | Record type | Label | Notes |
| --- | --- | --- | --- |
| `transaction`, `transactionTag` | `transaction` | description | One record. Tags are the field `tags`, a set |
| `account` | `account` | name | A card's internal account is a detail |
| `creditCard` | `credit_card` | name | |
| `bill` | `bill` | card name and cycle | Creating one is a detail: it happens on the way to a purchase |
| `budget` | `budget` | category name | Kind and months (Feature Design 030) are fields: a raise that splits a budget is one action with both |
| `tag` | `tag` | name | Its transactions are part of the snapshot, so a delete names them |
| `category` | `category` | name | Its own learned merchants are part of the snapshot, so a delete names them |
| `recurring` | `recurring_rule` | description | |
| `investment_event` | `investment_event` | symbol, with the event type apart | |
| `asset`, `asset_price` | the same | symbol; symbol, with the time apart | Shared: recorded for whoever made the change |
| `currency_rate` | `currency_rate` | `USD → BRL` | Shared, as above |
| `dashboard` | `dashboard` | name | HTML: only that it changed |
| `userSettings` | `settings` | none | Language and base currency |
| `merchant`, `merchantCategory` | `merchant`, `merchant_rule` | merchant | Always a detail. An edge's weight is internal, so only a newly learned one shows |

The entity tags above are today's constants; the code uses the constants, never these words.

**Details.** A detail is shown when the action is opened and never leads it. A batch whose only differences are learned
merchants is not recorded: nothing the person would recognise changed. Any other batch with only details is recorded.

**A missing month.** A budget's month columns are NOT NULL and hold a named sentinel for "since always" and "no end".
A column rule can say which stored value means none (`shown(field, absentAs)`): such a column is left out, like an empty
one, so a sentinel is never stored in history, answered or shown.

**Internal fields**, never in history: versions, idempotency keys, owner ids, classification method and confidence, raw
input, a transaction's `source`, a dashboard's `updatedAt`, `source` and `path`, an account's `cashBeforeHoldings`, the
settings' `localeSource`, an edge's weight and origin and last-seen time, a card's internal account id, a category's
translations (they are in its label), and record ids.

**Cascades.** The only cascades between a person's records are `transaction_tags` (from a transaction or a tag) and
`merchant_category` (from a category). The others start at a user, and users are never deleted.

### 4. Reading: `list_changes` and `GET /api/changes`

Read scope. One tool and one route over the same controller, which returns a page of actions, newest first:

```
{ items: [{ id, at, caller: { via, name? },
            counts: [{ type, change, count }],     // details left out, unless there is nothing else
            changes: [{ type, id, label, eventType?, asOf?, change, currency?, detail?, fields }],
            changeCount }],
  callers?: [{ via, name? }],                       // first page only: who can be filtered by
  hint?: string,                                    // first page, when `who` was given and nothing matched
  nextCursor? }
```

| Argument | Meaning |
| --- | --- |
| `who` | the caller's name, exact, ignoring case |
| `via` | how they connected; asks for the browser (nameless since 2026-12-30) or this computer's owner |
| `from`, `to` | days, `YYYY-MM-DD`, both included, in the time zone of the computer PATTY runs on |
| `type` | record type |
| `record` | a record's id: that record's own history |
| `action` | one action, with its changes paged; the other arguments still apply |
| `limit`, `cursor` | page size with a named maximum, and the next page |

- An action in a list carries its first `MAX_CHANGES_PER_ACTION` changes, those that are not details first, and
  `changeCount` says how many there are. With `type` or `record`, they are the matching ones.
- A default page is small on purpose, since an assistant reads it whole: `DEFAULT_ACTION_PAGE` actions of at most
  `MAX_CHANGES_PER_ACTION` changes (31,000 characters after twenty imports of thirty lines, held under 60,000 by a
  test). The tool's description says to read the rest with `action`.
- With `action`, `items` holds that action alone, and `limit` and `cursor` page through its changes. A cursor from one
  kind of page, or from another action, is refused.
- The queries behind `list_changes` name their actions or their record, so none walks every change the person has; the
  clearing page's count does.
- A set longer than `MAX_LISTED_REFERENCES` is cut in a list (`added` and `removed` each), with `more` saying by how
  many in all; with `action` it is whole.
- `hint` says what to try when `who` finds nothing: a name from `callers`, wider filters, or the browser's nameless
  changes.
- `callers` is on every page asked without a `cursor`, and names every way in that made an action, whatever the filters.
- An unknown `action` or `record` is an empty page, not an error: another person's id must look like one that never
  existed.
- The tool's description ends with the untrusted-records notice. Values are raw (`2026-12-27`, `expense`); references
  use the person's language.

### 5. Activity page

A built-in dashboard, `activity`, with its script in a file, in English, Portuguese and Spanish, using the shell's
shared money and date formatting.

- One line per action: when, who, and what. A single change is a sentence with its old and new values; several are
  counts ("120 transactions added, 1 bill edited"). A line opens to its changes, loading more on demand.
- Filters: who, dates (each can be cleared alone), type of record. Choosing a record's name shows that record's history,
  with a way back. A person's name that finds nothing, while nameless browser changes exist, says where those are. Under a type or a record filter, an opened line shows the changes that matched.
- The page asks for its own page sizes. Several change events in a row are one read, and reads never overlap. An action
  cleared elsewhere says so when opened.
- It says that history starts on the day PATTY was updated to a version that records it.
- Who: the name; for the owner, "on this computer". A deleted record keeps its line and its values.
- Every record type, change, field name and stored enum value has a text in the three languages, and a test compares
  those tables with the record descriptions.
- Names, notes and merchants are escaped like in every other dashboard.
- `/api/changes` joins the sandboxed frame's read allowlist: it is the person's own data, like `/api/transactions`.

### 6. Clearing

`/ui/access/history`, a signed-in browser page next to the token page, linked from the Activity page. It says how many
actions will go away and since when, and asks for the password again, with the same attempt limit as the token page.

It removes what it announced. The form carries whose history it counted, so another account that signed in over the page
clears nothing, and the number of the last change among those it counted (a number that is
never given out twice); the person's changes up to it are removed, then their actions left with none. Whatever is
recorded after the page was opened stays, including the later lines of an action that was still running and was cleared
halfway, or that another tab had already cleared. The clearing is a write like any other (one persistable, one scoped
applier, with version checks on the session and the account, so one that ended or changed meanwhile clears nothing),
and is not itself recorded.

It speaks the person's language, like the setup page. With sign-in turned off there is no session and no password, so
there is no clearing.

### 7. Create, read, update, delete

| | |
| --- | --- |
| Create | Only by the shell, as a result of another write |
| Read | `list_changes`, `GET /api/changes`, the Activity page |
| Update | None: history that can be edited is not history |
| Delete | All of it, by the person, in the browser. Not a tool and not an `/api` route, as for tokens and users |

## Options considered

- **A second tool for one action's changes.** Clearer schemas, but one more tool for every client to load, for the same
  data. `action` does it.
- **Recording the tool or route as "what was done".** It would name an import as an import. But it is edge vocabulary,
  the shell does not have it, and a retry or a REST call would read differently for the same change. The counts say what
  happened.
- **Showing a removed tag on each transaction's own history too.** One tag can be on thousands of transactions. The
  tag's line names them.

## Limits

- An asset, a price and an exchange rate are shared by every user. Their changes are in the history of whoever made
  them, so another person who uses the same asset does not see them.
- Deleting a tag appears on the tag's line, not in the history of each transaction that had it.
- Repairs at startup are not a person's action and are not recorded.
- A PATTY process started before the update and still running writes without history until it restarts, because it
  checks for a newer database only at startup. The background service is the exception: it also checks before each
  write, and refuses it.
- A name is only a name: two tokens can have the same one, and an MCP client reports its own when it signs in.
- Any credential with read access sees all of the person's history, including what other clients did.
- With sign-in turned off, history cannot be cleared.
- History is part of the database file, so a backup made before clearing still has it.
- `from` and `to` are days of the computer PATTY runs on, while the Activity page words each time on the browser's
  calendar: where the two time zones differ, the day shown can miss its filter.
- No read walks every change, but the callers list and a rare `who`, `via` or `type` filter walk the actions.

## Implementation prompt

Read first, in full: ADR-042, this design, `docs/write-path.md`, and the docs named in `CLAUDE.md`'s self-review pass.

1. **Measure first.** On `main`, time an import of 1,000 lines through the real import flow, on a file database.
2. **Data.** The two tables, the generated migration, `models/history.ts`, wire and adapters, the scoped repo, the
   isolation suite, the table classification and the tenancy map.
3. **Recording.** § 2 and § 3, in `diplomat/db/history/`, with the pure comparison in `logic/history.ts`.
4. **Reading.** § 4.
5. **Activity page.** § 5.
6. **Clearing.** § 6.
7. **Docs.** `architecture.md` (schema, tenancy, an invariant, tool surface with the CRUD exceptions, ADR index),
   `write-path.md`, `mcp-tools.md`, `ui.md`, `auth.md`, the dashboard guide.

Tests, each proving one rule:

- The registry walk: every entity records a create, an edit and a delete, where it has them.
- Every column of a recorded table is a history field or listed as internal.
- A failure while saving history leaves the change unsaved, and the reverse.
- A duplicate, a preview, a refusal and an edit without a difference record nothing.
- A tag's and a category's cascade; tags added and removed; an import with a failing line, as one action; a bill payment
  and a recurring run as one action; learned merchants as details, and never alone.
- A conflict that runs again records only the saved attempt, with the values it replaced.
- Renaming and revoking a token keep the old name. The owner without sign-in; the demo's sample data.
- One user never sees another's actions, by list, record or action id. A token cannot clear history, by any route.
- No secret in it: the stored rows of a delete made with a confirmation do not hold the confirmation.

### Finish

The Definition of Done in `CLAUDE.md`, including `/patty-review`, both import times in this document, and the list of
deviations and known limits.
