# Feature Design 030: Budgets with a start month and an optional end month

**Type:** Feature design (a capability + technical assessment) · **Design status:** Accepted ·
**Implementation status:** Done · **Date:** 2026-12-27 · Amends **Feature Design 015** (budgets) and
**Feature Design 020** (pending-aware status).

> **Implementation status**: `Not started` · `In progress` · `Done` · `Blocked`. One branch:
> `feat/budget-months`.

## Problem

A budget is one fixed limit with no dates, so it applies to every month, past ones included.

- Raising Food from 1,500 to 1,800 today also changes what last March is measured against.
- A month can't have its own limit, for example a December with more income and more spending.
- A budget for something that ends has to be deleted by hand, and its history goes with it.

## Decision

Every budget has a **start month** and an **optional end month**. Months, not days, because the limit is monthly.

| You say | What happens |
| --- | --- |
| "Food budget of 1,500 from January" | applies every month from January, with no end |
| "Raise it to 1,800" | 1,800 from this month on; past months keep 1,500 |
| "In December, 3,000 only" | December uses 3,000; January goes back to normal by itself |
| "Stop this budget in June" | ends in June; the history stays |

- When two apply to the same month, one created with an end month wins over one without. Otherwise the one that
  started most recently wins.
- Budgets that exist today keep applying to every month, until the person says when they started. No past month
  changes without being asked.
- The Budget dashboard shows the limit of the month on screen.

Left out for now: a total for a whole event, and following one tag across categories. An event with different amounts
per month is one budget per month.

## Design

**Two kinds, fixed at creation.** `ongoing` (created without an end month) and `temporary` (created with one). The kind
is stored, not derived from the end month: an ongoing budget that is raised or stopped also gets an end month, and
deriving it would let that turn it into one that wins over a temporary budget in months already past.

**Stored on the `budgets` row**, three new columns: `kind`, `start_month`, `end_month`, months as `YYYY-MM`.

- Both months are NOT NULL, with named sentinels for "since always" and "no end", so plain text comparison answers
  "does it apply in this month?" and the unique index has no nulls (SQLite treats nulls as distinct). The adapter turns
  a sentinel into an absent field. No sentinel reaches a model, an answer or a page.
- Existing rows become `ongoing`, since always, with no end.
- The unique index gains the three columns.

**One pure rule in `logic/budget.ts`** picks, for a month, at most one budget per target and currency: only those that
cover the month; temporary before ongoing; then the latest start; then the earliest end (no end is last).
`get_budget_status` and `find_correlations`' `budget_fit` apply it first and work as before on what it returns. A
category's budget and its sub-category's are different targets, so both still count.

**Changing a limit keeps the past.** For either kind, a new limit applies from a given month, by default the current one
(the month on the computer running PATTY):

- if the budget starts in that month or later, it is changed in place;
- otherwise it ends the month before, and a new one of the same kind starts there with the old end month. Both writes
  go in one batch.

A month after the budget's end is refused, so a repeated raise by the same id records nothing twice. The limit a budget
already has, repeated along with new months and without `fromMonth`, is not a new limit: only the months change.

**Ongoing budgets of one target and currency don't overlap.** Creating one while another is running ends the running
one the month before. If the existing one starts in the same month or later, it is refused as `duplicate_budget`. A
temporary budget is a duplicate only of a temporary one with exactly the same months. An update never ends another
budget: one that would make two ongoing budgets overlap, or two temporary ones cover the same months, is refused.
Two budgets that start together are told apart by their end, so an update (a raise included) that moves an end past the
other's, and would change which of the two applies in the months they share, is refused too.

**Concurrency.** A create or update reads every budget of the target, currency and period with its version; the ones the
decision rests on and the batch does not write are checked in the same batch, and the unique index catches two creates
of the same budget.

