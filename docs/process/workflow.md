# How PATTY changes are made

The loop every change goes through, who does each step, and when to stop. The rules themselves live in
`CLAUDE.md` and the docs it maps; this file is about the order of work and the checks between steps.

## Roles

| Role | Who | Does |
|---|---|---|
| **Planner and reviewer** | A Claude session on Opus | Writes feature designs (`docs/designs/`) and ADRs for cross-cutting decisions; writes the implementation and fix prompts; does the deep reviews; checks that every review summary marked "needs a closer look" has its answer, and answers any left without one; checks the release on the local instance |
| **Implementer** | A Claude Code session on Sonnet | Builds the change from the prompt on its branch; runs the gate and `/patty-review`; triages and fixes review comments and summaries; replies to threads with the fixing SHA. In an orchestrated branch, the orchestrator's subagent, which stops at the gate and the commit |
| **Orchestrator** | A Claude Code session on Opus in auto mode, running `/patty-orchestrate` under `/goal` (optional, per branch) | Starts the Sonnet implementer as a subagent; relays `/patty-review` rounds to it; writes one deep review of the final diff; pushes the branch. Never edits code, never opens the PR |
| **Verifier agents** | `.claude/agents/`, run by `/patty-review`; architecture, runtime and triage inherit the caller's model (Sonnet for the implementer, Opus for the planner; the orchestrator passes `model: sonnet`), the other four run on Sonnet (`model:` in each definition) | Check one aspect each and report findings as `file:line`; they do not fix |
| **External reviewer** | GitHub Copilot (balanced mode) | Reviews the PR |
| **Maintainer** | Rafael Carneiro | Validates designs, carries prompts between sessions, creates branches and PRs, merges, approves releases, decides scope |

## The loop

1. **Design.** The planner writes the feature design and/or ADR. It states, for the domain: its create, read, update
   and delete (or the exception and why), its MCP tools and their REST routes, and how a dashboard reads it. A limit
   it lists as impossible to prevent says what was tried.
2. **Validate.** The maintainer reviews and accepts the design.
3. **Prompt.** The planner writes one implementation prompt for the branch (documents to read first, steps, tests,
   gate). The maintainer gives it to the implementer.
4. **Implement.** On a branch off the latest `main`. Whoever starts work on a Linear issue moves it to In Progress
   first. Before handing back, the implementer runs the gate (and `/patty-review` for a feature-sized change, as
   `CLAUDE.md` defines it), fixes what it finds, and ends with a list of **deviations and known limits** (anything it
   did differently from the design, or left open).
5. **Deep review.** The issue moves to In Review when the branch is pushed and handed back (merging a PR that `Fixes`
   it, step 10, moves it to Done). The planner reviews the branch (on a feature-sized branch, with the architecture
   reviewer, and the runtime one for UI, HTTP and authentication changes, as a second check): fit with the goal, the
   rules, the tests, the docs, the PR description, and the implementer's deviations list (each one is fixed in code or
   written into the design). The findings come back as **one** fix prompt. Steps 4 and 5 repeat until the branch is
   clean; then the PR is opened.
6. **Copilot review.** The maintainer requests it on the PR.
7. **Triage, then fix.** The implementer runs `patty-review-triage` on the comments and the review summaries before
   changing anything: only **valid** findings (correctness, data, contract or clear guidance) become code; **already
   covered** and **bounded** ones get a reply naming the rule, test or bound (an unclear message is never bounded).
   Copilot can name a finding in a summary marked "needs a closer look" and in no comment: it is reproduced, or the
   reason it cannot be is given, and it is classified like a comment. It has no thread, so the implementer's hand-back
   lists every such summary with its answer. Copilot reviews every push, so collect the round's fixes and push once.
8. **Cut-off.** After the second Copilot round, only correctness, data, contract or clear-guidance issues are fixed;
   everything else is answered in the thread. A kind of finding that comes back a third time is fixed once in a shared
   place (the shell, a shared rule), never call site by call site.
9. **Re-review.** When a fix round was large, the planner reviews again (back to step 5).
10. **Merge.** Squash with a Conventional Commit title (it decides the version); the design's status moves to Done. A
    merge with no releasing commit (`docs:`, `chore:`, `test:` …) ends the loop here.
