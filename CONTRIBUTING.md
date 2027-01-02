# Contributing to PATTY

Thanks for helping. PATTY is maintained by Rafael Carneiro ([@RafaelFCarneiro](https://github.com/RafaelFCarneiro)).
This page is the short version of how a change gets made; the full loop is in
[`docs/process/workflow.md`](docs/process/workflow.md) and the rules are in [`CLAUDE.md`](CLAUDE.md).

## Getting set up

Clone, `npm install`, then follow [Development (from source)](README.md#development-from-source) and
[`docs/setup.md`](docs/setup.md) (ports, the database key, signing in during development). `npm run test:all` runs the
unit and integration tests; neither touches your real database.

## Before you start

- **Open an issue first** for anything beyond a small fix, so the scope is agreed before the code.
- **A new capability gets a feature design** in [`docs/designs/`](docs/designs/) (its README has the format); a
  cross-cutting, hard-to-reverse choice gets an ADR in [`docs/adr/`](docs/adr/).
- A new or changed domain offers **create, read, update and delete** on **both MCP and REST**, so a dashboard can be
  built for it, and its UI text comes from the **i18n tables** (en, pt, es). Exceptions are stated in the design.

## Making the change

- Work on a branch off the latest `main` (`type/short-description`), never on `main`. A worktree per task keeps
  this simple: `git worktree add ../patty.worktrees/<task> -b <type>/<task> origin/main`, removed once merged
  ([`docs/process/workflow.md`](docs/process/workflow.md#working-in-worktrees)).
- Follow the rules in [`CLAUDE.md`](CLAUDE.md): the layering, types in `models/`, constants over literals, declarative
  style, comments only where code and tests cannot say it.
- Ship tests with every behavior change; a fix comes with a test that fails without it.
- Update the docs that describe what you changed, in the same change.
- Run the gate before every push:

  ```bash
  npm run lint && npm run typecheck && npm run test:all && npm run build && npm run format:check
  ```

### With an AI assistant

The repository ships its review agents in [`.claude/agents/`](.claude/agents/). With Claude Code, commit your work
locally and run `/patty-review` before pushing a feature-sized change (the threshold is in `CLAUDE.md`); fix what it
reports and end your PR description with any deviations from the design and the limits you left open.

## Opening the PR

- **Title:** a Conventional Commit (`feat: …`, `fix(scope): …`, `docs: …`). The squash-merge title decides the
  release version; mark `!` only when a user must change something that cannot be detected for them.
- **Description:** what changed and why, any visible change, any data change or migration, the tests that prove it,
  and known limits.
- **Review comments:** each one is answered — fixed (with the commit), already covered (the rule or test that handles
  it), or bounded (why no code is needed). After the second review round, only correctness, data, contract or
  clear-guidance issues are fixed. An unclear message is never bounded (`CLAUDE.md` § Rules › Product surface,
  *Clear guidance*).

## What the maintainer does

Accepts designs, merges, cuts the releases (npm and the container image) and checks each release on a live instance.