**Surface.** `create_budget` takes `startMonth` (default: the current month) and `endMonth`; `update_budget` takes
`limit`, `fromMonth`, `startMonth`, `endMonth` (`null` removes the end) and `period`, which both tools keep so the
contract does not break. `list_budgets` adds `kind`, `startMonth`, `endMonth` and `status` (`upcoming`, `active`,
`ended`); status lines add the first three. Only `list_budgets` has `status`: it depends on today's month, and in a
delete preview it would get the confirmation refused when the month changes. REST gains `POST /api/budgets` (201),
`PATCH /api/budgets/:id` and `DELETE /api/budgets/:id`. No new tool, setting or dependency.

**An update** applies the new months first, then the new limit. A limit equal to the current one never splits; a split
answers with the new budget, under a new id. Refused as `validation`: `fromMonth` without `limit` or after the end, an
end before the start, removing a temporary budget's end. `duplicate_budget` names the budget in the way and its months.

**Unbudgeted spend.** `budget_fit` lists a category as `unbudgeted` only when none of its budgets in that currency
applies in the reference month, this month or later: its suggestion is made to be passed to `create_budget`, which would
end a running ongoing budget, or be refused by a coming one.

**Change history** (Feature Design 031) records a budget's `kind`, `startMonth` and `endMonth`; "since always" and "no
end" are recorded as no value. A change of limit that splits a budget is one action: the old one ended and a new one.

**Delete or stop.** `delete_budget` removes one row, past months included; setting `endMonth` stops a budget and keeps
its history.

## Options considered

- **One row per period (chosen)**, the rows being the history.
- A map of month to limit inside one budget: rejected, hard to validate, edit and explain, and every reader would need
  to open it.
- Splitting a budget around a temporary one: rejected, raising the limit later would have to find and change every
  piece.
- A separate history table: rejected, the rows already are the history.

## Known limits

- PATTY doesn't know when the budgets that existed before this change were created.
- Deleting a budget doesn't bring back the one it replaced.
- A create at the same moment as another create, or as a change that removes or moves the end of a budget that ends
  before the new one starts, can leave two ongoing budgets overlapping. The rule still picks one limit per month, so no
  status counts anything twice.
- A stopped budget with a later one scheduled comes back when the later one starts: an update never touches another
  budget, so the later one is deleted separately.
- Raising the longer of two overlapping temporary budgets from a later month makes its new part the most recently
  started, so it wins from then on. When the two start together and its past part would end before the other, the raise
  is refused, as it would change past months: create a temporary budget for the months of the new limit instead.
- Changing a start month can change which of two overlapping temporary budgets applies, past months included: the
  latest start wins.
- A create at the same moment as a raise is not seen by it, so two temporary budgets starting together can still swap.
- Every budget of a category, ended ones included, must be deleted before the category can be.
- On the Activity page the line of a new or deleted budget shows its limit and period; its kind and months show when the
  action is opened.
- A raise that splits a budget, once opened, shows the new limit. The old limit is in that budget's own history, not in
  the action.

## Implementation prompt

One branch, `feat/budget-months`, feature-sized (schema, tools, routes).

1. This document, and one line in designs 015 and 020.
2. Data: the migration adds the three columns with their defaults and replaces the unique index, without rebuilding the
   table; a year-month schema in `models/date.ts`, its helpers in `logic/period.ts`.
3. Rules in `logic/budget.ts`, flows in `controllers/budgets.ts`, then the tools and the REST routes.
4. `ui/dashboards/budget.js`: a note on a line whose budget is temporary or has an end, in en, pt and es.
5. The demo's budgets start with its data.
6. `docs/architecture.md`, `docs/write-path.md`, `docs/mcp-tools.md`, `docs/ui.md`.

Tests: the decision's table through MCP and REST with a fixed clock; the month rule; raising twice and halfway; an
upgraded database; `budget_fit` for the month asked; two users on a shared category; concurrent creates and raises; the
page's limit per month and its notes.

### Finish

Run the Definition of Done (CLAUDE.md): the self-review pass, the gate
(`lint && typecheck && test:all && build && format:check`) and `/patty-review`, and report the result with the
deviations and known limits.
