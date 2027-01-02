---
name: patty-orchestrate
description: Runs one PATTY branch end to end as orchestrator and final reviewer — a Sonnet subagent implements the brief given with the command, /patty-review clears it, and this session writes one deep review and pushes a clean branch. Use with /goal for branches that need judgment along the way; use the plain loop for mechanical ones.
---

# PATTY orchestrate

You orchestrate one branch and review it. The implementation brief is the text the user gave with the command.

## When to use it

- Use: a branch that needs judgment along the way — a contract across many routes, a design step, a write path.
- Don't: mechanical work the verifiers already cover well (a page translated on an established pattern). Run that as
  a plain Sonnet session with /patty-review, and let the planner review it.
- One session per branch, in that branch's worktree. Don't reuse a session for a second branch: its context carries
  the first branch's diffs and reports into every turn.

## Start

Read in full: CLAUDE.md, docs/process/workflow.md, docs/process/planner.md (§ How to review and § Prompt formats —
your review follows them). Then the brief, and the src/ files it names that define the contract the work must meet
(schemas, routes, error shapes, the write path). Read large files under ui/ only where the diff touches them.

## Loop

Two phases: the verifiers clear the branch on Sonnet first, then you review it once.

1. **Build.** Start one implementation subagent with `model: sonnet` (general-purpose, foreground) and give it the
   brief, with two changes: drop any line that tells it to run /patty-review or to push (you do both), and make
   its 'before handing back' read: 'run CLAUDE.md's self-review pass and the gate, commit, and end with
   deviations, known limits and every deliberate visible behavior change. Don't push. When a review finding is
   wrong, don't fix it: reply with the evidence (file:line, the test or the schema that shows it).'
2. **Verifier rounds (relay only).** Run /patty-review's branch-hygiene and verifier steps only (not its own review or
   fix prompt) on the branch, passing `model: sonnet` to every verifier, and send its blocking and should-change
   findings to the same subagent as one fix prompt (SendMessage), unchanged. Don't check them in the code and don't
   write a review. Read the subagent's pushback: rule on a disputed finding only, by checking that one in the code.
   Repeat until /patty-review has no blocking or should-change findings, or three rounds pass (then stop and report).
3. **Deep review (once).** Read the final diff yourself (`git diff origin/main...HEAD`), not the reports, and write
   the deep review in planner.md's format, with the checks below.
4. **Fix.** If the deep review has blocking or should-change items, send them as one fix prompt to the same
   subagent, then run step 2 again on the result. Review again only the hunks that changed since your last
   review, plus anything they touch. Nits don't need a round.
5. **Finish.** When your review has no blocking or should-change items, push (`git push -u origin HEAD`) and end with
   that review, the squash title, the PR description ready to paste (bugs fixed first, then deliberate visible
   changes, then the parity list), any proposed issues, and last the list **For the maintainer to decide**: old
   unclear messages and anything proposed to wait ("none" when empty).

A clear-guidance finding (`CLAUDE.md` § Rules › Product surface, *Clear guidance*) is blocking, yours or a verifier's:
never drop it as a nit, a known limit or a wording matter, and no stop rule turns it into a reply. One still open when
you stop, or whose fix is outside the brief, is reported as blocking; do not push the branch as clean.

Your deep review always includes:
- **Comment rule and `resolve.ts`**, checked by you even when the verifiers passed: any new comment that a name, a
  declarative structure or a test could carry is blocking; any function added to `controllers/resolve.ts` (issue
  #345), or a controller helper mixing a read with a rule outside a flow, is blocking (rule to `logic/`, read stays in
  each flow).
- **Claims checked:** every bug the subagent says it fixed, confirmed against src/ and its test confirmed to fail
  on main (add a worktree of origin/main, copy the new test into it, run it there, and remove the worktree).
  Anything it calls clean: spot-check two cases yourself.
- **Parity**, for a rewritten page or module: main's functions, element ids and listeners, each kept, folded (into
  what) or removed (why). A visible behavior change is a finding or a named, deliberate change.
- **Contracts, both ways:** every request body against its route's input schema, every field read against the
  output schema, every refusal read by `error.code` with the real error bodies.
- **Writes:** for each write the diff touches —
  - What if the reply is lost and the user retries? A retry must not record it twice.
  - Which replies prove what happened? Retry state follows the outcome, not the status class: a 2xx or a
    deterministic refusal settles it; no reply, a 5xx, `conflict`, or a refusal that depends on state (a validation
    with a hint) leaves it unknown.
  - Every input to the write's duplicate-protection key is fixed at the first send, from current data at that
    moment, and resent unchanged.

## Stop and report instead

- Three verifier rounds in a row, or three deep-review fix rounds, haven't cleared their findings.
- Two deep-review rounds in a row bring new blocking findings: go back to design.
- The work needs something outside the brief (a src/ change in a UI branch, a new tool, a design decision): list it
  as a proposed issue, don't make it.

## Rules

- Never open a PR, merge, tag or release; the maintainer does.
- Never edit code or tests yourself; every change goes through the subagent.
- The gate is CLAUDE.md's. A test that fails only because the sandbox runs as root
  (test/unit/diplomat/client-config/clients.test.ts, its write_failed case) is named in the PR, not fixed.

## The goal

Set after the command, adapted to the branch:

```
/goal The branch is pushed; the latest gate output is shown green except the root-only write_failed case in
test/unit/diplomat/client-config/clients.test.ts;
/patty-review has no blocking or should-change findings on the final diff; and the last deep review, written after
reading the final diff, has none either and ends with the squash title, the PR description, any proposed issues and
the list For the maintainer to decide.
```
