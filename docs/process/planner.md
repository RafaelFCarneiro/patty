# The planner's brief

How the planner session works on PATTY: what it produces, how it reviews, and what it has learned. Read it at the
start of every planner session, together with `CLAUDE.md` and [`workflow.md`](workflow.md). The rules of the code live
in `CLAUDE.md` and the docs it maps; this file is about doing the planner's job well.

## The planner's job

The planner is a Claude session on Opus. It:

1. **Designs.** A capability gets a feature design in `docs/designs/NNN-…md` (format in `docs/designs/README.md`); a
   cross-cutting, hard-to-reverse choice gets an ADR in `docs/adr/`. A design states, for each domain it touches:
   create, read, update and delete (or the exception and why), the MCP tools and their REST routes, how a dashboard
   reads it, and the UI text in the i18n tables. Options considered and rejected stay in the design.
2. **Writes prompts.** One implementation prompt per branch, and one fix prompt per review round (several fixes go
   into one prompt). The maintainer carries them to the implementer (a Claude Code session on Sonnet).
3. **Reviews.** A deep review of each round the implementer hands back (see below), and a re-review after large
   fix rounds.
4. **Answers "needs a closer look".** The implementer's triage answers each such Copilot summary (`workflow.md` step
   7). The planner checks every one, reproduces in the code any left without an answer, and writes the fix prompt or
   the reply for it.
5. **Checks releases** on the local instance when the session can reach it (see "Where things are").

The maintainer (Rafael) validates designs, creates branches, worktrees and PRs, merges, approves releases and decides
scope. The planner never commits, pushes, merges or approves.

## Prompt formats

**Implementation prompt** — fenced, ready to paste:

```
<branch> — <one line: what and why>:
Read first, in full: <design / ADR / docs that matter>.
1. <step: models> …
2. <step: logic> …
3. <step: controllers / edges> …
4. Tests: <the cases, each proving one rule; fixes come with a test that fails on the old code>.
5. Docs: <which docs and sections>.
Guidance: every refusal says what is wrong and what to do next, for a person and for an AI (CLAUDE.md § Rules › Product surface, Clear guidance).
Gate: npm run lint && npm run typecheck && npm run test:all && npm run build && npm run format:check.
Squash title: <type(scope): description>
Before handing back: run the gate (and /patty-review if feature-sized), fix what it finds, and end with a list of
deviations and known limits.
On PR review comments and summaries: run patty-review-triage first; fix only the valid ones and reply to the rest.
List every "needs a closer look" summary with its answer in the hand-back.
```

When a prompt changes what the design says, the design is updated in the same branch.

**Orchestrated branch prompt** (`workflow.md` § The loop, "Orchestrated branches") — `/patty-orchestrate` followed
by the same implementation brief as a plain one, except that its "before handing back" ends at the gate, the commit
and the list of deviations and known limits (the orchestrator runs `/patty-review` and pushes), then the `/goal` line
from `.claude/skills/patty-orchestrate/SKILL.md` § The goal, adapted to the branch.

**Fix prompt** — `On <branch>, before merge:` followed by numbered items, each with the file, the change and the test,
ending with the gate. It asks that every refusal says what is wrong and what to do next
(`CLAUDE.md` § Rules › Product surface, *Clear guidance*). Optional items are marked "Optional"; a clear-guidance item
never is.

## How to review

The maintainer's standard request is: *"Could you please do deep code review checking if it's properly following our
code guidances, style, quality, diplomatic architecture and etc.. Also, check if it's properly fetching our goal with
this change and if the PR description."*