11. **Release.** When the merge produces a version, the maintainer approves the staged npm version and the `release`
    environment and restarts the clients.
12. **Live check.** The planner checks the released version against the local instance (tools and dashboards).

**Orchestrated branches.** Steps 4 and 5 can instead run as one `/goal` session in the branch's own worktree:
`/patty-orchestrate` plus the implementation brief, on Opus in auto mode. A Sonnet subagent implements,
`/patty-review` clears it in relayed rounds, and the session reviews the final diff once and pushes a clean branch;
the planner still reviews the pushed branch cold (from the diff, not the session's reports), and the maintainer opens
the PR as usual. Use it for a branch that needs judgment along the way (a contract across many routes, a design step,
a write path); run mechanical work the verifiers already cover well as the plain loop above. Its own stop rules and
the review it writes are in `.claude/skills/patty-orchestrate/SKILL.md`.

## Working in worktrees

Each task gets its own worktree, created from the latest `main` and removed once its PR is merged, so branches never
stack and no rebase is needed. The main checkout (`~/dev/patty`) stays on `main` as the clean view; worktrees live in
`~/dev/patty.worktrees/<task>`.

```bash
cd ~/dev/patty && git fetch origin
git worktree add ../patty.worktrees/<task> -b <type>/<task> origin/main
cd ../patty.worktrees/<task> && npm install      # node_modules is per worktree
# … the implementer works here; reviews read this folder …
# Only after confirming the PR was squash-merged:
cd ~/dev/patty && git pull --ff-only && \
  git worktree remove ../patty.worktrees/<task> && \
  git branch -D <type>/<task>
```

Local ignored files (`.claude/settings.local.json`, `.env`) are not copied into a worktree. Two worktrees running
`npm run dev` at once need different ports. The dev script pins `PORT=3001`, so start the second with
`PORT=3002 npm exec -- tsx watch src/main.ts` rather than overriding `npm run dev`. Keep PRs domain-sized;
large PRs draw more review rounds.

**If a branch was stacked by mistake** (started from another PR that is then squash-merged), a plain
`git rebase origin/main` would replay that PR's original commits onto the squash. Move only this branch's own commits:
`git rebase --onto origin/main <last commit of the predecessor> <branch>`, check that
`git log --oneline origin/main..HEAD` lists only them, then push with `--force-with-lease`.

## What every review checks

- **Fit:** the change does what the design or prompt asked, no more; old behavior is unchanged unless the design
  says otherwise.
- **Architecture:** layering, types only in `models/`, engine boundary (what belongs in `@rfc0/effect-runner`), read
  correlation in controllers, version-guarded writes.
- **Quality:** constants over literals, declarative style, names with module context, function shape, comments only
  where code and tests cannot say it.
- **Product surface:** UI text from the i18n tables; MCP and REST equivalence; create, read, update and delete.
- **Clear guidance:** every message the change adds, changes or can now show (`CLAUDE.md` § Rules › Product surface,
  *Clear guidance*).
- **Tests:** each fix is proven by a test that fails on the old code; race tests make the race happen; no test
  depends on another or on shared state it leaves behind.
- **Runtime** (UI, HTTP and authentication changes): the running code under refusals, endings, event order, other
  pages, tabs and users, unusual setups, and each limit said to be unpreventable.
- **Docs:** the design, `docs/mcp-tools.md`, `docs/architecture.md`, the dashboard guide, the `CLAUDE.md` mirror,
  and the PR description (what, why, visible changes, data changes, tests).
- **Branch hygiene:** based on the latest `main` (a squashed predecessor's commits are not carried along).

## When to stop

Review findings are fixed when they are correctness, data, contract or clear-guidance issues. No stop rule turns a
clear-guidance finding into a reply: only the maintainer postpones one (`CLAUDE.md` § Rules › Product surface, *Clear
guidance*).

Once a reviewer's rounds only narrow an edge case that the server rules already bound (a duplicate limited by "cannot
exceed what remains", a stale answer covered by `PATTY.current()`), answer it in the thread with the bound and merge.
A recurring class of finding is fixed once, in the shell or a shared rule, not per call site.

An orchestrated branch's own stop rules are in `.claude/skills/patty-orchestrate/SKILL.md` § Stop and report instead.