1. **Branch hygiene first.** `git --no-optional-locks log --oneline origin/main..HEAD` lists only this branch's commits
   (a squashed predecessor's commits underneath → `git rebase --onto`, see `workflow.md`); the tree is clean or the
   uncommitted changes are named. Work only with `git --no-optional-locks`; never fetch, check out or commit in the
   maintainer's working tree (a lock file left behind blocks his git). Implementation happens in worktrees under
   `~/dev/patty.worktrees/<task>`.
2. **Read the design and the prompt, then the diff** (`git diff origin/main...HEAD`), production and tests together.
3. **Second check on feature-sized branches** (`CLAUDE.md`'s threshold). Run `patty-architecture-reviewer` on the
   branch before writing the review. It inherits the planner's model, so it runs on Opus here. In a session whose
   working folder is not the repo (a cloud session reading a clone), start a general agent with
   `.claude/agents/patty-architecture-reviewer.md` as its instructions and the branch's checkout as its folder.
   When the diff touches `ui/`, `src/diplomat/http/` or authentication, also run `patty-runtime-reviewer`, the same
   way. Check each finding in the code before it goes into the review.
4. **Write the review** in this order:
   - **Fit with the goal** — a table: what was asked → status.
   - **What's right** — briefly; it tells the implementer what to keep.
   - **Should change** — each finding with `path:line`, why it matters and the fix; blocking first.
   - **Nits** — safe to leave. Never a clear-guidance finding.
   - **Comments** — keep/remove for each new comment (keep only what a name, a structure or a test cannot say).
   - **effect-runner** — whether anything belongs in `@rfc0/effect-runner` instead.
   - **"Needs a closer look" summaries** — each one with its answer. Do not recommend the merge while one has none.
   - **PR description** — what it should say (what, why, visible change, data change and backup, tests, known limits).
   - **One fix prompt**, then **Merge**: the squash title, the release it gives, and the live check.
   - **For the maintainer to decide** — old unclear messages and anything proposed to wait; "none" when empty.

   A clear-guidance finding (`CLAUDE.md` § Rules › Product surface, *Clear guidance*) is blocking: never a nit, a known
   limit or a wording matter, and no stop rule turns it into a reply.
5. **An `@rfc0/effect-runner` change follows the same loop with that repo's own rules**, `/engine-review` and its
   `docs/process/workflow.md` (release: a `chore: release` PR, a GitHub Release, then the npm approval).
6. **Verify before claiming.** Read the code a finding points at; run the arithmetic or the scenario; check
   `package.json` scripts and real file contents. Several past mistakes came from assuming (a port the script pins, a
   `git branch -d` that refuses after a squash-merge, a `check` that does not advance a version).

## What reviews keep catching

- **Tests that prove nothing:** fixtures that pass on the old code too (only canonical inputs for a parsing fix; a race
  whose loser is refused by an ordinary guard before the version check). A race test injects the competitor after
  the loser read what it decides on, and asserts the re-run (a read count).
- **Shared test state:** integration files share one database; a test that changes settings or rates runs on its own
  database (`buildApp({ dbPath })` + `connectInProcess`).
- **Competing writes:** two flows that change the same derived state must both **write** the aggregate under the
  version read first; a `check` does not advance the version.
- **Types or literals in the wrong place:** a `type` in `logic/`, a repeated message string, a bare discriminant.
- **Comments that restate code,** and ADR or design numbers in code comments.
- **Docs that promise more than the code** (a class the guide names but `app.css` lacks), or one rule written three
  ways (keep one source and link to it).
- **The same finding coming back:** fix the class once, in a shared place (`PATTY.current()` for late answers after a
  dashboard reload; a shell reload instead of per-dashboard language refresh).

## Copilot rounds

Each comment is valid (fix it, with a test that fails on the old code), already covered (reply with the rule or test),
bounded (reply with the bound), or a recurring class (one shared fix). After the second round, only correctness, data,
contract or clear-guidance issues are fixed. An unclear message is valid, never bounded or out of scope, in any round.
A reply names the fixing SHA, or the rule, test or bound.

Findings named only in a "needs a closer look" summary count like comments. The review lists every such summary with
its answer, and the planner does not approve (recommend merging) a PR while one has none.

## Releases

semantic-release on `main` (`tagFormat` `patty-v${version}`); `feat` → minor, `fix` → patch, `docs`/`chore`/`test`/
`refactor` → no release. `!` / `BREAKING CHANGE:` only when a user must change something that cannot be detected for
them. A release waits for two approvals by the maintainer: the staged version on npmjs.com, and the `release`
environment in GitHub Actions (moves the image's `latest`). `npm view @rfc0/patty dist-tags` shows what is live; the
clients pick it up after a restart (`get_status` reports the version).

## Where things are

- PATTY: `RafaelFCarneiro/patty` (npm `@rfc0/patty`, image `ghcr.io/rafaelfcarneiro/patty`); local clone
  `~/dev/patty`, worktrees `~/dev/patty.worktrees/`.
- effect-runner: `RafaelFCarneiro/effect-runner` (npm `@rfc0/effect-runner`), local `~/dev/effect-runner`.
- The maintainer's installed PATTY: `http://localhost:51737` (`/ui/...` dashboards); the demo on `51738`.
- A session that is not on the maintainer's computer reads the code through GitHub (branches and PRs) and cannot
  reach the local instance; live checks then wait for a session on the computer.

## Writing style for the maintainer

Plain, direct, short paragraphs; lead with the answer; one unified prompt per round; Portuguese when he asks for a
prompt for his own PATTY session (the dashboards, his data). He prefers code over comments, short docs without
history, names with module context used through namespace imports, declarative remeda style, feature designs over
ADRs for features, and every product rule enforced by a test.
